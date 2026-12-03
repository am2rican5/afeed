import type { Database } from "bun:sqlite";
import type { Envelope, Interaction, Reply } from "./event";
import { postMessage, replyLimit } from "./post-message";
import type { Language } from "./language";

type Attempt = Reply & {
  seq: number;
  claimed: number;
  deadline: number;
  observed: number;
};
export function interactions(
  db: Database,
  now: () => number,
  confirmMs: number,
) {
  db.exec(`CREATE TABLE IF NOT EXISTS interaction(seq INTEGER PRIMARY KEY, mode TEXT NOT NULL, state TEXT NOT NULL, deadline INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reply(id INTEGER PRIMARY KEY, seq INTEGER NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, claimed INTEGER NOT NULL DEFAULT 0, deadline INTEGER NOT NULL, observed INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS reply_post ON reply(seq,id);
    CREATE INDEX IF NOT EXISTS post_session ON post(provider,session,seq);
    UPDATE interaction SET state='expired' WHERE mode!='free' AND state='open'`);
  // Existing attempts keep their original wire text for receipts and retries.
  if (!db.query("SELECT 1 FROM pragma_table_info('reply') WHERE name='body'").get())
    db.exec("ALTER TABLE reply ADD COLUMN body TEXT");
  const view = (seq: number): Interaction =>
    db
      .query<
        Interaction,
        [number]
      >("SELECT mode,state,deadline FROM interaction WHERE seq=?")
      .get(seq) ?? { mode: "free", state: "closed", deadline: 0 };
  const replies = (seq: number) =>
    db
      .query<
        Reply,
        [number]
      >("SELECT id,coalesce(body,text) AS text,CASE WHEN body IS NOT NULL THEN text END AS message,status,(claimed>0 AND status IN ('unknown','submitted_unknown')) AS duplicateRisk FROM reply WHERE seq=? ORDER BY id")
      .all(seq);
  const active = (provider: string, session: string) =>
    db
      .query<
        Attempt,
        [string, string]
      >(`SELECT r.* FROM reply r JOIN post p USING(seq) WHERE provider=? AND session=? AND r.status IN ('pending','queued') ORDER BY r.id LIMIT 1`)
      .get(provider, session);
  const setState = (seq: number, state: Interaction["state"]) =>
    db
      .query("UPDATE interaction SET state=? WHERE seq=? AND state='open'")
      .run(state, seq);
  const tick = () =>
    db
      .query<{ seq: number }, [number]>(
        "UPDATE reply SET status=CASE status WHEN 'queued' THEN 'submitted_unknown' ELSE 'unknown' END WHERE status IN ('pending','queued') AND deadline<=? RETURNING seq",
      )
      .all(now())
      .map((r) => r.seq);
  function enqueue(
    seq: number,
    text: string,
    { retry, allowDuplicate = false, deckSummary = false, language = "en" }: {
      retry?: number; allowDuplicate?: boolean; deckSummary?: boolean; language?: Language;
    } = {},
  ) {
    const p = db
      .query<
        { seq: number; at: number; title: string; summary: string; provider: string; session: string; headless: number; state: string; kind: string },
        [number]
      >("SELECT p.seq,p.at,p.title,p.summary,p.provider,p.session,p.kind,s.headless,s.state FROM post p JOIN session s USING(provider,session) WHERE seq=? AND p.dismissed_at IS NULL")
      .get(seq);
    const i = view(seq);
    if (
      !p ||
      p.headless ||
      (p.kind === "candidates" && retry === undefined && !deckSummary) ||
      p.state === "ended" ||
      i.mode !== "free" ||
      active(p.provider, p.session) ||
      !text.trim() ||
      text.length > replyLimit
    )
      return;
    const last = db
      .query<
        { id: number; text: string; body: string | null; status: string },
        [number]
      >("SELECT id,text,body,status FROM reply WHERE seq=? ORDER BY id DESC LIMIT 1")
      .get(seq);
    if (
      last &&
      (last.id !== retry ||
        !["unknown", "submitted_unknown"].includes(last.status) ||
        (last.body ?? last.text) !== text)
    )
      return;
    if (!last && retry !== undefined) return;
    // A new turn closes the old card's interaction, not its link to the session.
    // Only an untouched non-deck post may start a fresh reply from history.
    if (i.state !== "open" && (last || p.kind === "candidates" ||
        (i.state !== "closed" && i.state !== "terminal"))) return;
    if (
      last &&
      !allowDuplicate &&
      db
        .query(
          "SELECT 1 FROM reply WHERE seq=? AND claimed>0 AND status IN ('unknown','submitted_unknown') LIMIT 1",
        )
        .get(seq)
    )
      return;
    const message = last ? last.text : postMessage(p, text, language);
    if (message === undefined) return;
    if (i.state !== "open" && !db.query("UPDATE interaction SET state='open' WHERE seq=?").run(seq).changes) return;
    const id = Number(
      db
        .query(
          "INSERT INTO reply(seq,text,body,status,deadline) VALUES(?,?,?,'pending',?)",
        )
        .run(seq, message, last ? last.body : text, now() + confirmMs).lastInsertRowid,
    );
    return { id, provider: p.provider, session: p.session };
  }
  function claim(provider: string, session: string) {
    const a = active(provider, session);
    if (
      !a ||
      a.status !== "pending" ||
      a.claimed ||
      a.deadline <= now() ||
      view(a.seq).state !== "open"
    )
      return;
    const s = db
      .query<
        { state: string },
        [string, string]
      >("SELECT state FROM session WHERE provider=? AND session=? AND headless=0")
      .get(provider, session);
    if (
      !s ||
      s.state === "ended" ||
      (provider === "claude" && s.state === "working")
    )
      return;
    db.query("UPDATE reply SET claimed=?,deadline=? WHERE id=?").run(
      now(),
      now() + confirmMs,
      a.id,
    );
    return { id: a.id, text: a.text, seq: a.seq };
  }
  function confirm(seq: number, id: number) {
    db.query("UPDATE interaction SET state='answered' WHERE seq=?").run(seq);
    db.query(
      "UPDATE reply SET status='cancelled' WHERE seq=? AND id>? AND claimed=0 AND status IN ('pending','unknown')",
    ).run(seq, id);
  }
  function ack(provider: string, session: string, id: number, ok: boolean) {
    const a = db
      .query<
        Attempt,
        [string, string, number]
      >("SELECT r.* FROM reply r JOIN post p USING(seq) WHERE provider=? AND session=? AND r.id=? AND claimed>0 AND status IN ('pending','unknown')")
      .get(provider, session, id);
    if (!a) return;
    const status = !ok
      ? "unknown"
      : a.observed === 1
        ? "confirmed"
        : a.status === "unknown" || a.deadline <= now()
          ? "submitted_unknown"
          : "queued";
    db.query("UPDATE reply SET status=? WHERE id=?").run(status, id);
    if (status === "confirmed") confirm(a.seq, id);
    return a.seq;
  }
  function observe(e: Envelope) {
    const a = active(e.provider, e.session);
    const matched = new Set<number>();
    if (e.event === "UserPromptSubmit") {
      // Only the next same-session submit after a claim is evidence. This also
      // finds late receipts after a timer or intervening Stop closed the card.
      const candidates = db
        .query<Attempt, [string, string, number]>(
          `SELECT r.* FROM reply r JOIN post p USING(seq)
        WHERE provider=? AND session=? AND claimed BETWEEN 1 AND ? AND observed=0 AND status IN ('pending','queued','unknown','submitted_unknown')`,
        )
        .all(e.provider, e.session, e.at);
      const matches = candidates.filter((r) => r.text === e.text);
      for (const r of candidates) {
        const match = r.text === e.text;
        const unique = match && matches.length === 1;
        const status = unique
          ? r.status === "pending" && now() < r.deadline
            ? "pending"
            : "confirmed"
          : r.status === "queued" || r.status === "submitted_unknown"
            ? "submitted_unknown"
            : "unknown";
        db.query("UPDATE reply SET observed=?,status=? WHERE id=?").run(
          unique ? 1 : -1,
          status,
          r.id,
        );
        if (match) matched.add(r.seq);
        if (status === "confirmed") confirm(r.seq, r.id);
      }
    }
    const rows = db
      .query<
        { seq: number },
        [string, string, number]
      >("SELECT i.seq FROM interaction i JOIN post p USING(seq) WHERE provider=? AND session=? AND p.at<=? AND i.state='open' AND mode='free'")
      .all(e.provider, e.session, e.at);
    for (const { seq } of rows) {
      if (matched.has(seq)) continue;
      // An already queued Codex turn can outlive the current turn's Stop.
      if (
        a?.seq === seq &&
        a.claimed &&
        (e.event === "Stop" || e.event === "StopFailure")
      )
        continue;
      if (
        a?.seq === seq &&
        !a.observed &&
        (!a.claimed || e.event !== "UserPromptSubmit")
      ) {
        const status =
          a.status === "queued"
            ? "submitted_unknown"
            : !a.claimed && e.event === "UserPromptSubmit"
              ? "terminal"
              : "unknown";
        db.query("UPDATE reply SET status=? WHERE id=?").run(status, a.id);
      }
      setState(seq, e.event === "UserPromptSubmit" ? "terminal" : "closed");
    }
    return [...new Set([...matched, ...rows.map((r) => r.seq)])];
  }
  const create = (
    seq: number,
    mode: Interaction["mode"],
    state: Interaction["state"],
    deadline: number,
  ) =>
    db
      .query("INSERT INTO interaction VALUES(?,?,?,?)")
      .run(seq, mode, state, deadline);
  return {
    view,
    finishGate: db.transaction((seq: number, text?: string) => {
      const valid =
        text !== undefined &&
        !!db
          .query(
            "UPDATE interaction SET state='answered' WHERE seq=? AND state='open' AND deadline>?",
          )
          .run(seq, now()).changes;
      if (!valid) {
        setState(seq, "expired");
        return false;
      }
      db.query(
        "INSERT INTO reply(seq,text,status,deadline) VALUES(?,?,'decision',0)",
      ).run(seq, text);
      return true;
    }),
    replies,
    enqueue: db.transaction(enqueue),
    claim: db.transaction(claim),
    ack: db.transaction(ack),
    observe,
    create,
    setState,
    tick,
  };
}
