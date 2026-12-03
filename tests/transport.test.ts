import { test, expect } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandbox } from "./lab";

test("offline CLI exits 0, replay survives lost acknowledgement; resume has no gaps or duplicates", async () => {
  const lab = await sandbox();
  try {
    await lab.start();
    lab.hook("claude", "Stop");
    await lab.stop();
    const at = performance.now();
    const r = lab.hook("codex", "Stop");
    expect(r.status).toBe(0);
    expect(r.stdout + r.stderr).toBe("");
    expect(performance.now() - at).toBeLessThan(1500);
    const spool = join(lab.dir, "spool");
    const [file] = readdirSync(spool);
    const offline = readFileSync(join(spool, file));
    await lab.start();
    expect((await lab.feed()).posts.map((p) => p.seq)).toEqual([1, 2]);
    expect(readdirSync(spool)).toEqual([]);
    await lab.stop();
    writeFileSync(join(spool, file), offline);
    await lab.start();
    lab.hook("claude", "Stop");
    const c = new AbortController();
    const response = await fetch(lab.url + "/api/stream?after=0", {
      headers: { "Last-Event-ID": "1" },
      signal: c.signal,
    });
    const reader = response.body!.getReader();
    try {
      let text = "";
      while (!text.includes("event: sessions"))
        text += new TextDecoder().decode((await reader.read()).value);
      expect([...text.matchAll(/^id: (\d+)$/gm)].map((m) => m[1])).toEqual([
        "2",
        "3",
      ]);
      lab.hook("codex", "Stop");
      let live = "";
      while (!live.includes("event: post"))
        live += new TextDecoder().decode((await reader.read()).value);
      expect(live).toContain("id: 4\nevent: post");
    } finally {
      c.abort();
    }
  } finally {
    await lab.dispose();
  }
});
test("forged Host, foreign Origin and unauthenticated ingestion rejected", async () => {
  const lab = await sandbox();
  try {
    await lab.start();
    expect(
      (
        await fetch(lab.url + "/api/feed", {
          headers: { Host: "foreign.example" },
        })
      ).status,
    ).toBe(403);
    for (const headers of [
      {},
      { Origin: "https://foreign.example" },
      {
        Origin: lab.url,
        Authorization: "Bearer " + readFileSync(join(lab.dir, "token"), "utf8"),
      },
    ])
      expect(
        (
          await fetch(lab.url + "/api/events", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...headers,
            } as HeadersInit,
            body: "{}",
          })
        ).status,
      ).toBe(403);
  } finally {
    await lab.dispose();
  }
});
