import { Database } from "bun:sqlite";
import { interactions } from "./interactions";
import { dictionaries, translator } from "./i18n";
import type { Language } from "./language";
import { milestones } from "./milestones";
import { deckBytes, deckMessage, previewCount, validDecisions, type Deck, type Preview } from "./deck";
import { postMessage } from "./post-message";
import type { Route } from "./route";
import type { DiffStat } from "./diff-stat";
import {
  card,
  canDismiss,
  type Envelope,
  type ParsedCard,
  type Post,
  type Session,
  type State,
} from "./event";

export function openStore(file: string, now = Date.now, confirmMs = 60000, milestoneMs = 600000) {
  const db = new Database(file, { create: true, strict: true });
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS session(provider TEXT, session TEXT, project TEXT NOT NULL, branch TEXT NOT NULL, headless INTEGER NOT NULL, state TEXT NOT NULL, tool TEXT NOT NULL, at INTEGER NOT NULL, state_at INTEGER NOT NULL, tool_at INTEGER NOT NULL, PRIMARY KEY(provider, session));
    CREATE TABLE IF NOT EXISTS post(seq INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT UNIQUE NOT NULL, provider TEXT NOT NULL, session TEXT NOT NULL, project TEXT NOT NULL, branch TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL, questions TEXT NOT NULL, text TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS read_cursor(id INTEGER PRIMARY KEY CHECK(id=1), seq INTEGER NOT NULL);
    INSERT OR IGNORE INTO read_cursor VALUES(1,0);
    CREATE TABLE IF NOT EXISTS raw_event(id TEXT PRIMARY KEY, expires INTEGER NOT NULL, payload TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS raw_expiry ON raw_event(expires);`);
  // Older databases may still have the start hook in their raw event history.
  if (!db.query("SELECT 1 FROM sqlite_schema WHERE name='session_start'").get()) {
    db.transaction(() => {
      db.exec(`CREATE TABLE session_start(provider TEXT, session TEXT, started_at INTEGER NOT NULL, PRIMARY KEY(provider, session));
        INSERT INTO session_start
        SELECT payload->>'provider', payload->>'session', min(payload->>'at')
        FROM raw_event WHERE payload->>'event'='SessionStart' GROUP BY 1,2`);
    })();
  }
  db.exec("CREATE TABLE IF NOT EXISTS session_title(provider TEXT, session TEXT, name TEXT NOT NULL, named_at INTEGER NOT NULL, PRIMARY KEY(provider,session))");
  db.exec("CREATE INDEX IF NOT EXISTS post_session_seq ON post(provider,session,seq)");
  db.exec(`CREATE TABLE IF NOT EXISTS deck(seq INTEGER PRIMARY KEY, candidates TEXT NOT NULL, pick INTEGER, decisions TEXT NOT NULL DEFAULT '[]', previous TEXT, revision INTEGER NOT NULL DEFAULT 0)`);
  // A pre-review deck may reference a file from outside its workspace. Keep
  // decisions and bytes, but never expose that snapshot under the new policy.
  if (!db.query("SELECT 1 FROM sqlite_schema WHERE name='verified_media'").get()) {
    db.transaction(() => {
      db.exec("CREATE TABLE verified_media(file TEXT PRIMARY KEY)");
      const legacy = db.query<{seq:number;candidates:string},[]>("SELECT seq,candidates FROM deck");
      const replace = db.query("UPDATE deck SET candidates=? WHERE seq=?");
      for (const row of legacy.all()) {
        const items: Deck["candidates"] = JSON.parse(row.candidates);
        for (const c of items) if ("file" in c.preview) c.preview = {error:"unverified"};
        replace.run(JSON.stringify(items),row.seq);
      }
    })();
  }
  // Persist pending copies with the post so a restart cannot strand a preparing card.
  db.exec(`CREATE TABLE IF NOT EXISTS preview_job(seq INTEGER NOT NULL, idx INTEGER NOT NULL, cwd TEXT NOT NULL, source TEXT NOT NULL, stem TEXT NOT NULL, remaining INTEGER NOT NULL, PRIMARY KEY(seq,idx))`);
  db.exec(`CREATE TABLE IF NOT EXISTS post_media(seq INTEGER PRIMARY KEY, attachment TEXT, stats TEXT);
    CREATE TABLE IF NOT EXISTS turn_clock(provider TEXT,session TEXT,at INTEGER NOT NULL,PRIMARY KEY(provider,session));`);
  type PreviewJob = { seq:number; idx:number; cwd:string; source:string; stem:string; remaining:number };
  const nextPreview = db.query<PreviewJob, []>("SELECT * FROM preview_job ORDER BY seq,idx LIMIT 1");
  const finishPreview = db.transaction((job:PreviewJob, preview:Preview, size:number) => {
    if ("file" in preview) db.query("INSERT INTO verified_media VALUES(?)").run(preview.file);
    if (job.idx === previewCount)
      db.query("UPDATE post_media SET attachment=? WHERE seq=?").run(JSON.stringify(preview), job.seq);
    else db.query("UPDATE deck SET candidates=json_set(candidates,?,json(?)) WHERE seq=?")
      .run(`$[${job.idx}].preview`,JSON.stringify(preview),job.seq);
    db.query("DELETE FROM preview_job WHERE seq=? AND idx=?").run(job.seq,job.idx);
    if (size) db.query("UPDATE preview_job SET remaining=remaining-? WHERE seq=?").run(size,job.seq);
  });
  function deck(seq: number): Deck | undefined {
    const row = db.query<{ candidates:string; pick:1|null; decisions:string; canUndo:number; revision:number },[number]>(
      "SELECT candidates,pick,decisions,previous IS NOT NULL AS canUndo,revision FROM deck WHERE seq=?").get(seq);
    if (row) return { candidates:JSON.parse(row.candidates), ...(row.pick && {pick:row.pick}), decisions:JSON.parse(row.decisions), revision:row.revision, canUndo:!!row.canUndo };
  }
  if (
    !db
      .query(
        "SELECT 1 FROM pragma_table_info('post') WHERE name='dismissed_at'",
      )
      .get()
  )
    db.exec("ALTER TABLE post ADD COLUMN dismissed_at INTEGER");
  const actions = interactions(db, now, confirmMs);
  const batches = milestones(db, milestoneMs);
  const sessions = () =>
    db
      .query<
        Session,
        []
      >("SELECT provider,session,project,branch,headless,state,tool,at,started_at,name AS sessionTitle FROM session LEFT JOIN session_start USING(provider,session) LEFT JOIN session_title USING(provider,session) ORDER BY at DESC,provider,session")
      .all();
  type Row = Omit<Post, "questions" | "attachment" | "stats"> & { questions: string; attachment: string | null; stats: string | null };
  const select = "SELECT p.seq,p.provider,p.session,p.project,p.branch,p.at,p.kind,p.title,p.summary,p.questions,p.text,p.dismissed_at,s.headless,m.attachment,m.stats FROM post p JOIN session s USING(provider,session) LEFT JOIN post_media m USING(seq) WHERE seq>? AND seq<=?";
  const allPosts = db.query<Row, [number, number]>(select + " ORDER BY seq");
  const projectPosts = db.query<Row, [number, number, string]>(select + " AND p.project=? AND p.dismissed_at IS NULL ORDER BY seq");
  const sessionPosts = db.query<Row, [number, number, string, string]>(select + " AND p.provider=? AND p.session=? AND p.dismissed_at IS NULL ORDER BY seq");
  function posts(after: number, through = Number.MAX_SAFE_INTEGER, scope?: Route) {
    const rows = scope?.page === "session" ? sessionPosts.all(after, through, scope.provider, scope.session)
      : scope?.page === "project" ? projectPosts.all(after, through, scope.project)
      : allPosts.all(after, through);
    return rows.map(({ attachment, stats, ...p }): Post => ({
        ...(attachment && { attachment: JSON.parse(attachment) }),
        ...(stats && { stats: JSON.parse(stats) }),
        ...p,
        questions: JSON.parse(p.questions),
        ...(p.kind === "candidates" && {deck:deck(p.seq)}),
        slides: batches.slides.all(p.seq),
        interaction: actions.view(p.seq),
        replies: actions.replies(p.seq),
    }));
  }
  function editable(seq: number, revision: number) {
    const p = posts(seq - 1,seq)[0];
    return p?.deck?.revision === revision && !p.headless && p.dismissed_at === null &&
      p.interaction.state === "open" && !p.replies.length ? { post: p, deck: p.deck } : undefined;
  }
  const draft = db.transaction((seq:number, revision:number, decisions:unknown, undo:boolean, language:Language) => {
    const editableDeck = editable(seq,revision);
    if (!editableDeck) return;
    const { post, deck: d } = editableDeck;
    if (undo) {
      if (!d.canUndo) return;
      const prior = db.query<{previous:string},[number]>("SELECT previous FROM deck WHERE seq=?").get(seq)!;
      decisions = JSON.parse(prior.previous);
    }
    if (!validDecisions(d, decisions) || postMessage(post, deckMessage({...d, decisions},language), language) === undefined) return;
    if (undo) db.query("UPDATE deck SET decisions=previous,previous=NULL,revision=revision+1 WHERE seq=?").run(seq);
    else db.query("UPDATE deck SET previous=decisions,decisions=?,revision=revision+1 WHERE seq=?").run(JSON.stringify(decisions.map(({vote,note}) => ({vote,note}))),seq);
    return deck(seq);
  });
  const sendDeck = db.transaction((seq:number, revision:number, language:Language) => {
    const d = editable(seq,revision)?.deck;
    if (d && d.decisions.length === d.candidates.length) return actions.enqueue(seq,deckMessage(d,language),{ deckSummary: true, language });
  });
  // Compare the hide timestamp on restore: an old toast cannot undo a later hide.
  let lastHide = db.query<{ stamp: number }, []>("SELECT coalesce(max(dismissed_at),0) AS stamp FROM post").get()!.stamp;
  const nextHide = () => lastHide = Math.max(now(), lastHide + 1);
  function setVisibility(seq: number, restore: number | null, dismissed_at: number | null) {
    const p = posts(seq - 1, seq)[0];
    if (
      !p ||
      p.dismissed_at !== restore ||
      (restore === null && !canDismiss(p))
    )
      return;
    db.query("UPDATE post SET dismissed_at=? WHERE seq=?").run(
      dismissed_at,
      seq,
    );
    return { seq, dismissed_at };
  }
  const visibility = db.transaction((seq: number, restore: number | null) =>
    setVisibility(seq, restore, restore === null ? nextHide() : null));
  const visibilityBatch = db.transaction((seqs: number[], restore: number | null) => {
    const dismissed_at = restore === null ? nextHide() : null;
    const changed = seqs.filter(seq => setVisibility(seq, restore, dismissed_at));
    return { seqs: changed, dismissed_at };
  });
  const cursor = () =>
    db.query<{ seq: number }, []>("SELECT seq FROM read_cursor").get()!.seq;
  const mark = (seq: number) =>
    db
      .query(
        "UPDATE read_cursor SET seq=max(seq, min(?, (SELECT coalesce(max(seq),0) FROM post))) WHERE id=1",
      )
      .run(seq);
  const expire = () =>
    db.query("DELETE FROM raw_event WHERE expires<=?").run(now());
  const ingest = db.transaction((e: Envelope, deadline = 0, language: Language = "en") => {
    const raw = db
      .query("INSERT OR IGNORE INTO raw_event VALUES(?,?,?)")
      .run(e.id, now() + 7 * 86400000, JSON.stringify(e));
    if (!raw.changes) return;
    let elapsedMs: number | undefined;
    if (e.event === "UserPromptSubmit")
      db.query("INSERT INTO turn_clock VALUES(?,?,?) ON CONFLICT(provider,session) DO UPDATE SET at=max(at,excluded.at)")
        .run(e.provider, e.session, e.at);
    if (["Stop", "StopFailure", "SessionEnd", "SessionStart"].includes(e.event)) {
      const clock = db.query<{at:number}, [string,string,number]>("DELETE FROM turn_clock WHERE provider=? AND session=? AND at<=? RETURNING at")
        .get(e.provider, e.session, e.at);
      if (clock && e.event === "Stop") elapsedMs = e.at - clock.at;
    }
    if (e.sessionTitle)
      db.query(`INSERT INTO session_title VALUES(?,?,?,?) ON CONFLICT(provider,session) DO UPDATE
        SET name=excluded.name,named_at=excluded.named_at WHERE named_at<=excluded.named_at`)
        .run(e.provider, e.session, e.sessionTitle, e.at);
    if (e.event === "SessionStart")
      db.query("INSERT INTO session_start VALUES(?,?,?) ON CONFLICT(provider,session) DO UPDATE SET started_at=min(started_at,excluded.started_at)")
        .run(e.provider, e.session, e.at);
    const flushed = batches.flush(e.at);
    const gate = e.event === "PermissionRequest" || e.event === "PreToolUse";
    const copy = dictionaries[language];
    const c: ParsedCard | undefined = gate
      ? {
          kind: e.event === "PermissionRequest" ? "permission" : "question",
          title:
            e.event === "PermissionRequest"
              ? translator(language)("runTool", { tool: e.tool })
              : copy.choice,
          summary:
            e.event === "PermissionRequest"
              ? copy.reviewTool
              : (e.questions?.map((q) => q.text).join(" · ") ?? ""),
          questions: e.questions ?? [],
        }
      : e.event === "Stop" || e.event === "StopFailure"
        ? card(e.text, e.event === "StopFailure", language)
        : undefined;
    const changed =
      !gate && (c || e.event === "UserPromptSubmit" || e.event === "SessionEnd")
        ? actions.observe(e)
        : [];
    const state: State | null = gate
      ? "question"
      : c
        ? c.kind === "error" || c.kind === "question"
          ? c.kind
          : "done"
        : e.event === "SessionStart"
          ? "idle"
          : e.event === "UserPromptSubmit"
            ? "working"
            : e.event === "SessionEnd"
              ? "ended"
              : null;
    db.query(
      `INSERT INTO session VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(provider,session) DO UPDATE SET
      project=CASE WHEN excluded.at>=at THEN excluded.project ELSE project END, branch=CASE WHEN excluded.at>=at THEN excluded.branch ELSE branch END,
      headless=max(headless,excluded.headless), state=CASE WHEN excluded.state_at>=state_at THEN excluded.state ELSE state END, state_at=max(state_at,excluded.state_at),
      tool=CASE WHEN excluded.tool_at>=tool_at THEN excluded.tool ELSE tool END, tool_at=max(tool_at,excluded.tool_at), at=max(at,excluded.at)`,
    ).run(
      e.provider,
      e.session,
      e.project,
      e.branch,
      Number(e.headless),
      state ?? "idle",
      e.tool,
      e.at,
      state ? e.at : -1,
      e.tool ? e.at : -1,
    );
    let post: Post | undefined;
    if (e.event === "TaskCompleted" || e.event === "SubagentStop") {
      const label = e.event === "TaskCompleted" ? copy.task : copy.subagent;
      const seq = batches.record(e, { kind: "progress", title: e.text || label, summary: label });
      if (seq) post = posts(seq - 1, seq)[0];
    } else if (c) {
      const slides = gate ? [] : batches.take(e.provider, e.session);
      const seq = batches.publish(e, c, e.text, [...slides, c]);
      if (seq) {
        const enqueue = (idx: number, source: string): Preview => {
          if (!e.cwd) return { error: "missing" };
          db.query("INSERT INTO preview_job VALUES(?,?,?,?,?,?)").run(seq,idx,e.cwd,source,crypto.randomUUID(),deckBytes);
          return { pending: true };
        };
        if (c.artifact) {
          const attachment = (c.sources?.length ?? 0) >= previewCount ? { error: "count" } : enqueue(previewCount, c.artifact);
          db.query("INSERT INTO post_media(seq,attachment) VALUES(?,?)").run(seq, JSON.stringify(attachment));
        }
        if (c.sources) {
          const items = c.sources.map(({id,title,description,preview:source},idx) => {
            const preview: Preview = idx >= previewCount ? { error: "count" } : enqueue(idx, source);
            return { id,title,description,preview };
          });
          db.query("INSERT INTO deck(seq,candidates,pick) VALUES(?,?,?)").run(seq,JSON.stringify(items),c.pick ?? null);
        }
        const s = db
          .query<
            { headless: number; state_at: number },
            [string, string]
          >("SELECT headless,state_at FROM session WHERE provider=? AND session=?")
          .get(e.provider, e.session)!;
        actions.create(
          seq,
          gate
            ? e.event === "PermissionRequest"
              ? "permission"
              : "ask"
            : "free",
          gate && (s.headless || deadline <= now())
            ? "expired"
            : s.headless || s.state_at > e.at
              ? "closed"
              : "open",
          deadline,
        );
        post = posts(seq - 1, seq)[0];
      }
    }
    return { post, changed, flushed, elapsedMs };
  });
  expire();
  return {
    actions,
    draft,
    sendDeck,
    nextPreview: () => nextPreview.get(),
    finishPreview,
    saveStats: (seq: number, stats: DiffStat) => db.query("INSERT INTO post_media(seq,stats) VALUES(?,?) ON CONFLICT(seq) DO UPDATE SET stats=excluded.stats").run(seq, JSON.stringify(stats)),
    verifiedMedia: (file:string) => !!db.query("SELECT 1 FROM verified_media WHERE file=?").get(file),
    visibility,
    visibilityBatch,
    sessions,
    posts,
    cursor,
    mark,
    expire,
    ingest,
    hasDueWindow: () => !!db.query("SELECT 1 FROM milestone_window WHERE due<=? LIMIT 1").get(now()),
    flush: db.transaction(() => batches.flush(now())),
    close: () => db.close(),
  };
}
