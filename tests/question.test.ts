import { expect, test } from "bun:test";
import { questionMessage } from "../src/question";
import { sandbox } from "./lab";

const questions = [
  { id: "Q1", text: "Which trail?", options: ["River walk", "Ridge"] },
  { id: "time", text: "When?", options: [] },
];
for (const [language, heading] of [
  ["en", "My answers:"], ["ko", "내 답변:"], ["ja", "私の回答："], ["zh", "我的回答："], ["es", "Mis respuestas:"],
] as const) {
  test(`${language}: both a choice and a written answer keep their question IDs`, () => {
    expect(questionMessage(questions, ["River walk", "  After lunch  "], language))
      .toBe(`${heading}\nQ1 "Which trail?" → River walk\ntime "When?" → After lunch`);
  });
}

test("partial and blank answer sets do not create a prompt", () => {
  for (const answers of [["Ridge"], ["Ridge", "  "], ["Ridge", 0], null])
    expect(questionMessage(questions, answers, "en")).toBeUndefined();
});

test("compiled binary serves both tab icons and both PNG sizes", async () => {
  const lab = await sandbox();
  try {
    await lab.start();
    for (const name of ["icon", "icon-waiting"]) {
      const response = await fetch(`${lab.url}/${name}.svg`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/svg+xml");
      expect(await response.text()).toContain("<svg");
    }
    for (const [name, size] of [["icon-32", 32], ["apple-touch-icon", 180]] as const) {
      const response = await fetch(`${lab.url}/${name}.png`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/png");
      const png = Buffer.from(await response.arrayBuffer());
      expect(png.subarray(1, 4).toString()).toBe("PNG");
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
    }
  } finally { await lab.dispose(); }
});
