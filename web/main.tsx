import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { canDismiss, type Feed, type Post, type Session } from "../src/event";
import { identity, sessionKey, sessionName } from "../src/identity";
import { Avatar } from "./Avatar";
import { Paper, paperStyle } from "./Paper";
import { CardArt, coverMedia } from "./CardArt";
import "./style.css";
import { PostView, postJson, short } from "./PostView";
import { matchesScope, projectPath, route, sessionPath } from "../src/route";
import { Swipe } from "./Swipe";

import { languages, resolveLanguage, type Preference } from "../src/language";
import type { Message } from "../src/i18n";
import { isTheme, type Theme } from "../src/theme";
import { Locale, errorKey, uiLocale } from "./locale";

const view = route(location.pathname)!;
const swipe = view.page === "feed" && new URLSearchParams(location.search).has("swipe");
const timeline = !swipe && (view.page === "feed" || view.page === "session");
const inView = (p: Post) => view.page === "post" ? p.seq === view.seq : matchesScope(view, p);

function seenAt(s: Session) {
  return Number(localStorage.getItem("afeed:story:" + sessionKey(s)) ?? 0);
}
function App() {
  const [feed, setFeed] = useState<Feed | null>(null),
    [connection, setConnection] = useState<Message>("connecting"),
    [firstPending, setFirstPending] = useState<number | null>(null);
  const [toast, setToast] = useState<{
    seqs: number[];
    dismissed_at: number;
  } | null>(null);
  const [visibilityError, setVisibilityError] = useState<Message>();
  const [languageError, setLanguageError] = useState(false);
  const [themeError, setThemeError] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => {
    const initial = document.documentElement.dataset.theme;
    return isTheme(initial) ? initial : "system";
  });
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const [preference, setPreference] = useState<Preference>("auto");
  const [browserLanguages, setBrowserLanguages] = useState(navigator.languages);
  const language = resolveLanguage(preference, browserLanguages);
  const locale = useMemo(() => uiLocale(language), [language]);
  const { t } = locale;
  const localeRef = useRef(locale);
  localeRef.current = locale;
  useLayoutEffect(() => {
    document.documentElement.lang = locale.tag;
    document.title = `afeed · ${t("sessionFeed")}`;
  }, [locale, t]);
  useEffect(() => {
    const changed = () => setBrowserLanguages(navigator.languages);
    addEventListener("languagechange", changed);
    return () => removeEventListener("languagechange", changed);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  const [prefs, setPrefs] = useState(false),
    [permission, setPermission] = useState(() =>
      typeof Notification === "undefined"
        ? "unsupported"
        : Notification.permission,
    );
  const [hidden, setHidden] = useState<string[]>(() => {
    try {
      const x = JSON.parse(localStorage.getItem("afeed:hidden") ?? "[]");
      return Array.isArray(x)
        ? x.filter((v: unknown) => typeof v === "string")
        : [];
    } catch {
      return [];
    }
  });
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const following = useRef(true),
    initial = useRef(true),
    read = useRef(0),
    bootCursor = useRef(0),
    newest = useRef(0),
    jump = useRef(false);
  const token = useRef("");
  async function hide(seqs: number[]) {
    const res = await postJson("dismiss", token.current, { seqs });
    setVisibilityError(undefined);
    setToast(await res.json());
  }
  async function restore(seqs: number[], dismissed_at: number) {
    try {
      await postJson("restore", token.current, { seqs, dismissed_at });
      setToast(t => {
        if (!t || t.dismissed_at !== dismissed_at) return t;
        if (t.seqs === seqs) return null;
        const remaining = t.seqs.filter(seq => !seqs.includes(seq));
        return remaining.length ? { ...t, seqs: remaining } : null;
      });
      setVisibilityError(undefined);
    } catch (e) {
      setVisibilityError(
        errorKey(e, "restoreError"),
      );
    }
  }
  useEffect(() => {
    const refresh = (e: PageTransitionEvent) => { if (e.persisted) location.reload(); };
    addEventListener("pageshow", refresh);
    return () => removeEventListener("pageshow", refresh);
  }, []);
  useEffect(() => {
    let stream: EventSource | undefined,
      retry: ReturnType<typeof setTimeout>,
      closed = false;
    const ac = new AbortController();
    async function connect() {
      try {
        const response = await fetch(view.page === "feed" ? "/api/feed" : "/api" + location.pathname, { signal: ac.signal });
        const missing = response.status === 404;
        if (!response.ok && !missing) throw Error();
        const data: Feed = await response.json();
        if (closed) return;
        setPreference(data.language);
        if (missing) setConnection("notFound");
        else {
          newest.current = data.posts.at(-1)?.seq ?? 0;
          token.current = data.csrf;
          bootCursor.current = read.current = data.cursor;
          setFeed(data);
        }
        stream = new EventSource(`/api/stream?after=${newest.current}`);
        stream.addEventListener("language", (e) => setPreference(JSON.parse(e.data)));
        stream.addEventListener("theme", (e) => setTheme(JSON.parse(e.data)));
        if (missing) return;
        stream.onopen = () => setConnection("connected");
        stream.onerror = () => setConnection("reconnecting");
        stream.addEventListener("sessions", (e) => {
          const sessions: Session[] = JSON.parse(e.data);
          setFeed((f) => f && { ...f, sessions: sessions.filter(s => matchesScope(view, s)) });
        });
        stream.addEventListener("update", (e) => {
          const p: Post = JSON.parse(e.data);
          if (!inView(p)) return;
          setFeed(
            (f) =>
              f && {
                ...f,
                posts: (view.page === "project" || view.page === "session") && p.dismissed_at === null && !f.posts.some(v => v.seq === p.seq)
                  ? [...f.posts,p].sort((a,b) => a.seq-b.seq) : f.posts.map((v) => (v.seq === p.seq ? p : v)),
              },
          );
        });
        stream.addEventListener("post", (e) => {
          const p: Post = JSON.parse(e.data);
          if (!inView(p)) return;
          if (p.seq <= newest.current) return;
          newest.current = p.seq;
          if (
            timeline && p.dismissed_at === null &&
            (!p.headless || !hiddenRef.current.includes(p.project))
          ) {
            if (following.current) jump.current = true;
            else setFirstPending((n) => n ?? p.seq);
            if (
              (p.kind === "question" || p.kind === "permission") &&
              typeof Notification !== "undefined" &&
              Notification.permission === "granted"
            )
              try {
                new Notification(localeRef.current.t(p.kind) + " · " + short(p.project), {
                  body: p.interaction.mode === "permission" ? localeRef.current.t("reviewTool") : p.summary,
                  tag: `afeed-${p.seq}`,
                });
              } catch {
                /* browser refused */
              }
          }
          setFeed((f) => f && { ...f, posts: [...f.posts, p] });
        });
      } catch {
        if (!closed) {
          setConnection("reconnecting");
          retry = setTimeout(connect, 1500);
        }
      }
    }
    void connect();
    return () => {
      closed = true;
      ac.abort();
      stream?.close();
      clearTimeout(retry);
    };
  }, []);
  useEffect(() => {
    if (!timeline) return;
    let timer: ReturnType<typeof setTimeout>;
    function scroll() {
      following.current =
        document.documentElement.scrollHeight - innerHeight - scrollY < 48;
      if (following.current) setFirstPending(null);
      // A filtered timeline cannot mark unseen posts from other sessions as read.
      if (view.page !== "feed" || !token.current) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.visibilityState !== "visible") return;
        const cards =
          document.querySelectorAll<HTMLElement>("article[data-seq]");
        let seen = read.current;
        for (const el of cards) {
          const r = el.getBoundingClientRect();
          if (r.top > innerHeight * 0.65) break;
          if (r.bottom > 0) seen = Math.max(seen, Number(el.dataset.seq));
        }
        if (seen > read.current)
          void postJson("cursor", token.current, { seq: seen })
            .then(() => {
              read.current = Math.max(read.current, seen);
            })
            .catch(() => {});
      }, 140);
    }
    addEventListener("scroll", scroll, { passive: true });
    addEventListener("resize", scroll);
    document.addEventListener("visibilitychange", scroll);
    return () => {
      removeEventListener("scroll", scroll);
      removeEventListener("resize", scroll);
      document.removeEventListener("visibilitychange", scroll);
      clearTimeout(timer);
    };
  }, []);
  useLayoutEffect(() => {
    if (!feed || !timeline) return;
    if (initial.current) {
      initial.current = false;
      const first = feed.posts.find(
        (p) =>
          p.dismissed_at === null &&
          p.seq > bootCursor.current &&
          (!p.headless || !hiddenRef.current.includes(p.project)),
      );
      if (/^#post-\d+$/.test(location.hash))
        document.getElementById(location.hash.slice(1))?.scrollIntoView();
      else if (first && (bootCursor.current > 0 || view.page === "session"))
        document.getElementById(`post-${first.seq}`)?.scrollIntoView();
      else if (!first) scrollTo(0, document.documentElement.scrollHeight);
    } else if (jump.current) {
      jump.current = false;
      scrollTo(0, document.documentElement.scrollHeight);
    }
    window.dispatchEvent(new Event("scroll"));
  }, [feed?.posts]);
  const visible = (p: Post | Session) =>
    !p.headless || !hidden.includes(p.project);
  const posts =
      feed?.posts.filter((p) => p.dismissed_at === null && visible(p)) ?? [],
    dismissed = feed?.posts.filter((p) => p.dismissed_at !== null) ?? [],
    pending =
      firstPending === null
        ? 0
        : posts.reduce((n, p) => n + Number(p.seq >= firstPending), 0),
    sessions = feed?.sessions.filter(visible) ?? [];
  const sessionsByKey = useMemo(() => new Map(feed?.sessions.map(s => {
    const key = sessionKey(s);
    return [key, { state: s.state, name: sessionName(key, s.sessionTitle) }] as const;
  })), [feed?.sessions]);
  const nameOf = (s: Pick<Session, "provider" | "session">) => {
    const key = sessionKey(s);
    return sessionsByKey.get(key)?.name ?? sessionName(key);
  };
  const waitingForAnswer = posts.some(p => !p.headless && p.interaction.state === "open" &&
    (p.kind === "question" || p.kind === "permission") && !p.replies.length);
  useEffect(() => {
    const icon = document.querySelector<HTMLLinkElement>("#tab-icon")!;
    icon.href = waitingForAnswer ? "/icon-waiting.svg" : "/icon.svg";
  }, [waitingForAnswer]);
  const session = view.page === "session" ? feed?.sessions[0] : undefined;
  const projects = [
    ...new Set([
      ...(feed?.sessions ?? []).filter((s) => s.headless).map((s) => s.project),
      ...hidden,
    ]),
  ].sort();
  const decks = posts.filter(p => p.deck && !p.replies.length && !p.headless && p.interaction.state === "open");
  const hideFromProfile = (seqs: number[]) => hide(seqs).catch(e => setVisibilityError(errorKey(e)));
  const dismissAll = (view.page === "project" || view.page === "session") &&
    <button className="dismiss-all" disabled={!feed?.csrf || !posts.some(canDismiss)}
      onClick={() => void hideFromProfile(posts.filter(canDismiss).map(p => p.seq))}>{t("dismissAll")}</button>;
  return (
    <Locale.Provider value={locale}>
      <nav>
        <div className="bar">
          <h1>
            <a href="/" aria-label={t("sessionFeed")}>afeed<span>.</span></a>
          </h1>
          {view.page === "feed" && <div className="feed-tabs"><a href="/" aria-current={!swipe ? "page" : undefined}>{t("feed")}</a><a href="/?swipe" aria-current={swipe ? "page" : undefined}>{t("swipe")} <b>{decks.length}</b></a></div>}
          <span
            className={
              "connection " + (connection === "connected" ? "online" : "")
            }
          >
            {t(connection)}
          </span>
          <button aria-expanded={prefs} onClick={() => setPrefs(!prefs)}>
            {t("settings")}
          </button>
        </div>
      </nav>
      <main>
        {prefs && (
          <aside>
            <h2>{t("settings")}</h2>
            {feed && <label>{t("language")}
              <select value={preference} disabled={!feed.csrf} onChange={async e => {
                const language = e.currentTarget.value;
                try {
                  await postJson("language", token.current, { language });
                  setLanguageError(false);
                } catch { setLanguageError(true); }
              }}>
                <option value="auto">{t("auto")}</option>
                {Object.entries(languages).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
              </select>
            </label>}
            {languageError && <p role="alert">{t("saveLanguageError")}</p>}
            {feed && <label>{t("theme")}
              <select value={theme} disabled={!feed.csrf} onChange={async e => {
                try {
                  await postJson("theme", token.current, { theme: e.currentTarget.value });
                  setThemeError(false);
                } catch { setThemeError(true); }
              }}>
                <option value="system">{t("systemTheme")}</option>
                <option value="light">{t("lightTheme")}</option>
                <option value="dark">{t("darkTheme")}</option>
              </select>
            </label>}
            {themeError && <p role="alert">{t("saveThemeError")}</p>}
            <button
              disabled={permission !== "default"}
              onClick={() => {
                void Notification.requestPermission().then(setPermission);
              }}
            >
              {permission === "granted"
                ? t("notifyOn")
                : permission === "denied"
                  ? t("notifyBlocked")
                  : permission === "unsupported"
                    ? t("notifyUnsupported")
                    : t("notifyEnable")}
            </button>
            <h3>{t("hideHeadless")}</h3>
            {!projects.length && <small>{t("noHeadless")}</small>}
            {projects.map((project) => (
              <label key={project}>
                <input
                  type="checkbox"
                  checked={hidden.includes(project)}
                  onChange={(e) => {
                    const next = e.target.checked
                      ? [...hidden, project]
                      : hidden.filter((s) => s !== project);
                    setHidden(next);
                    localStorage.setItem("afeed:hidden", JSON.stringify(next));
                  }}
                />
                {project}
              </label>
            ))}
            <h3>{t("hidden")}</h3>
            {!dismissed.length && <small>{t("noHidden")}</small>}
            <ul className="hidden-posts">
              {dismissed.map((p) => (
                <li key={p.seq}>
                  <span>
                    <small>
                      № {p.seq} · {short(p.project)}
                    </small>
                    {p.title}
                  </span>
                  <button
                    disabled={!feed?.csrf}
                    onClick={() => void restore([p.seq], p.dismissed_at!)}
                  >
                    {t("restore")}
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        )}
        {swipe ? feed && <Swipe posts={posts} decks={decks} csrf={feed.csrf} nameOf={nameOf} /> : <>
        {view.page === "project" && feed && <header className="profile">
          <Avatar subject={{ project: view.project }} />
          <div><h2>{short(view.project)}</h2><p>{t("posts", { count: posts.length })} · {t("sessions", { count: sessions.length })}</p></div>
          {dismissAll}
        </header>}
        {session && <header className={"profile session-profile " + session.state}>
          <span className="ring"><Avatar subject={session} /></span>
          <div>
            <h2>{nameOf(session)}</h2>
            <a className="profile-project" href={projectPath(session.project)} title={session.project}>
              {short(session.project)}{session.branch && `@${session.branch}`}
            </a>
            <p>{t("session", { provider: session.provider === "claude" ? "Claude" : "Codex" })} · {t(session.state)}{session.headless ? " · " + t("readOnly") : ""}
              {session.tool && " · " + t("recentTool", { tool: session.tool })}</p>
            <p>{session.started_at === null ? t("startUnknown") : <time dateTime={new Date(session.started_at).toISOString()}>
              {t("started", { date: locale.date.format(session.started_at) })}
            </time>} · {t("posts", { count: posts.length })}</p>
            {!!posts.length && <a className="latest-post" href={"#post-" + posts.at(-1)!.seq}>{t("latest")}</a>}
          </div>
          {dismissAll}
        </header>}
        {(view.page === "feed" || (view.page === "project" && sessions.some(s => s.state !== "ended"))) &&
        <section aria-label={t("stories")} className="stories">
          {sessions.filter(s => view.page === "feed" || s.state !== "ended").map((s) => (
            <a
              href={sessionPath(s)}
              onClick={() => localStorage.setItem("afeed:story:" + sessionKey(s), String(s.at))}
              className={
                "story " +
                s.state +
                (s.at > seenAt(s) &&
                ["working", "question", "done", "idle"].includes(s.state)
                  ? " unseen"
                  : "")
              }
              key={sessionKey(s)}
              title={`${nameOf(s)} · ${s.project} · ${s.session}`}
            >
              <span className="ring">
                <Avatar subject={s} />
              </span>
              <strong>{nameOf(s)}</strong>
              <small>
                {short(s.project)} · {t(s.state)}
                {s.tool && " · " + s.tool}
              </small>
            </a>
          ))}
          {!sessions.length && <p>{t("emptyStories")}</p>}
        </section>}
        {view.page === "project" && feed && <section className="project-grid" aria-label={t("projectPosts")}>
          {posts.map(p => {
            const look = identity(p.project, sessionKey(p)), slide = p.slides[0];
            return <div className="tile-wrap" key={p.seq}>
              <a href={"/post/" + p.seq} className={"card tile " + slide.kind} style={paperStyle(look)} aria-label={`№ ${p.seq} · ${p.title}`}>
                <Paper pattern={look.pattern} />
                <CardArt kind={slide.kind} seed={look.avatarSeed} media={coverMedia(p, !!feed.csrf)} />
                <span className="card-state">{t(slide.kind)}</span>
                {p.slides.length > 1 && <svg className="stack" role="img" aria-label={t("multiSlide")} viewBox="0 0 24 24"><rect x="7" y="3" width="14" height="14" rx="2"/><rect x="3" y="7" width="14" height="14" rx="2"/></svg>}
                <strong>{slide.title}</strong><span className="folio">№ {p.seq}</span>
              </a>
              {canDismiss(p) && <button className="tile-dismiss" disabled={!feed.csrf} title={t("dismiss")}
                aria-label={`${t("dismiss")} · ${p.title}`} onClick={() => void hideFromProfile([p.seq])}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4 10-10" /></svg>
              </button>}
            </div>;
          })}
        </section>}
        {view.page === "feed" &&
        <div className="feed-label">
          <h2>{t("sessionFeed")}</h2>
          <span>{t("posts", { count: posts.length })}</span>
        </div>}
        {view.page !== "project" && posts.map((p) => (
          <PostView
            key={p.seq}
            p={p}
            name={nameOf(p)}
            sessionState={sessionsByKey.get(sessionKey(p))?.state}
            csrf={feed?.csrf ?? ""}
            onDismiss={seq => hide([seq])}
          />
        ))}
        {!posts.length && (
          <section className="empty">
            <h2>{connection === "notFound" ? t(connection) : feed ? (view.page === "post" ? t("hiddenPost") : t("emptyFeed")) : t("loading")}</h2>
            <p>
              {view.page !== "feed" ? <a href="/">{t("backFeed")}</a> : feed ? t("feedHint") : t(connection)}
            </p>
          </section>
        )}
        {pending > 0 && (
          <button
            className="new"
            onClick={() => {
              scrollTo(0, document.documentElement.scrollHeight);
              setFirstPending(null);
            }}
          >
            {t("newPosts", { count: pending })}
          </button>
        )}
        </>}
        {toast && (
          <div role="status" className="toast">
            {toast.seqs.length === 1 ? t("postHidden") : t("postsHidden", { count: toast.seqs.length })} ·{" "}
            <button onClick={() => void restore(toast.seqs, toast.dismissed_at)}>
              {t("undo")}
            </button>
          </div>
        )}
        {visibilityError && <p role="alert">{t(visibilityError)}</p>}
      </main>
    </Locale.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
