import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CardArt, coverMedia } from "../web/CardArt";
import { identity } from "../src/identity";
import type { Candidate, Preview } from "../src/deck";

const candidate = (preview: Preview, title: string): Candidate => ({ id: title, title, description: "", preview });
test("the first available deck image wins, then the attachment, then session art", () => {
  const candidates = [candidate({ error: "outside" }, "First"), candidate({ pending: true }, "Second"), candidate({ file: "third.html" }, "Third")];
  const post = { title: "Report", deck: { candidates, decisions: [], revision: 0, canUndo: false }, attachment: { file: "report.svg" } };
  expect(coverMedia(post, true)).toEqual({ file: "third.html", title: "Third" });
  expect(coverMedia(post, false)).toBeUndefined();
  candidates.pop();
  expect(coverMedia(post, true)).toEqual({ file: "report.svg", title: "Report" });
  expect(coverMedia({ ...post, attachment: { pending: true } }, true)).toBeUndefined();
});

test("subjects have distinct printed silhouettes and stable session variations", () => {
  const kinds = ["done", "progress", "question", "error"] as const;
  const print = (key: string) => kinds.map(kind => renderToStaticMarkup(createElement(CardArt, { kind, seed: identity("Orchard", key).avatarSeed })));
  const original = print("claude:canopy");
  expect(new Set(original).size).toBe(4);
  expect(print("claude:canopy")).toEqual(original);
  print("codex:harvest").forEach((art, i) => expect(art).not.toBe(original[i]));
});
