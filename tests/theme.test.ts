import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { settings } from "../src/settings";
import { sandbox } from "./lab";

test("theme writes require local UI credentials and preserve other config across restart", async () => {
  const lab = await sandbox({ language: "ja", confirmMs: 750 });
  const path = join(lab.dir, "config.json");
  const config = () => JSON.parse(readFileSync(path, "utf8"));
  try {
    await lab.start();
    const good = await lab.uiHeaders();
    const write = (theme: unknown, headers: HeadersInit = good) => fetch(lab.url + "/api/theme", {
      method: "POST", headers, body: JSON.stringify({ theme }),
    });
    for (const [name, value] of [
      ["Host", "foreign.example"], ["Origin", "https://foreign.example"],
      ["Origin", ""], ["Cookie", ""], ["X-Afeed-Csrf", ""],
    ]) {
      expect((await write("dark", { ...good, [name]: value })).status).toBe(403);
    }
    for (const invalid of ["auto", null, {}, undefined])
      expect((await write(invalid)).status).toBe(400);
    const before = config();
    expect(before.theme).toBe("system");
    expect((await write("dark")).ok).toBe(true);
    expect(config()).toEqual({ ...before, theme: "dark" });
    await lab.stop();
    await lab.start();
    expect(await (await fetch(lab.url + "/post/1")).text()).toContain('data-theme="dark"');
    await lab.stop();
    writeFileSync(path, JSON.stringify({ ...before, theme: "invalid" }));
    expect(() => settings(lab.dir)).toThrow("invalid theme");
  } finally { await lab.dispose(); }
});
