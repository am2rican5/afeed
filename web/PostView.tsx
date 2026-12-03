import { useEffect, useRef, useState } from "react";
import { canDismiss, type Post, type State } from "../src/event";
import { sessionPath } from "../src/route";
import { Carousel } from "./Carousel";
import { QuestionForm } from "./QuestionForm";
import { Avatar } from "./Avatar";

import { dictionaries, type Message } from "../src/i18n";
import { errorKey, RequestError, useLocale } from "./locale";

const heartMessages = new Set(Object.values(dictionaries).map(d => d.heart));
export const short = (path: string) =>
  path.split("/").filter(Boolean).at(-1) || path;
const paths = {
  heart:
    "M20.8 4.8a5.4 5.4 0 0 0-7.6 0L12 6l-1.2-1.2a5.4 5.4 0 0 0-7.6 7.6L12 21l8.8-8.6a5.4 5.4 0 0 0 0-7.6Z",
  comment: "M21 11.5a9 9 0 1 0-4.8 8L21 21l-1.4-5a9 9 0 0 0 1.4-4.5Z",
  share: "m2 4 20-2-6 20-5-9-9-9Zm9 9L22 2",
  bookmark: "M5 3h14v18l-7-5-7 5z",
  more: "M4 12h.1m7.9 0h.1m7.9 0h.1",
};
function Icon({
  name,
  filled = false,
}: {
  name: keyof typeof paths;
  filled?: boolean;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={name === "more" ? 3 : 1.8}
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export async function postJson(path: string, csrf: string, value: object) {
  const r = await fetch("/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Afeed-Csrf": csrf },
    body: JSON.stringify(value),
  });
  if (!r.ok)
    throw new RequestError(r.status === 409 ? "conflict" : r.status === 403 ? "forbidden" : "sendError");
  return r;
}
export function PostView({
  p,
  name,
  sessionState,
  csrf,
  onDismiss,
}: {
  p: Post;
  name: string;
  sessionState: State | undefined;
  csrf: string;
  onDismiss: (seq: number) => Promise<void>;
}) {
  const { t, date, relative } = useLocale();
  const { mode, state, deadline } = p.interaction,
    gate = mode !== "free",
    feedQuestion = !gate && p.kind === "question" && p.questions.length > 0,
    last = p.replies.at(-1);
  const [text, setText] = useState(""),
    [show, setShow] = useState<boolean>(),
    [menu, setMenu] = useState(false),
    [saved, setSaved] = useState(
      () => localStorage.getItem("afeed:save:" + p.seq) === "1",
    ),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState<Message>(),
    [now, time] = useState(Date.now);
  const commentsOpen = show ?? (feedQuestion && !!last);
  const input = useRef<HTMLInputElement>(null);
  const article = useRef<HTMLElement>(null);
  useEffect(() => {
    const waiting = gate && state === "open" && now < deadline;
    if (!waiting && now - p.at >= 3600_000) return;
    const timer = setTimeout(() => time(Date.now()), waiting ? 500 : 60_000);
    return () => clearTimeout(timer);
  }, [gate, state, now, deadline, p.at]);
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000)),
    open = state === "open" && !!csrf && !p.headless;
  const historical = (state === "terminal" || state === "closed") && !p.deck && !gate &&
    !!sessionState && sessionState !== "ended" && !p.headless && !!csrf;
  const writable = (open || historical) && !gate && !last,
    username = `${short(p.project)}${p.branch ? "@" + p.branch : ""} · ${name}`;
  async function send(path: string, value: object) {
    if (busy) return;
    setBusy(true);
    setNote(undefined);
    try {
      await postJson(path, csrf, { seq: p.seq, ...value });
      setText("");
      setShow(true);
    } catch (e) {
      setNote(errorKey(e));
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(`${location.origin}/post/${p.seq}`);
      setNote("linkCopied");
    } catch {
      setNote("copyDenied");
    }
  }
  return (
    <article ref={article} id={"post-" + p.seq} data-seq={p.seq}>
      <header>
        <a href={sessionPath(p)} aria-label={t("sessionProfile", { name: `${username} · ${p.provider}:${p.session}` })}>
          <Avatar subject={p} />
        </a>
        <div>
          <a href={sessionPath(p)}><strong title={p.project}>{username}</strong></a>{" "}
          <time dateTime={new Date(p.at).toISOString()} title={date.format(p.at)}>
            • {Math.abs(now - p.at) < 3600_000 ? relative.format(Math.round((p.at - now) / 60000), "minute") : date.format(p.at)}
          </time>
          <small>
            {p.provider === "claude" ? "Claude" : "Codex"}
            {p.headless ? " · " + t("headless") : ""}
          </small>
        </div>
        <button
          className="icon more"
          aria-label={t("postMenu")}
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <Icon name="more" />
        </button>
      </header>
      {menu && (
        <div className="post-menu">
          <span>{p.project}</span>
          <button onClick={() => void copy()}>{t("copyLink")}</button>
        </div>
      )}
      <Carousel post={p} local={!!csrf} />
      {p.deck && <div className="deck-teaser"><strong>{p.replies.length ? t("reviewed") : t("candidateCount", { count: p.deck.candidates.length })}</strong> <a href={`/?swipe=${p.seq}`}>{t("openSwipe")}</a></div>}
      {gate && (
        <section className="decision">
          {mode === "ask" && <small>{t("waitingTurn")}</small>}
          {mode === "permission" && (
            <pre>{p.text === "null" ? t("noInput") : p.text}</pre>
          )}
          {open && remaining > 0 ? (
            <>
              <small>
                {t("remaining", { time: `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}` })}
              </small>
              {mode === "permission" ? (
                <div className="options">
                  <button
                    disabled={busy || p.text === "null"}
                    onClick={() => void send("decision", { behavior: "allow" })}
                  >
                    {t("allow")}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => void send("decision", { behavior: "deny" })}
                  >
                    {t("deny")}
                  </button>
                </div>
              ) : (
                <QuestionForm questions={p.questions} waiting disabled={busy}
                  onSend={answers => void send("decision", {
                    answers: Object.fromEntries(p.questions.map((q, i) => [q.text, answers[i]])),
                  })} />
              )}
            </>
          ) : (
            <strong>
              {state === "answered" ? t("answered") : t("answerTerminal")}
            </strong>
          )}
        </section>
      )}
      <div className="actions">
        {p.kind === "done" && (
          <button
            className="icon"
            aria-label={t("heart")}
            title={t("heartHint")}
            disabled={!writable || busy}
            onClick={() => void send("reply", { action: "continue" })}
          >
            <Icon
              name="heart"
              filled={p.replies.some((r) => heartMessages.has(r.text))}
            />
          </button>
        )}
        <button
          className="icon"
          aria-label={t("goComments")}
          onClick={() => {
            setShow(true);
            input.current?.focus();
          }}
        >
          <Icon name="comment" />
        </button>
        <button
          className="icon"
          aria-label={t("copyLink")}
          onClick={() => void copy()}
        >
          <Icon name="share" />
        </button>
        {canDismiss(p) && (
          <button
            className="dismiss"
            disabled={busy || !csrf}
            title={t("dismissHint")}
            aria-label={t("dismissLabel")}
            onClick={async () => {
              setBusy(true);
              try {
                if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
                  await article.current?.animate(
                    [
                      { opacity: 1 },
                      { opacity: 0.15, transform: "translateY(-8px)" },
                    ],
                    { duration: 160, easing: "ease-out" },
                  ).finished;
                await onDismiss(p.seq);
              } catch (e) {
                setNote(
                  errorKey(e),
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("dismiss")}
          </button>
        )}
        <button
          className="icon save"
          aria-label={t("bookmark")}
          aria-pressed={saved}
          onClick={() => {
            if (saved) localStorage.removeItem("afeed:save:" + p.seq);
            else localStorage.setItem("afeed:save:" + p.seq, "1");
            setSaved(!saved);
          }}
        >
          <Icon name="bookmark" filled={saved} />
        </button>
      </div>
      <p className="summary">
        <strong>{username}</strong> {p.summary}
      </p>
      {feedQuestion && <section className="decision">
        <small>{t("nextTurn")}</small>
        {!last && <QuestionForm questions={p.questions} waiting={false} disabled={!writable || busy}
          onSend={answers => void send("reply", { action: "answer", answers })} />}
      </section>}
      {!gate && !feedQuestion &&
        p.questions.map((q) => (
          <p key={q.id}>
            {q.text}
            {q.options.length > 0 ? " · " + q.options.join(" / ") : ""}
          </p>
        ))}
      {p.text && !gate && (
        <details>
          <summary>{t("more")}</summary>
          <pre>{p.text}</pre>
        </details>
      )}
      <button
        className="comments-toggle"
        aria-expanded={commentsOpen}
        onClick={() => setShow(!commentsOpen)}
      >
        {t("comments", { count: p.replies.length })}
      </button>
      {commentsOpen && (
        <ul className="comments">
          {p.replies.map((r) => (
            <li key={r.id}>
              <strong>{t("me")}</strong> {r.text} <small>{t(r.status)}</small>
              {r.message && <details><summary>{t("fullMessage")}</summary><pre>{r.message}</pre></details>}
              {open &&
                r.id === last?.id &&
                (r.status === "unknown" ||
                  r.status === "submitted_unknown") && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      const allowDuplicate = p.replies.some(
                        (attempt) => attempt.duplicateRisk,
                      );
                      if (
                        allowDuplicate &&
                        !window.confirm(
                          t("retryWarning"),
                        )
                      )
                        return;
                      void send("reply", {
                        text: r.text,
                        retry: r.id,
                        allowDuplicate,
                      });
                    }}
                  >
                    {t("retry")}
                  </button>
                )}
            </li>
          ))}
        </ul>
      )}
      {state === "terminal" && <small>{t("terminal")}</small>}
      {writable && !p.deck && <small>{t("replyTarget", { seq: p.seq })}</small>}
      {!gate && !p.deck && (
        <form
          className="compose"
          onSubmit={(e) => {
            e.preventDefault();
            void send("reply", { text });
          }}
        >
          <input
            ref={input}
            aria-label={t("comment")}
            placeholder={t("compose")}
            value={text}
            maxLength={32000}
            disabled={!writable || busy}
            onChange={(e) => setText(e.target.value)}
          />
          <button disabled={!writable || !text.trim() || busy}>{t("publish")}</button>
        </form>
      )}
      {note && <small role="status">{t(note)}</small>}
    </article>
  );
}
