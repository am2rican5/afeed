import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deckMessage, type Deck } from "../src/deck";
import { card } from "../src/event";
import { dictionaries, translator, type Message } from "../src/i18n";
import { resolveLanguage } from "../src/language";
import { sandbox } from "./lab";

const deck: Deck = {
  revision: 0, canUndo: false,
  candidates: ["A", "B"].map(id => ({ id, title: "Logo", description: "", preview: { pending: true } })),
  decisions: [{ vote: "accept", note: "" }, { vote: "reject", note: "Blue" }],
};
for (const [language, title, result] of [
  ["en", "Turn record", 'Adopted: A Logo / Rejected: B Logo / Revise: B Logo → "Blue"'],
  ["ko", "턴 기록", '채택: A Logo / 반려: B Logo / 수정: B Logo → "Blue"'],
  ["ja", "ターンの記録", '採用: A Logo / 却下: B Logo / 要修正: B Logo → "Blue"'],
  ["zh", "对话记录", '采纳：A Logo / 拒绝：B Logo / 修改：B Logo → "Blue"'],
  ["es", "Registro del turno", 'Aceptadas: A Logo / Rechazadas: B Logo / Revisar: B Logo → "Blue"'],
] as const) {
  test(`${language}: complete catalog with the same interpolation parameters as English`, () => {
    const entries = dictionaries[language];
    expect(Object.keys(entries).sort()).toEqual(Object.keys(dictionaries.en).sort());
    for (const key of Object.keys(dictionaries.en) as Message[]) {
      const en = dictionaries.en[key];
      const params = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
      const value = entries[key];
      for (const form of typeof value === "string" ? [value] : Object.values(value)) {
        expect(form.trim()).not.toBe("");
        expect(params(form)).toEqual(params(typeof en === "string" ? en : en.other));
      }
    }
  });
  test(`${language}: fallback title and deck summary preserve authored text`, () => {
    expect(card("Hello", false, language)).toMatchObject({ title, summary: "Hello" });
    expect(deckMessage(deck, language)).toBe(result);
  });
}

test("browser auto chooses the first supported locale; explicit choices ignore browser order", () => {
  expect(resolveLanguage("auto", ["fr", "not a tag", "zh-Hans-CN", "en"])).toBe("zh");
  expect(resolveLanguage("auto", ["de", "fr"])).toBe("en");
  expect(resolveLanguage("es", ["ja-JP"])).toBe("es");
  expect(translator("es")("posts", { count: 1 })).toBe("1 publicación");
  expect(translator("es")("posts", { count: 2 })).toBe("2 publicaciones");
});

test("legacy explicit preferences normalize on startup; mutations survive restart without replacing other settings", async () => {
  const lab = await sandbox({ language: "ko-KR" });
  const config = () => JSON.parse(readFileSync(join(lab.dir, "config.json"), "utf8"));
  try {
    await lab.start();
    expect((await lab.feed()).language).toBe("ko");
    expect(config()).toEqual({ language: "ko", theme: "system", port: Number(new URL(lab.url).port) });
    const headers = await lab.uiHeaders();
    for (const [language, status] of [["fr", 400], ["es", 200]] as const) {
      expect((await fetch(lab.url + "/api/language", { method: "POST", headers, body: JSON.stringify({ language }) })).status).toBe(status);
    }
    await lab.stop();
    await lab.start();
    expect((await lab.feed()).language).toBe("es");
    lab.hook("claude", "Stop");
    const reply = await fetch(lab.url + "/api/reply", {
      method: "POST", headers: await lab.uiHeaders(), body: JSON.stringify({ seq: 1, action: "continue" }),
    });
    expect(reply.ok).toBe(true);
    const attempt = (await lab.feed()).posts[0].replies[0];
    expect(attempt.text).toBe("De acuerdo, continúa");
    expect(attempt.message).toMatch(/^\[afeed\] Respuesta a la publicación #1 "Arithmetic" \(\d\d:\d\d\)\n> 2\+3 = 5\n\nDe acuerdo, continúa$/);
  } finally { await lab.dispose(); }
});
