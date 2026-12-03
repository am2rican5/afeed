import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openStore } from "../src/store";
import { type Envelope, type Feed } from "../src/event";
import { sandbox } from "./lab";

function event(
  at: number,
  text: string,
  name: Envelope["event"] = "SubagentStop",
): Envelope {
  return {
    at,
    text,
    event: name,
    id: crypto.randomUUID(),
    provider: "claude",
    session: "s",
    project: "/work/orchard",
    branch: "main",
    headless: false,
    tool: "",
  };
}

test("half-open windows: flush before a simultaneous milestone or Stop; published slides never grow", () => {
  let now = 100;
  const s = openStore(":memory:", () => now);
  const put = (text: string, name?: Envelope["event"]) =>
    s.ingest(event(now, text, name), 0, "ko");
  try {
    put("", "UserPromptSubmit");
    put("A");
    expect(s.sessions()[0].state).toBe("working");
    now += 599999;
    put("B");
    put("C");
    s.flush();
    expect(s.posts(0).map((p) => p.slides.map((s) => s.title))).toEqual([
      ["A"],
    ]);
    now++;
    put("D");
    expect(s.posts(0).map((p) => p.slides.map((s) => s.title))).toEqual([
      ["A"],
      ["B", "C"],
    ]);
    now += 600000;
    put("원문", "Stop");
    expect(s.posts(0).map((p) => p.slides.map((s) => s.title))).toEqual([
      ["A"],
      ["B", "C"],
      ["D"],
      ["턴 기록"],
    ]);
    expect(s.posts(0)[0].summary).toBe("서브에이전트 완료");
    now += 600000;
    put("Fresh");
    expect(s.posts(4)[0].title).toBe("Fresh");
  } finally {
    s.close();
  }
});

test("overdue restart drains a spooled Stop before flushing the persisted window", async () => {
  const lab = await sandbox();
  try {
    const store = openStore(join(lab.dir, "afeed.sqlite"), () => 101);
    try {
      store.ingest(event(100, "Published"));
      store.ingest(event(101, "Pending"));
    } finally { store.close(); }
    const stop = event(102, "Finished", "Stop");
    const spool = join(lab.dir, "spool");
    mkdirSync(spool);
    writeFileSync(join(spool, `${stop.at}-${stop.id}.json`), JSON.stringify(stop));
    await lab.start();
    expect((await lab.feed()).posts.map(p => p.slides.map(s => s.kind))).toEqual([
      ["progress"], ["progress","done"]
    ]);
    expect((await lab.feed()).posts[1].slides[0].title).toBe("Pending");
  } finally { await lab.dispose(); }
});

test("restart replays offline events on hook time; provider windows do not collide; Stop consumes pending slides once", async () => {
  const lab = await sandbox();
  try {
    await lab.start();
    lab.hook("claude", "SubagentStop");
    lab.hook("claude", "TaskCompleted");
    lab.hook("codex", "SubagentStop");
    await lab.stop();
    lab.hook("claude", "SubagentStop", {
      last_assistant_message: "Teal ready\nNot on a slide",
    });
    lab.hook("claude", "Stop");
    await lab.start();
    const { posts } = await lab.feed();
    expect(
      posts.map((p) => [p.provider, p.slides.map((s) => s.title)]),
    ).toEqual([
      ["claude", ["Amber ready"]],
      ["codex", ["Amber ready"]],
      ["claude", ["Check palette", "Teal ready", "Arithmetic"]],
    ]);
    await lab.stop();
    await lab.start();
    expect((await lab.feed()).posts.map((p) => p.slides)).toEqual(
      posts.map((p) => p.slides),
    );
  } finally {
    await lab.dispose();
  }
});

