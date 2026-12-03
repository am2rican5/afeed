import { useRef, useState } from "react";
import type { Post } from "../src/event";
import { identity, sessionKey } from "../src/identity";
import { Paper, paperStyle } from "./Paper";
import { CardArt, coverMedia } from "./CardArt";

import { useLocale } from "./locale";

export function Carousel({ post, local }: { post: Post; local: boolean }) {
  const { t } = useLocale();
  const [index, select] = useState(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const count = post.slides.length,
    multi = count > 1,
    slide = post.slides[index];
  const look = identity(post.project, sessionKey(post));
  const final = index === count - 1;
  const media = final ? coverMedia(post, local) : undefined;
  const question = slide.kind === "question" && final ? post.questions[0] : undefined;
  const stats = final && slide.kind === "done" ? post.stats : undefined;
  const seconds = Math.round((stats?.elapsedMs ?? 0) / 1000);
  function move(delta: number) {
    select((i) => Math.max(0, Math.min(count - 1, i + delta)));
  }
  return (
    <section
      aria-label={multi ? t("carousel") : undefined}
      tabIndex={multi ? 0 : undefined}
      className="carousel"
      onKeyDown={(e) => {
        if (!multi || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
        e.preventDefault();
        move(e.key === "ArrowLeft" ? -1 : 1);
      }}
      onTouchStart={(e) => {
        const t = e.touches[0];
        start.current =
          e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchCancel={() => {
        start.current = null;
      }}
      onTouchEnd={(e) => {
        if (!multi || !start.current) return;
        const t = e.changedTouches[0],
          dx = t.clientX - start.current.x,
          dy = t.clientY - start.current.y;
        start.current = null;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy))
          move(dx < 0 ? 1 : -1);
      }}
    >
      <div className={"card " + slide.kind} style={paperStyle(look)}>
        <Paper pattern={look.pattern} />
        <span className="card-state">{media && slide.kind === "done" && <svg className="completion-check" aria-hidden="true" viewBox="0 0 16 16"><path d="m2 8 4 4 8-9" /></svg>}{t(slide.kind)}</span>
        <CardArt kind={slide.kind} seed={look.avatarSeed} media={media} />
        <div className="slide-text">
          <h2>{question?.text || slide.title}</h2>
          {question && question.options.length > 0 && <ul className="choice-print">
            {question.options.map((option, i) => <li key={i}>{option}</li>)}
          </ul>}
          {slide.kind === "error" ? <p className="error-line">{slide.summary.trim().split(/\r?\n/, 1)[0]}</p>
            : multi && !question && <p>{slide.summary}</p>}
          {stats && <dl className="diff-stat">
            <div><dt>{t("filesChanged")}</dt><dd>{stats.files}</dd></div>
            <div><dt>{t("linesAdded")}</dt><dd>+{stats.added}</dd></div>
            <div><dt>{t("linesDeleted")}</dt><dd>−{stats.deleted}</dd></div>
            {stats.elapsedMs !== undefined && <div><dt>{t("turnTime")}</dt><dd>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</dd></div>}
          </dl>}
        </div>
        <span className="folio">№ {String(post.seq).padStart(3, "0")}</span>
      </div>
      {multi && (
        <>
          <span className="count" aria-live="polite">
            {index + 1}/{count}
          </span>
          {([-1, 1] as const).map((d) => (
            <button
              key={d}
              className={"slide-arrow " + (d < 0 ? "prev" : "next")}
              aria-label={d < 0 ? t("prevSlide") : t("nextSlide")}
              disabled={index + d < 0 || index + d >= count}
              onClick={() => move(d)}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <path d={d < 0 ? "m14 6-6 6 6 6" : "m10 6 6 6-6 6"} />
              </svg>
            </button>
          ))}
          <div className="dots" aria-hidden="true">
            {post.slides.map((_, i) => (
              <i key={i} className={index === i ? "current" : ""} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
