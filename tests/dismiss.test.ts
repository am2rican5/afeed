import { test, expect } from "bun:test";
import { openStore } from "../src/store";
import type { Envelope, Post } from "../src/event";
import { sandbox } from "./lab";

test("hide and restore the same post, never a pending question, permission or outbound reply", () => {
  let now = 1000;
  const s = openStore(":memory:", () => ++now, 30);
  const event = (event: Envelope["event"], session: string, text = "") =>
    s.ingest(
      {
        id: crypto.randomUUID(),
        event,
        provider: "claude",
        at: now,
        session,
        project: "p",
        branch: "main",
        tool: "Bash",
        headless: false,
        text,
      },
      now + 600000,
    );
  try {
    event("Stop", "a", "done");
    const before = s.sessions();
    const hidden = s.visibility(1, null)!;
    expect(hidden.dismissed_at).toBeGreaterThan(0);
    expect(s.actions.enqueue(1, "should not send")).toBeUndefined();
    expect(s.sessions()).toEqual(before);
    expect(s.actions.replies(1)).toEqual([]);
    expect(s.visibility(1, hidden.dismissed_at)?.dismissed_at).toBeNull();
    const second = s.visibility(1, null)!;
    expect(s.visibility(1, hidden.dismissed_at)).toBeUndefined();
    expect(s.visibility(1, second.dismissed_at)?.dismissed_at).toBeNull();
    s.actions.enqueue(1, "test");
    expect(s.visibility(1, null)).toBeUndefined();
    event("PreToolUse", "b");
    event("PermissionRequest", "c");
    event(
      "Stop",
      "d",
      '```feed\n{"kind":"question","title":"Color","summary":"Pick","questions":[]}\n```',
    );
    for (const seq of [2, 3, 4])
      expect(s.visibility(seq, null)).toBeUndefined();
    event("Stop", "e");
    event("Stop", "f");
    const batch = s.visibilityBatch([1, 2, 3, 4, 5, 6], null);
    expect(batch.seqs).toEqual([5, 6]);
    expect(s.posts(0).map(p => p.dismissed_at)).toEqual([null, null, null, null, batch.dismissed_at, batch.dismissed_at]);
    // Another tab restores, then hides one member before the original undo.
    s.visibility(5, batch.dismissed_at);
    const later = s.visibility(5, null)!;
    expect(s.visibilityBatch(batch.seqs, batch.dismissed_at).seqs).toEqual([6]);
    expect(s.posts(4).map(p => p.dismissed_at)).toEqual([later.dismissed_at, null]);
    s.actions.finishGate(2, "answer");
    s.actions.finishGate(3);
    event("UserPromptSubmit", "d", "terminal answer");
    for (const seq of [2, 3, 4]) expect(s.visibility(seq, null)?.seq).toBe(seq);
  } finally {
    s.close();
  }
});
test("restart and Last-Event-ID replay keep a dismissed post out of the visible feed", async () => {
  const lab = await sandbox();
  try {
    await lab.start();
    lab.hook("claude", "Stop");
    const headers = await lab.uiHeaders();
    for (const path of ["dismiss", "restore"]) {
      for (const variant of [
        { Origin: "" },
        { Origin: "https://elsewhere.example" },
        { Host: "untrusted.example" },
        { "X-Afeed-Csrf": "" },
        { Cookie: "" },
      ]) {
        const h = new Headers(headers);
        for (const [k, v] of Object.entries(variant))
          if (v) h.set(k, v);
          else h.delete(k);
        expect(
          (
            await fetch(`${lab.url}/api/${path}`, {
              method: "POST",
              headers: h,
              body: JSON.stringify({ seqs: [1], dismissed_at: 1 }),
            })
          ).status,
        ).toBe(403);
      }
    }
    expect(
      (
        await fetch(lab.url + "/api/dismiss", {
          method: "POST",
          headers,
          body: '{"seq":1}',
        })
      ).status,
    ).toBe(200);
    await lab.stop();
    await lab.start();
    const p = (await lab.feed()).posts[0];
    expect(p.dismissed_at).toBeGreaterThan(0);
    const ac = new AbortController();
    try {
      const res = await fetch(lab.url + "/api/stream", {
        headers: { "Last-Event-ID": "1" },
        signal: ac.signal,
      });
      const r = res.body!.getReader();
      let data = "";
      while (!data.includes("event: sessions"))
        data += new TextDecoder().decode((await r.read()).value);
      expect(data).not.toContain("event: post\n");
      const update: Post = JSON.parse(
        /event: update\ndata: (.+)/.exec(data)![1],
      );
      expect(update.dismissed_at).toBe(p.dismissed_at);
    } finally {
      ac.abort();
    }
  } finally {
    await lab.dispose();
  }
});