test("server timer publishes buffered slides without another event; project API spans branches and excludes hidden posts", async () => {
  const lab = await sandbox();
  try {
    writeFileSync(
      join(lab.dir, "config.json"),
      JSON.stringify({
        port: Number(new URL(lab.url).port),
        milestoneMs: 125,
        language: "en",
      }),
    );
    await lab.start();
    const send = async (e: Envelope) => {
      const token = await Bun.file(join(lab.dir, "token")).text();
      expect(
        (
          await fetch(lab.url + "/api/events", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token.trim()}`,
            },
            body: JSON.stringify(e),
          })
        ).ok,
      ).toBe(true);
    };
    const at = Date.now();
    await send(event(at, "first"));
    await send(event(at + 1, "second"));
    await send(event(at + 2, "third"));
    const stream = await fetch(lab.url + "/api/stream?after=1", {
      signal: AbortSignal.timeout(4000),
    });
    const reader = stream.body!.getReader();
    try {
      let events = "";
      while (!events.includes("id: 2\nevent: post")) {
        const chunk = await reader.read();
        if (chunk.done)
          throw Error("stream closed before the deadline publication");
        events += new TextDecoder().decode(chunk.value);
      }
    } finally {
      await reader.cancel();
    }
    await send({
      ...event(Date.now(), "branch two", "Stop"),
      branch: "feature",
      session: "other",
    });
    await send({
      ...event(Date.now(), "unrelated", "Stop"),
      project: "/other",
      session: "unrelated",
    });
    const p = "/p/" + encodeURIComponent("/work/orchard");
    expect((await fetch(lab.url + p)).headers.get("content-type")).toContain(
      "text/html",
    );
    expect(
      (await fetch(lab.url + "/post/2")).headers.get("content-type"),
    ).toContain("text/html");
    const get = async (path: string): Promise<Feed> =>
      (await fetch(lab.url + "/api" + path)).json();
    expect((await get("/post/2")).posts[0].slides.map((s) => s.title)).toEqual([
      "second",
      "third",
    ]);
    expect((await get(p)).posts.map((p) => p.seq)).toEqual([1, 2, 3]);
    expect((await get(p)).sessions.map((s) => s.branch).sort()).toEqual([
      "feature",
      "main",
    ]);
    await fetch(lab.url + "/api/dismiss", {
      method: "POST",
      headers: await lab.uiHeaders(),
      body: '{"seq":2}',
    });
    expect((await get(p)).posts.map((p) => p.seq)).toEqual([1, 3]);
    for (const path of ["/post/0", "/api/post/99", "/p/%ZZ", "/api/p/absent"])
      expect((await fetch(lab.url + path)).status).toBe(404);
  } finally {
    await lab.dispose();
  }
});

test("phase-two migration preserves post sequence, visibility, content and cursor across repeated opens", async () => {
  const lab = await sandbox(),
    file = join(lab.dir, "legacy.sqlite");
  try {
    const db = new Database(file, { create: true });
    db.exec(`CREATE TABLE post(seq INTEGER PRIMARY KEY AUTOINCREMENT,event_id TEXT UNIQUE NOT NULL,provider TEXT,session TEXT,project TEXT,branch TEXT,at INTEGER,kind TEXT,title TEXT,summary TEXT,questions TEXT,text TEXT,dismissed_at INTEGER);
      INSERT INTO post VALUES(219,'old','claude','s','p','main',1,'done','기존 제목','기존 요약','[]','original',42);
      CREATE TABLE session(provider TEXT,session TEXT,project TEXT,branch TEXT,headless INTEGER,state TEXT,tool TEXT,at INTEGER,state_at INTEGER,tool_at INTEGER,PRIMARY KEY(provider,session));
      INSERT INTO session VALUES('claude','s','p','main',0,'done','',1,1,0);
      CREATE TABLE read_cursor(id INTEGER PRIMARY KEY,seq INTEGER); INSERT INTO read_cursor VALUES(1,219);`);
    db.close();
    for (let i = 0; i < 2; i++) {
      const s = openStore(file);
      try {
        expect(s.cursor()).toBe(219);
        expect(s.posts(0)[0]).toMatchObject({
          seq: 219,
          text: "original",
          dismissed_at: 42,
          slides: [{ kind: "done", title: "기존 제목", summary: "기존 요약" }],
        });
      } finally {
        s.close();
      }
    }
  } finally {
    await lab.dispose();
  }
});
