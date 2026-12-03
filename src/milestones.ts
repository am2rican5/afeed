import type { Database } from "bun:sqlite";
import type { Card, Envelope, Slide } from "./event";

type Origin = Pick<
  Envelope,
  "id" | "at" | "provider" | "session" | "project" | "branch"
>;
type Milestone = Origin & Slide;

// All mutations run inside the caller's ingestion or expiry transaction.
export function milestones(db: Database, windowMs: number) {
  db.transaction(() =>
    db.exec(`
    CREATE TABLE IF NOT EXISTS slide(seq INTEGER, position INTEGER, kind TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL, PRIMARY KEY(seq,position)) WITHOUT ROWID;
    INSERT INTO slide SELECT seq,0,kind,title,summary FROM post p
      WHERE NOT EXISTS (SELECT 1 FROM slide s WHERE s.seq=p.seq AND s.position=0);
  `),
  )();
  db.exec(`CREATE TABLE IF NOT EXISTS milestone_window(provider TEXT,session TEXT,due INTEGER NOT NULL,PRIMARY KEY(provider,session));
    CREATE INDEX IF NOT EXISTS milestone_due ON milestone_window(due);
    CREATE TABLE IF NOT EXISTS milestone_pending(id TEXT PRIMARY KEY,provider TEXT NOT NULL,session TEXT NOT NULL,project TEXT NOT NULL,branch TEXT NOT NULL,at INTEGER NOT NULL,title TEXT NOT NULL,summary TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS milestone_session ON milestone_pending(provider,session,at);`);
  const slides = db.query<Slide, [number]>(
    "SELECT kind,title,summary FROM slide WHERE seq=? ORDER BY position",
  );
  const saveSlide = db.query("INSERT INTO slide VALUES(?,?,?,?,?)");
  function publish(e: Origin, c: Card, text: string, pages: Slide[]) {
    const result = db
      .query(
        "INSERT OR IGNORE INTO post(event_id,provider,session,project,branch,at,kind,title,summary,questions,text) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        e.id,
        e.provider,
        e.session,
        e.project,
        e.branch,
        e.at,
        c.kind,
        c.title,
        c.summary,
        JSON.stringify(c.questions),
        text,
      );
    if (!result.changes) return;
    const seq = Number(result.lastInsertRowid);
    pages.forEach((s, i) => saveSlide.run(seq, i, s.kind, s.title, s.summary));
    return seq;
  }
  function publishProgress(e: Origin, pages: Slide[]) {
    const seq = publish(e, { ...pages[0], questions: [] }, "", pages);
    if (seq)
      db.query(
        `INSERT INTO interaction(seq,mode,state,deadline)
      SELECT ?, 'free', CASE WHEN headless=0 AND state!='ended' AND state_at<=? THEN 'open' ELSE 'closed' END, 0
      FROM session WHERE provider=? AND session=?`,
      ).run(seq, e.at, e.provider, e.session);
    return seq;
  }
  const arm = (provider: string, session: string, at: number) =>
    db
      .query("INSERT OR REPLACE INTO milestone_window VALUES(?,?,?)")
      .run(provider, session, at + windowMs);
  function take(provider: string, session: string) {
    const rows = db
      .query<
        Milestone,
        [string, string]
      >("SELECT *, 'progress' AS kind FROM milestone_pending WHERE provider=? AND session=? ORDER BY at,rowid")
      .all(provider, session);
    if (rows.length)
      db.query(
        "DELETE FROM milestone_pending WHERE provider=? AND session=?",
      ).run(provider, session);
    return rows;
  }
  function record(e: Envelope, slide: Slide) {
    if (
      !db
        .query("SELECT 1 FROM milestone_window WHERE provider=? AND session=?")
        .get(e.provider, e.session)
    ) {
      arm(e.provider, e.session, e.at);
      return publishProgress(e, [slide]);
    }
    db.query("INSERT INTO milestone_pending VALUES(?,?,?,?,?,?,?,?)").run(
      e.id,
      e.provider,
      e.session,
      e.project,
      e.branch,
      e.at,
      slide.title,
      slide.summary,
    );
  }
  function flush(at: number) {
    const result: number[] = [];
    for (const { provider, session, due } of db
      .query<
        { provider: string; session: string; due: number },
        [number]
      >("SELECT * FROM milestone_window WHERE due<=? ORDER BY due,provider,session")
      .all(at)) {
      db.query(
        "DELETE FROM milestone_window WHERE provider=? AND session=?",
      ).run(provider, session);
      const batch = take(provider, session);
      if (!batch.length) continue;
      const first = batch[0];
      const seq = publishProgress({ ...first, at: due }, batch);
      if (seq) result.push(seq);
      if (at < due + windowMs) arm(provider, session, due);
    }
    return result;
  }
  return { slides, publish, record, take, flush };
}
