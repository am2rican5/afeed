import { useEffect, useRef, useState } from "react";
import type { Post } from "../src/event";
import type { Decision, Deck } from "../src/deck";
import { postJson, short } from "./PostView";
import { PreviewView } from "./Preview";
import { Avatar } from "./Avatar";
import "./swipe.css";
import type { Message } from "../src/i18n";
import { errorKey, useLocale } from "./locale";

export function Swipe({
  posts,
  decks,
  csrf,
  nameOf,
}: {
  posts: Post[];
  decks: Post[];
  csrf: string;
  nameOf: (post: Post) => string;
}) {
  const { t } = useLocale();
  const seq = Number(new URLSearchParams(location.search).get("swipe"));
  const post = seq ? posts.find((p) => p.seq === seq && p.deck) : decks[0];
  if (!post?.deck)
    return (
      <section className="empty">
        <h2>{t("noDeck")}</h2>
        <a href="/">{t("backFeed")}</a>
      </section>
    );
  return (
    <>
      <DeckView key={post.seq} post={post} deck={post.deck} csrf={csrf} name={nameOf(post)} />
      {decks.some((p) => p.seq !== post.seq) && (
        <section className="other-decks">
          <h2>{t("otherDecks")}</h2>
          {decks
            .filter((p) => p.seq !== post.seq)
            .map((p) => (
              <a key={p.seq} href={"/?swipe=" + p.seq}>
                {p.title}
              </a>
            ))}
        </section>
      )}
    </>
  );
}
function DeckView({
  post,
  deck,
  csrf,
  name,
}: {
  post: Post;
  deck: Deck;
  csrf: string;
  name: string;
}) {
  const { t } = useLocale();
  const [editor, setEditor] = useState<{
    index: number;
    revision: number;
  } | null>(null);
  const [writing, setWriting] = useState(false),
    [note, setNote] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<Message>();
  const [saved, setSaved] = useState<Deck | null>(null);
  const d = saved && saved.revision > deck.revision ? saved : deck;
  const index =
    editor?.revision === d.revision ? editor.index : d.decisions.length;
  const editingNote = writing && editor?.revision === d.revision;
  const candidate = d.candidates[index],
    prior = d.decisions[index];
  const readOnly =
    !csrf ||
    !!post.headless ||
    !!post.replies.length ||
    post.interaction.state !== "open";
  const pointer = useRef<{ x: number; y: number; id: number; revision: number } | null>(null);
  const [direction, setDirection] = useState("");
  const drag = (dx: number, dy: number) =>
    Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 48
      ? dx > 0
        ? "accept"
        : "reject"
      : dy < -48 && -dy > Math.abs(dx)
        ? "revise"
        : "";
  function edit(i: number) {
    setEditor({ index: i, revision: d.revision });
    setWriting(false);
    setNote(d.decisions[i]?.note ?? "");
  }
  function revise() {
    edit(index);
    setWriting(true);
  }
  async function change(payload: object) {
    if (busy || readOnly) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await postJson("deck/draft", csrf, {
        seq: post.seq,
        revision: d.revision,
        ...payload,
      });
      setSaved(await res.json());
      setEditor(null);
      setWriting(false);
    } catch (e) {
      setError(errorKey(e));
    } finally {
      setBusy(false);
    }
  }
  function decide(vote: Decision["vote"], text = prior?.note ?? "") {
    const decisions = d.decisions.slice();
    if (d.pick === 1 && vote === "accept") {
      const prev = decisions.findIndex(
        (v, i) => i !== index && v.vote === "accept",
      );
      if (prev !== -1) {
        if (
          !confirm(
            t("replace", { previous: d.candidates[prev].title, next: candidate.title }),
          )
        )
          return;
        decisions[prev] = { ...decisions[prev], vote: "reject" };
      }
    }
    decisions[index] = { vote, note: text.trim() };
    void change({ decisions });
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        busy ||
        readOnly ||
        e.repeat ||
        e.isComposing ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target instanceof HTMLElement &&
          e.target.closest("textarea,input,select,[contenteditable=true]"))
      )
        return;
      if (e.key === "Backspace" && d.canUndo) {
        e.preventDefault();
        void change({ undo: true });
      } else if (
        candidate &&
        !editingNote &&
        ["ArrowUp", "ArrowLeft", "ArrowRight"].includes(e.key)
      ) {
        e.preventDefault();
        if (e.key === "ArrowUp") revise();
        else decide(e.key === "ArrowLeft" ? "reject" : "accept");
      }
    }
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  async function send() {
    if (busy || readOnly) return;
    setBusy(true);
    setError(undefined);
    try {
      await postJson("deck/send", csrf, {
        seq: post.seq,
        revision: d.revision,
      });
      location.assign("/#post-" + post.seq);
    } catch (e) {
      setError(errorKey(e));
      setBusy(false);
    }
  }
  return (
    <section className="swipe-view">
      <header>
        <Avatar subject={post} />
        <strong>{short(post.project)} · {name}</strong>
        <h2>{post.title}</h2>
        <p>{post.summary}</p>
      </header>
      {readOnly && (
        <p>
          {post.replies.length ? t("reviewed") : t("readOnly")} ·{" "}
          <a href={"/post/" + post.seq}>{t("viewPost")}</a>
        </p>
      )}
      {candidate ? (
        <>
          <div className="deck-position">
            <span>
              {t("position", { index: index + 1, total: d.candidates.length })}
            </span>
            <span>{d.pick === 1 ? t("pickOne") : t("pickMany")}</span>
          </div>
          <div
            className="swipe-card"
            data-direction={direction}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0 || busy || readOnly || editingNote)
                return;
              pointer.current = { x: e.clientX, y: e.clientY, id: e.pointerId, revision: d.revision };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const p = pointer.current;
              if (p?.id === e.pointerId)
                setDirection(drag(e.clientX - p.x, e.clientY - p.y));
            }}
            onPointerCancel={() => {
              pointer.current = null;
              setDirection("");
            }}
            onPointerUp={(e) => {
              const p = pointer.current;
              if (p?.id !== e.pointerId) return;
              pointer.current = null;
              setDirection("");
              if (p.revision !== d.revision || readOnly || busy) return;
              const action = drag(e.clientX - p.x, e.clientY - p.y);
              if (action === "revise") revise();
              else if (action) decide(action);
            }}
          >
            <PreviewView candidate={candidate} local={!!csrf} />
            <div className="candidate-caption">
              <h3>{candidate.title}</h3>
              <p>{candidate.description}</p>
            </div>
          </div>
          {!readOnly &&
            (editingNote ? (
              <form
                className="revision-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  decide(prior?.vote ?? "revise", note);
                }}
              >
                <label>
                  {t("revision")}
                  <textarea
                    autoFocus
                    required={!prior || prior.vote === "revise"}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={32000}
                  />
                </label>
                <button type="button" onClick={() => setWriting(false)}>
                  {t("cancel")}
                </button>
                <button
                  disabled={
                    busy ||
                    ((!prior || prior.vote === "revise") && !note.trim())
                  }
                >
                  {t("saveRevision")}
                </button>
              </form>
            ) : (
              <div className="swipe-actions">
                <button disabled={busy} onClick={() => decide("reject")}>
                  ← {t("reject")}
                </button>
                <button disabled={busy} onClick={revise}>
                  ↑ {t("revise")}
                </button>
                <button disabled={busy} onClick={() => decide("accept")}>
                  {t("accept")} →
                </button>
              </div>
            ))}
          {editor?.revision === d.revision && !editingNote && (
            <button onClick={() => setEditor(null)}>{t("backReview")}</button>
          )}
        </>
      ) : (
        <>
          <h3>{t("summary")}</h3>
          <ol className="decision-list">
            {d.candidates.map((c, i) => (
              <li key={c.id}>
                <div>
                  <strong>
                    {c.id} {c.title}
                  </strong>
                  <p>
                    {t(d.decisions[i].vote)}
                    {d.decisions[i].note && ` · ${d.decisions[i].note}`}
                  </p>
                </div>
                {!readOnly && (
                  <button
                    aria-label={t("editDecision", { title: c.title })}
                    onClick={() => edit(i)}
                  >
                    {t("edit")}
                  </button>
                )}
              </li>
            ))}
          </ol>
          {!readOnly && (
            <button
              className="send-deck"
              disabled={busy}
              onClick={() => void send()}
            >
              {t("sendDecisions")}
            </button>
          )}
        </>
      )}
      {!readOnly && (
        <footer>
          <span>{busy ? t("saving") : t("draft")}</span>
          <button
            disabled={!d.canUndo || busy}
            onClick={() => void change({ undo: true })}
          >
            {t("undoLast")}
          </button>
        </footer>
      )}
      {error && <p role="alert">{t(error)}</p>}
    </section>
  );
}
