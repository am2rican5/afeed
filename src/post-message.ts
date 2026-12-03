import type { Post } from "./event";
import { translator } from "./i18n";
import type { Language } from "./language";

export const replyLimit = 32000;
type Source = Pick<Post, "seq" | "title" | "summary" | "at">;

// Authored metadata stays on its own lines, never in the user's message body.
const oneLine = (text: string) => text.replace(/[\s\p{Cc}]+/gu, " ").trim();

export function postMessage(post: Source, body: string, language: Language): string | undefined {
  const date = new Date(post.at);
  const time = [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, "0")).join(":");
  const header = "[afeed] " + translator(language)("postHeading", {
    seq: post.seq, title: JSON.stringify(oneLine(post.title)), time,
  });
  const remaining = replyLimit - header.length - 2 - body.length;
  if (remaining < 0) return;
  const budget = Math.min(200, remaining - 3); // newline and quote marker
  let quote = budget > 0 ? oneLine(post.summary) : "";
  if (quote.length > budget && budget > 0) {
    // The transport limit counts UTF-16 code units; do not split a surrogate pair.
    quote = quote.slice(0, budget - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + "…";
  }
  return header + (quote ? "\n> " + quote : "") + "\n\n" + body;
}
