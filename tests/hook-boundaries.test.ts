import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { networkInterfaces } from "node:os";
import { createServer } from "node:http";
import { once } from "node:events";
import { settings } from "../src/settings";
import { openStore } from "../src/store";
import { sandbox } from "./lab";

for (const host of ["feed.invalid", "192.0.2.7", "0.0.0.0", "::", "::1"])
  test(`hook destination for bind ${host} is a numeric loopback`, async () => {
    const lab = await sandbox({ host });
    try {
      const cfg = settings(lab.dir);
      expect(cfg.hookUrl).toBe(
        `http://${host.startsWith(":") ? "[::1]" : "127.0.0.1"}:${cfg.port}`,
      );
    } finally {
      await lab.dispose();
    }
  });

test("local-only writes reject non-loopback peers on a wildcard bind and enforce route-specific authentication", async () => {
  const lab = await sandbox({ host: "0.0.0.0" });
  try {
    await lab.start();
    const csrf = await lab.uiHeaders();
    const json = { "Content-Type": "application/json" };
    const bearer = {
      ...json,
      Authorization:
        "Bearer " + readFileSync(join(lab.dir, "token"), "utf8").trim(),
    };
    const ip = Object.values(networkInterfaces())
      .flat()
      .find((i) => i && !i.internal && i.family === "IPv4")?.address;
    if (!ip)
      throw Error(
        "non-loopback IPv4 interface required to exercise socket peer check",
      );
    const remote = `http://${ip}:${new URL(lab.url).port}`;
    expect((await fetch(remote + "/api/feed")).status).toBe(200);
    for (const route of ["events", "wait", "claim", "ack"]) {
      for (const [url, headers] of [
        [remote, bearer],
        [lab.url, json],
        [
          lab.url,
          { ...bearer, Authorization: "Bearer " + csrf["X-Afeed-Csrf"] },
        ],
      ] as const) {
        expect(
          (
            await fetch(`${url}/api/${route}`, {
              method: "POST",
              headers,
              body: "{}",
            })
          ).status,
        ).toBe(403);
      }
    }
    for (const [route, input] of [
      ["decision", { seq: 1, behavior: "allow" }],
      ["decision", { seq: 1, behavior: "deny" }],
      ["decision", { seq: 1, answers: { Color: "Teal" } }],
      ["reply", { seq: 1, action: "answer", answers: ["River walk"] }],
      ["cursor", { seq: 7 }],
      ["language", { language: "ko" }],
    ] as const) {
      for (const missing of ["Origin", "Cookie", "X-Afeed-Csrf"]) {
        const headers = new Headers(csrf);
        headers.delete(missing);
        expect(
          (
            await fetch(`${lab.url}/api/${route}`, {
              method: "POST",
              headers,
              body: JSON.stringify(input),
            })
          ).status,
        ).toBe(403);
      }
    }
    for (const [url, headers] of [
      [lab.url, { ...csrf, Host: "untrusted.invalid" }],
      [lab.url, { ...csrf, Origin: "https://untrusted.invalid" }],
      [remote, { ...csrf, Host: new URL(lab.url).host, "X-Forwarded-For": "127.0.0.1" }],
    ] as const) {
      const response = await fetch(url + "/api/language", {
        method: "POST", headers, body: JSON.stringify({ language: "es" }),
      });
      expect(response.status).toBe(403);
    }
    expect(await lab.feed()).toMatchObject({ cursor: 0, posts: [], language: "auto" });
  } finally {
    await lab.dispose();
  }
});

// Exercise the compiled hook with a controlled transport, never a live agent.
// The compiled hook runs in a separate process, so a fake JS clock cannot drive its socket deadline.
for (const mode of ["partial JSON body", "no response"])
  test(`hook deadline covers ${mode}`, async () => {
    const waitMs = 400,
      lab = await sandbox({ waitMs, host: "feed.invalid" });
    let reached = 0,
      deadline = 0;
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const envelope = JSON.parse(Buffer.concat(chunks).toString());
      deadline = envelope.deadline;
      reached = Date.now();
      if (mode === "partial JSON body") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.write('{"answers":');
        const timer = setTimeout(
          () => res.end('{"Which color?":"Teal"}}'),
          waitMs + 350,
        );
        res.on("close", () => clearTimeout(timer));
      }
    });
    try {
      writeFileSync(join(lab.dir, "token"), "a".repeat(64), { mode: 0o600 });
      server.listen(Number(new URL(lab.url).port), "127.0.0.1");
      await once(server, "listening");
      const output = await lab.waitHook(
        "claude",
        "PreToolUse",
        JSON.parse(readFileSync("fixtures/claude/PreToolUse.json", "utf8")),
      );
      expect(reached).toBeGreaterThan(0);
      expect(reached).toBeLessThan(deadline);
      expect(output).toBe("");
      expect(Date.now()).toBeLessThan(deadline + 200);
    } finally {
      server.closeAllConnections();
      server.close();
      await lab.dispose();
    }
  });

test("gate storage rejects decisions at the deadline regardless of timer dispatch", () => {
  let now = 100;
  const store = openStore(":memory:", () => now);
  try {
    for (let i = 0; i < 2; i++)
      store.ingest(
        {
          provider: "claude",
          event: "PermissionRequest",
          id: crypto.randomUUID(),
          at: now,
          session: "deadline",
          tool: "Test",
          project: "example",
          branch: "main",
          headless: false,
          text: "{}",
        },
        200,
      );
    now = 199;
    expect(store.actions.finishGate(1, "허용")).toBe(true);
    now = 200;
    expect(store.actions.finishGate(2, "허용")).toBe(false);
    expect(store.posts(1)[0]).toMatchObject({
      interaction: { state: "expired" },
      replies: [],
    });
    expect(store.actions.finishGate(2, "거부")).toBe(false);
  } finally {
    store.close();
  }
});
