import { expect, test } from "bun:test";
import type { Feed } from "../src/event";
import { sandbox } from "./lab";

test("session reads use provider and ID, preserve sequence, and exclude hidden posts", async () => {
  const lab = await sandbox();
  try {
    await lab.start();
    const id = "design/a #%";
    const url = `${lab.url}/api/s/claude/${encodeURIComponent(id)}`;
    expect((await fetch(url)).status).toBe(404);
    lab.hook("claude", "SessionStart", { session_id: id, session_title: " Seed  catalog " });
    const empty: Feed = await (await fetch(url)).json();
    expect(empty.posts).toEqual([]);
    expect(empty.sessions[0].started_at).toBe(empty.sessions[0].at);
    expect(empty.sessions[0].sessionTitle).toBe("Seed catalog");
    lab.hook("claude", "Stop", { session_id: id });
    lab.hook("codex", "Stop", { session_id: id });
    lab.hook("claude", "Stop", { session_id: "other" });
    lab.hook("claude", "UserPromptSubmit", { session_id: id, session_title: "Harvest notebook" });
    lab.hook("claude", "Stop", { session_id: id });
    lab.hook("claude", "Stop", { session_id: id });
    expect((await fetch(lab.url + "/api/dismiss", {
      method: "POST", headers: await lab.uiHeaders(), body: '{"seq":4}',
    })).ok).toBe(true);
    await lab.stop();
    await lab.start();
    const profile: Feed = await (await fetch(url)).json();
    expect(profile.sessions.map(s => [s.provider, s.session, s.started_at])).toEqual([["claude", id, empty.sessions[0].at]]);
    expect(profile.sessions[0].sessionTitle).toBe("Harvest notebook");
    expect(profile.posts.map(p => p.seq)).toEqual([1, 5]);
    for (const path of ["/api/s/unknown/id", "/api/s/claude/%ZZ"])
      expect((await fetch(lab.url + path)).status).toBe(404);
  } finally {
    await lab.dispose();
  }
});
