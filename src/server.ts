import { mkdirSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { type Envelope, isEnvelope } from "./event";
import { dictionaries } from "./i18n";
import { questionMessage } from "./question";
import { languages, type Preference } from "./language";
import { initToken, savePreferences, serverLanguage, settings } from "./settings";
import { isTheme } from "./theme";
import { openStore } from "./store";
import { matchesScope, route } from "./route";
import { mediaResponse, snapshot } from "./media";
import { diffStat } from "./diff-stat";
import html from "../web-dist/index.html" with { type: "text" };
import js from "../web-dist/feed.js" with { type: "file" };
import css from "../web-dist/feed.css" with { type: "file" };
import icon from "../web/public/icon.svg" with { type: "text" };
import png from "../web/public/icon-32.png" with { type: "file" };
import touchIcon from "../web/public/apple-touch-icon.png" with { type: "file" };

const waitingIcon = icon.replace("</svg>", '<circle cx="26" cy="6" r="5" fill="#ffb24f" stroke="#183b31" stroke-width="2"/></svg>');

const assets: Record<string, [string, string]> = {
  "/feed.js": [js, "text/javascript"],
  "/feed.css": [css, "text/css"],
  "/icon-32.png": [png, "image/png"],
  "/apple-touch-icon.png": [touchIcon, "image/png"],
};
const security = {
  "Content-Security-Policy":
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};
export function serve(dir: string) {
  const cfg = settings(dir, true),
    token = Buffer.from(`Bearer ${initToken(dir)}`);
  let generatedLanguage = serverLanguage(cfg.language);
  const languageEvent = () => `event: language\ndata: ${JSON.stringify(cfg.language)}\n\n`;
  const themeEvent = () => `event: theme\ndata: ${JSON.stringify(cfg.theme)}\n\n`;
  const themedHtml = () => html.replace('data-theme="system"', `data-theme="${cfg.theme}"`);
  let page = themedHtml();
  const spool = join(dir, "spool");
  mkdirSync(spool, { recursive: true, mode: 0o700 });
  const store = openStore(join(dir, "afeed.sqlite"), Date.now, cfg.confirmMs, cfg.milestoneMs);
  const csrf = randomBytes(32).toString("hex"),
    cookie = randomBytes(32).toString("hex");
  type Verdict =
    | { behavior: "allow" | "deny" }
    | { answers: Record<string, string> };
  const waiters = new Map<number, (answer?: Verdict) => boolean>();
  const noContent = () => new Response(null, { status: 204 });
  const conflict = () => new Response(null, { status: 409 });
  const hosts = new Set([new URL(cfg.url).host]);
  const wildcard = cfg.host === "::" || cfg.host === "0.0.0.0";
  for (const ip of [
    ...(wildcard
      ? Object.values(networkInterfaces())
          .flat()
          .flatMap((i) => (i && !i.address.includes("%") ? [i.address] : []))
      : []),
    ...(["127.0.0.1", "::1", "localhost"].includes(cfg.host) || wildcard
      ? ["localhost", "127.0.0.1", "::1"]
      : []),
  ])
    hosts.add(
      new URL(`http://${ip.includes(":") ? "[" + ip + "]" : ip}:${cfg.port}`)
        .host,
    );
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>(),
    enc = new TextEncoder();
  function broadcast(message: string) {
    const bytes = enc.encode(message);
    for (const c of clients) {
      try {
        if ((c.desiredSize ?? 0) < -128) c.error();
        else {
          c.enqueue(bytes);
          continue;
        }
      } catch {
        /* disconnected */
      }
      clients.delete(c);
    }
  }
  function changed(seq: number) {
    if (!clients.size) return;
    const post = store.posts(seq - 1, seq)[0];
    if (post) broadcast(`event: update\ndata: ${JSON.stringify(post)}\n\n`);
  }
  function announce(seq: number) {
    if (!clients.size) return;
    const p = store.posts(seq - 1, seq)[0];
    broadcast(`id: ${seq}\nevent: post\ndata: ${JSON.stringify(p)}\n\n`);
  }
  let copying = false;
  async function preparePreviews() {
    if (copying) return;
    copying = true;
    try {
      for (let job; (job = store.nextPreview());) {
        const result = await snapshot(dir,job);
        store.finishPreview(job,result.preview,result.size);
        changed(job.seq);
      }
    } finally { copying = false; }
  }
  function accept(e: Envelope, deadline = 0, fromSpool = false) {
    if (!fromSpool) drain();
    const update = store.ingest(e, deadline, generatedLanguage);
    if (!update) return;
    for (const seq of update.flushed) announce(seq);
    for (const seq of update.changed) changed(seq);
    if (clients.size && update.post)
      broadcast(
        `id: ${update.post.seq}\nevent: post\ndata: ${JSON.stringify(update.post)}\n\n`,
      );
    if (clients.size)
      broadcast(
        `event: sessions\ndata: ${JSON.stringify(store.sessions())}\n\n`,
      );
    if (update.post?.deck || update.post?.attachment) setImmediate(preparePreviews);
    // A replay cannot reconstruct the checkout at the original Stop.
    if (!fromSpool && e.event === "Stop" && update.post?.kind === "done" && e.cwd) {
      const seq = update.post.seq;
      void diffStat(e.cwd).then(stats => {
        if (!stats) return;
        store.saveStats(seq, { ...stats, elapsedMs: update.elapsedMs });
        changed(seq);
      }).catch(() => { /* Metrics must never affect ingestion or session state. */ });
    }
    return update.post;
  }
  async function queue(session: string) {
    const attempt = store.actions.claim("codex", session);
    if (!attempt) return;
    let ok = false;
    try {
      const proc = Bun.spawn(
        ["codex", "queue", `--thread=${session}`, `--message=${attempt.text}`],
        { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 10000 },
      );
      ok = (await proc.exited) === 0;
    } finally {
      store.actions.ack("codex", session, attempt.id, ok);
      changed(attempt.seq);
    }
  }
  function drain() {
    for (const file of readdirSync(spool)
      .filter((f) => f.endsWith(".json"))
      .sort()) {
      const p = join(spool, file);
      try {
        const e = JSON.parse(readFileSync(p, "utf8"));
        if (!isEnvelope(e)) throw Error();
        accept(e, 0, true);
        unlinkSync(p);
      } catch {
        console.error("Could not import spool file:", file);
      }
    }
  }
  drain();
  setImmediate(preparePreviews);
  store.flush();
  const server = Bun.serve({
    hostname: cfg.host,
    port: cfg.port,
    maxRequestBodySize: 64 * 1024 * 1024,
    async fetch(req, server) {
      const { pathname, searchParams } = new URL(req.url),
        host = req.headers.get("host"),
        origin = req.headers.get("origin");
      if (
        !host ||
        !hosts.has(host) ||
        (origin !== null && origin !== `http://${host}`) ||
        req.headers.get("sec-fetch-site") === "cross-site"
      )
        return new Response(null, { status: 403 });
      // requestIP is the socket peer, not Host or a forwarding header.
      const loopbackPeer = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        server.requestIP(req)?.address ?? "",
      );
      const local =
        loopbackPeer &&
        ["127.0.0.1", "localhost", "[::1]"].includes(
          new URL(`http://${host}`).hostname,
        );
      if (req.method === "POST") {
        if (
          ["/api/events", "/api/wait", "/api/claim", "/api/ack"].includes(
            pathname,
          )
        ) {
          const auth = Buffer.from(req.headers.get("authorization") ?? "");
          if (
            !loopbackPeer ||
            origin !== null ||
            auth.length !== token.length ||
            !timingSafeEqual(auth, token)
          )
            return new Response(null, { status: 403 });
        } else {
          if (
            ![
              "/api/cursor",
              "/api/reply",
              "/api/decision",
              "/api/dismiss",
              "/api/restore",
              "/api/language",
              "/api/theme",
              "/api/deck/draft",
              "/api/deck/send",
            ].includes(pathname)
          )
            return new Response(null, { status: 404 });
          if (
            !local ||
            origin !== `http://${host}` ||
            req.headers.get("x-afeed-csrf") !== csrf ||
            !req.headers
              .get("cookie")
              ?.split(/;\s*/)
              .includes(`afeed_ui=${cookie}`)
          )
            return new Response(null, { status: 403 });
        }
        if (
          req.headers.get("content-type")?.split(";")[0] !== "application/json"
        )
          return new Response(null, { status: 415 });
        let value;
        try {
          value = await req.json();
        } catch {
          return new Response(null, { status: 400 });
        }
        if (pathname === "/api/language") {
          const language = value?.language;
          if (typeof language !== "string" || (language !== "auto" && !Object.hasOwn(languages, language)))
            return new Response(null, { status: 400 });
          savePreferences(dir, { language: language as Preference });
          cfg.language = language as Preference;
          generatedLanguage = serverLanguage(cfg.language);
          broadcast(languageEvent());
          return Response.json({ language }, { headers: security });
        }
        if (pathname === "/api/theme") {
          const theme: unknown = value?.theme;
          if (!isTheme(theme)) return new Response(null, { status: 400 });
          savePreferences(dir, { theme });
          cfg.theme = theme;
          page = themedHtml();
          broadcast(themeEvent());
          return Response.json({ theme }, { headers: security });
        }
        if (
          pathname === "/api/wait" &&
          isEnvelope(value) &&
          ["PreToolUse", "PermissionRequest"].includes(value.event)
        ) {
          const limit = Math.min(Date.now(), value.at) + cfg.waitMs;
          const deadline =
            "deadline" in value &&
            typeof value.deadline === "number" &&
            Number.isSafeInteger(value.deadline)
              ? Math.min(limit, value.deadline)
              : limit;
          const p = accept(value, deadline);
          if (!p || p.interaction.state !== "open") return noContent();
          server.timeout(req, 0);
          const { promise, resolve } = Promise.withResolvers<Response>();
          const abort = () => finish();
          const finish = (answer?: Verdict) => {
            waiters.delete(p.seq);
            clearTimeout(timer);
            req.signal.removeEventListener("abort", abort);
            const text =
              answer &&
              ("answers" in answer
                ? Object.entries(answer.answers)
                    .map(([q, a]) => `${q}: ${a}`)
                    .join("\n")
                : dictionaries[generatedLanguage][answer.behavior === "allow" ? "allowed" : "denied"]);
            const delivered = store.actions.finishGate(p.seq, text);
            changed(p.seq);
            resolve(delivered && answer ? Response.json(answer) : noContent());
            return delivered;
          };
          const timer = setTimeout(abort, Math.max(0, deadline - Date.now()));
          waiters.set(p.seq, finish);
          req.signal.addEventListener("abort", abort, { once: true });
          if (req.signal.aborted) abort();
          return promise;
        }
        if (pathname === "/api/claim" && typeof value?.session === "string") {
          const a = store.actions.claim("claude", value.session);
          return a ? Response.json(a) : noContent();
        }
        if (
          pathname === "/api/ack" &&
          typeof value?.session === "string" &&
          Number.isSafeInteger(value.id) &&
          typeof value.ok === "boolean"
        ) {
          const seq = store.actions.ack(
            "claude",
            value.session,
            value.id,
            value.ok,
          );
          if (seq) changed(seq);
          return noContent();
        }
        if ((pathname === "/api/dismiss" || pathname === "/api/restore") && Array.isArray(value?.seqs)) {
          const restore = pathname === "/api/restore";
          if (!value.seqs.every((seq: unknown) => typeof seq === "number" && Number.isSafeInteger(seq) && seq > 0) ||
              (restore && !Number.isSafeInteger(value.dismissed_at))) return new Response(null, { status: 400 });
          const result = store.visibilityBatch(value.seqs, restore ? value.dismissed_at : null);
          if (!result.seqs.length) return conflict();
          // One stream enqueue per action, even when a profile has hundreds of cards.
          if (clients.size) broadcast(result.seqs.map(seq =>
            `event: update\ndata: ${JSON.stringify(store.posts(seq - 1, seq)[0])}\n\n`).join(""));
          return Response.json(result, { headers: security });
        }
        if (
          (pathname === "/api/dismiss" || pathname === "/api/restore") &&
          Number.isSafeInteger(value?.seq)
        ) {
          const restore = pathname === "/api/restore";
          if (restore && !Number.isSafeInteger(value.dismissed_at))
            return new Response(null, { status: 400 });
          const result = store.visibility(
            value.seq,
            restore ? value.dismissed_at : null,
          );
          if (!result) return conflict();
          changed(result.seq);
          return Response.json(result, { headers: security });
        }
        if (pathname === "/api/deck/draft" && Number.isSafeInteger(value?.seq) && Number.isSafeInteger(value.revision)) {
          const deck = store.draft(value.seq,value.revision,value.decisions,value.undo === true,generatedLanguage);
          if (!deck) return conflict();
          changed(value.seq);
          return Response.json(deck, {headers:security});
        }
        let replyText = value?.text;
        if (pathname === "/api/reply" && value?.action === "answer" && Number.isSafeInteger(value.seq)) {
          const p = store.posts(value.seq - 1, value.seq)[0];
          if (p?.kind !== "question" || p.interaction.mode !== "free") return conflict();
          replyText = questionMessage(p.questions, value.answers, generatedLanguage);
          if (!replyText) return new Response(null, { status: 400 });
        }
        if (Number.isSafeInteger(value?.seq) &&
          ((pathname === "/api/deck/send" && Number.isSafeInteger(value.revision)) ||
           (pathname === "/api/reply" && (typeof replyText === "string" || value.action === "continue")))) {
          const a = pathname === "/api/deck/send"
            ? store.sendDeck(value.seq, value.revision, generatedLanguage)
            : store.actions.enqueue(value.seq, value.action === "continue" ? dictionaries[generatedLanguage].heart : replyText,
                { retry: value.retry, allowDuplicate: value.allowDuplicate === true, language: generatedLanguage });
          if (!a) return conflict();
          changed(value.seq);
          if (a.provider === "codex") void queue(a.session).catch(() => {});
          return noContent();
        }
        if (pathname === "/api/decision" && Number.isSafeInteger(value?.seq)) {
          const finish = waiters.get(value.seq);
          if (!finish) return conflict();
          const p = store.posts(value.seq - 1, value.seq)[0];
          if (
            p.interaction.deadline <= Date.now() ||
            p.interaction.state !== "open"
          ) {
            finish();
            return conflict();
          }
          if (
            p.interaction.mode === "ask" &&
            p.questions.length &&
            value.answers &&
            p.questions.every(
              (q) =>
                Object.hasOwn(value.answers, q.text) &&
                typeof value.answers[q.text] === "string" &&
                value.answers[q.text].trim() &&
                value.answers[q.text].length <= 32000,
            )
          )
            return finish({
              answers: Object.fromEntries(
                p.questions.map((q) => [q.text, value.answers[q.text]]),
              ),
            })
              ? noContent()
              : conflict();
          else if (
            p.interaction.mode === "permission" &&
            (value.behavior === "deny" ||
              (value.behavior === "allow" && p.text !== "null"))
          )
            return finish({ behavior: value.behavior })
              ? noContent()
              : conflict();
          else return new Response(null, { status: 400 });
        }
        if (pathname === "/api/events" && isEnvelope(value)) accept(value);
        else if (
          pathname === "/api/cursor" &&
          value &&
          Number.isSafeInteger(value.seq) &&
          value.seq >= 0
        )
          store.mark(value.seq);
        else return new Response(null, { status: 400 });
        return new Response(null, { status: 204 });
      }
      if (req.method !== "GET") return new Response(null, { status: 405 });
      if (pathname.startsWith("/media/")) {
        if (!local || req.headers.get("sec-fetch-site") === "same-site") return new Response(null,{status:403});
        const file = pathname.slice(7);
        return store.verifiedMedia(file) ? mediaResponse(dir,file) : new Response(null,{status:404});
      }
      const apiView = pathname === "/api/feed" ? route("/") :
        pathname.startsWith("/api/") ? route(pathname.slice(4)) : undefined;
      if (apiView) {
        const sessions = store.sessions();
        const posts = apiView.page === "post" ? store.posts(apiView.seq - 1, apiView.seq)
          : store.posts(0, undefined, apiView);
        const scoped = apiView.page === "post" ? sessions.filter(s => s.provider === posts[0]?.provider && s.session === posts[0]?.session)
          : sessions.filter(s => matchesScope(apiView, s));
        if (apiView.page !== "feed" && !posts.length && !scoped.length)
          return Response.json({ language: cfg.language }, { status: 404, headers: security });
        return Response.json(
          {
            posts,
            sessions: scoped,
            cursor: store.cursor(),
            language: cfg.language,
            csrf: local ? csrf : "",
          },
          {
            headers: local
              ? {
                  ...security,
                  "Set-Cookie": `afeed_ui=${cookie}; HttpOnly; SameSite=Strict; Path=/api`,
                }
              : security,
          },
        );
      }
      if (pathname === "/api/stream") {
        const id =
          req.headers.get("last-event-id") ?? searchParams.get("after") ?? "0";
        if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)))
          return new Response(null, { status: 400 });
        server.timeout(req, 0);
        let client: ReadableStreamDefaultController<Uint8Array>;
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            client = c;
            c.enqueue(enc.encode(languageEvent() + themeEvent()));
            // SSE IDs order new posts, not edits. Replay mutable history on reconnect.
            for (const p of store.posts(0, Number(id)))
              c.enqueue(
                enc.encode(`event: update\ndata: ${JSON.stringify(p)}\n\n`),
              );
            for (const p of store.posts(Number(id)))
              c.enqueue(
                enc.encode(
                  `id: ${p.seq}\nevent: post\ndata: ${JSON.stringify(p)}\n\n`,
                ),
              );
            c.enqueue(
              enc.encode(
                `event: sessions\ndata: ${JSON.stringify(store.sessions())}\n\n`,
              ),
            );
            clients.add(c);
          },
          cancel() {
            clients.delete(client);
          },
        });
        return new Response(stream, {
          headers: {
            ...security,
            "Content-Type": "text/event-stream",
            "X-Accel-Buffering": "no",
          },
        });
      }
      if (route(pathname))
        return new Response(page, { headers: { ...security, "Content-Type": "text/html; charset=utf-8" } });
      if (pathname === "/icon.svg" || pathname === "/icon-waiting.svg")
        return new Response(pathname === "/icon.svg" ? icon : waitingIcon, {
          headers: { ...security, "Content-Type": "image/svg+xml" },
        });
      const asset = Object.hasOwn(assets, pathname) ? assets[pathname] : undefined;
      return asset
        ? new Response(Bun.file(asset[0]), {
            headers: { ...security, "Content-Type": asset[1] },
          })
        : new Response(null, { status: 404 });
    },
  });
  setInterval(drain, 5000).unref();
  setInterval(() => {
    if (store.hasDueWindow()) {
      drain(); // An offline Stop may predate the deadline that is due now.
      for (const seq of store.flush()) announce(seq);
    }
    for (const seq of store.actions.tick()) changed(seq);
  }, 500).unref();
  setInterval(store.expire, 3600000).unref();
  setInterval(() => broadcast(": heartbeat\n\n"), 15000).unref();
  console.log(`afeed ${cfg.url}`);
  return server;
}
