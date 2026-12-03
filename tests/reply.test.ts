import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Envelope } from "../src/event";
import { openStore } from "../src/store";
import { sandbox } from "./lab";

for (const ordering of [
  "ack first",
  "hook first",
  "terminal first",
  "lost ack",
  "expired",
  "late submit cancels retry",
  "late ack",
] as const)
  test(ordering, () => {
    let now = 1000;
    const s = openStore(":memory:", () => now, 50);
    const event = (name: Envelope["event"], text: string, session = "one") =>
      s.ingest({
        id: crypto.randomUUID(),
        at: ++now,
        session,
        provider: "claude",
        event: name,
        project: "/p",
        branch: "main",
        headless: false,
        tool: "",
        text,
      });
    try {
      event("Stop", '```feed\n{"kind":"question","title":"Choose a route","summary":"","questions":[{"id":"Q1","text":"Which trail?","options":["Ridge"]}]}\n```');
      const a = s.actions.enqueue(1, " exact \n")!;
      if (ordering === "terminal first") {
        event("UserPromptSubmit", " exact \n");
        expect(s.actions.claim("claude", "one")).toBeUndefined();
        expect(s.posts(0)[0]).toMatchObject({
          interaction: { state: "terminal" },
          replies: [{ status: "terminal" }],
        });
        return;
      }
      const claim = s.actions.claim("claude", "one")!;
      expect(claim.id).toBe(a.id);
      expect(claim.text).toMatch(/^\[afeed\] Re: post #1 "Choose a route" \(\d\d:\d\d\)\n\n exact \n$/);
      expect(s.actions.claim("claude", "one")).toBeUndefined();
      event("UserPromptSubmit", claim.text, "two");
      expect(s.actions.replies(1)[0].status).toBe("pending");
      if (ordering === "hook first") event("UserPromptSubmit", claim.text);
      if (ordering !== "lost ack" && ordering !== "late ack")
        s.actions.ack("claude", "one", a.id, true);
      if (ordering === "ack first") {
        expect(s.actions.replies(1)[0].status).toBe("queued");
        event("UserPromptSubmit", claim.text);
      }
      if (
        [
          "lost ack",
          "expired",
          "late submit cancels retry",
          "late ack",
        ].includes(ordering)
      ) {
        now += 60;
        s.actions.tick();
        const unacked = ordering === "lost ack" || ordering === "late ack";
        expect(s.actions.replies(1)[0].status).toBe(
          unacked ? "unknown" : "submitted_unknown",
        );
        expect(s.actions.claim("claude", "one")).toBeUndefined();
        if (ordering === "late ack") {
          s.actions.ack("claude", "one", a.id, true);
          expect(s.actions.replies(1)[0].status).toBe("submitted_unknown");
          event("UserPromptSubmit", claim.text);
          expect(s.actions.replies(1)[0].status).toBe("confirmed");
          return;
        }
        expect(s.actions.enqueue(1, " exact \n", { retry: a.id })).toBeUndefined();
        const next = s.actions.enqueue(1, " exact \n", { retry: a.id, allowDuplicate: true, language: "es" })!;
        if (ordering === "late submit cancels retry") {
          event("UserPromptSubmit", claim.text, "two");
          expect(s.actions.replies(1)[1].status).toBe("pending");
          event("UserPromptSubmit", claim.text);
          expect(s.actions.replies(1).map((r) => r.status)).toEqual([
            "confirmed",
            "cancelled",
          ]);
          expect(s.actions.claim("claude", "one")).toBeUndefined();
          expect(
            s.actions.enqueue(1, " exact \n", { retry: next.id, allowDuplicate: true }),
          ).toBeUndefined();
          return;
        }
        expect(s.actions.claim("claude", "one")?.text).toBe(claim.text);
        s.actions.ack("claude", "one", next.id, true);
        event("UserPromptSubmit", claim.text);
        expect(s.actions.replies(1).map((r) => r.status)).toEqual([
          unacked ? "unknown" : "submitted_unknown",
          "submitted_unknown",
        ]);
        return;
      }
      expect(s.posts(0)[0]).toMatchObject({
        interaction: { state: "answered" },
        replies: [{ status: "confirmed" }],
      });
    } finally {
      s.close();
    }
  });

test("UI write requires local Host, exact Origin, cookie and independent header secret", async () => {
  const lab = await sandbox();
  try {
    await lab.start();
    lab.hook("claude", "Stop");
    const good = await lab.uiHeaders(),
      token = readFileSync(join(lab.dir, "token"), "utf8");
    for (const variant of [
      { Origin: "https://foreign.example" },
      { Origin: null },
      { Host: "rebind.example" },
      { Cookie: "" },
      { "X-Afeed-Csrf": token },
    ]) {
      const headers = new Headers(good);
      for (const [k, v] of Object.entries(variant))
        if (v === null) headers.delete(k);
        else headers.set(k, v);
      expect(
        (
          await fetch(lab.url + "/api/reply", {
            method: "POST",
            headers,
            body: JSON.stringify({ seq: 1, text: "test" }),
          })
        ).status,
      ).toBe(403);
    }
    expect((await lab.feed()).posts[0].replies).toEqual([]);
    expect(
      (
        await fetch(lab.url + "/api/reply", {
          method: "POST",
          headers: good,
          body: JSON.stringify({ seq: 1, text: "local" }),
        })
      ).status,
    ).toBe(204);
  } finally {
    await lab.dispose();
  }
});
test("short injected wait expires, late permission rejected, offline hook spools without a verdict", async () => {
  const lab = await sandbox({ waitMs: 120 });
  try {
    await lab.start();
    const input = { tool_name: "Bash", tool_input: { command: "printf test" } };
    expect(await lab.waitHook("codex", "PermissionRequest", input)).toBe("");
    expect((await lab.feed()).posts[0].interaction.state).toBe("expired");
    expect(
      await lab.waitHook("claude", "PermissionRequest", {
        tool_name: "AskUserQuestion",
      }),
    ).toBe("");
    expect((await lab.feed()).posts).toHaveLength(1);
    expect(
      (
        await fetch(lab.url + "/api/decision", {
          method: "POST",
          headers: await lab.uiHeaders(),
          body: '{"seq":1,"behavior":"allow"}',
        })
      ).status,
    ).toBe(409);
    await lab.stop();
    const start = performance.now();
    expect(await lab.waitHook("codex", "PermissionRequest", input)).toBe("");
    expect(performance.now() - start).toBeLessThan(1000);
    await lab.start();
    expect((await lab.feed()).posts[1].interaction.state).toBe("expired");
  } finally {
    await lab.dispose();
  }
});
