import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import {
  existsSync,
  linkSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  truncateSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { networkInterfaces } from "node:os";
import { card, type Post } from "../src/event";
import { sandbox } from "./lab";

const candidate = (id: number, preview: string) => ({
  id,
  title: `Logo ${id}`,
  description: "Logo study",
  preview,
});
const block = (candidates: unknown[], pick?: number) =>
  "```feed\n" +
  JSON.stringify({
    kind: "candidates",
    title: "Marks",
    summary: "Choose a direction",
    candidates,
    pick,
  }) +
  "\n```";
test("deck parser accepts specific alternatives, never a duplicate or malformed decision", () => {
  const a = candidate(1, "a.svg"),
    b = candidate(2, "/tmp/b.svg");
  expect(card(block([a, b], 1), false, "en")).toMatchObject({
    kind: "candidates",
    pick: 1,
    sources: [
      { id: "1", preview: "a.svg" },
      { id: "2", preview: "/tmp/b.svg" },
    ],
  });
  for (const text of [
    block([a]),
    block([a, a]),
    block([a, { ...b, description: null }]),
    block([a, b], 2),
  ])
    expect(card(text, false, "en").kind).toBe("done");
});
async function prepared({ url }: { url: string }) {
  const res = await fetch(url + "/api/stream", {
    signal: AbortSignal.timeout(6000),
  });
  let buffer = "";
  for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    let end: number;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (!/^event: (post|update)$/m.test(frame)) continue;
      const { deck } = JSON.parse(
        frame.slice(frame.indexOf("data: ") + 6),
      ) as Post;
      if (deck && deck.candidates.every((c) => !("pending" in c.preview)))
        return deck.candidates;
    }
  }
  throw Error("stream closed before the deck was prepared");
}
test("offline Stop declares only: replay copies current workspace files and rejects escapes and special files", async () => {
  const lab = await sandbox({ host: "0.0.0.0" });
  try {
    const cwd = join(lab.home, "project");
    mkdirSync(cwd);
    mkdirSync(join(lab.home, ".config"));
    for (const p of [
      "project/a.svg",
      "project/.env.logo.svg",
      ".config/mark.svg",
      "project/other.txt",
      "outside.svg",
      "project/big.gif",
    ])
      writeFileSync(join(lab.home, p), "original");
    truncateSync(join(cwd, "big.gif"), 10 * 1024 * 1024 + 1);
    symlinkSync("../.config/mark.svg", join(cwd, "alias.svg"));
    symlinkSync("../outside.svg", join(cwd, "out.svg"));
    linkSync(join(lab.home, "outside.svg"), join(cwd, "hard.svg"));
    execFileSync("mkfifo", [join(cwd, "pipe.png")]);
    const sources = [
      "a.svg",
      join(lab.home, "outside.svg"),
      ".env.logo.svg",
      join(lab.home, ".config/mark.svg"),
      "alias.svg",
      "out.svg",
      "../outside.svg",
      "other.txt",
      "big.gif",
      "missing.svg",
      "hard.svg",
      "pipe.png",
    ];
    lab.hook("claude", "Stop", {
      cwd,
      last_assistant_message: block(sources.map((s, i) => candidate(i, s))),
    });
    expect(existsSync(join(lab.dir, "media"))).toBe(false);
    writeFileSync(join(cwd, "a.svg"), "changed");
    await lab.start();
    const candidates = await prepared(lab);
    writeFileSync(join(cwd, "a.svg"), "changed after snapshot");
    expect(
      candidates
        .slice(1)
        .map((c) => ("error" in c.preview ? c.preview.error : null)),
    ).toEqual([
      "outside",
      "path",
      "path",
      "path",
      "outside",
      "path",
      "type",
      "size",
      "missing",
      "path",
      "path",
    ]);
    for (const c of candidates.slice(0, 1)) {
      if (!("file" in c.preview)) throw Error(JSON.stringify(c.preview));
      const route = "/media/" + c.preview.file;
      const res = await fetch(lab.url + route);
      expect(await res.text()).toBe("changed");
      for (const headers of [
        { "Sec-Fetch-Site": "cross-site" },
        { "Sec-Fetch-Site": "same-site" },
        { Origin: "http://localhost:1" },
      ] as HeadersInit[])
        expect((await fetch(lab.url + route, { headers })).status).toBe(403);
      expect(res.headers.get("Content-Security-Policy")).toContain("sandbox;");
      const ip = Object.values(networkInterfaces())
        .flat()
        .find((i) => i && !i.internal && i.family === "IPv4")?.address;
      if (!ip) throw Error("need non-loopback interface");
      expect(
        (await fetch(`http://${ip}:${new URL(lab.url).port}` + route)).status,
      ).toBe(403);
    }
    expect((await fetch(lab.url + "/media/a.svg")).status).toBe(404);
  } finally {
    await lab.dispose();
  }
});
test("git toplevel admits sibling assets; excess candidates and bytes get individual reasons", async () => {
  const lab = await sandbox();
  try {
    const root = join(lab.home, "repo"),
      cwd = join(root, "nested"),
      source = join(root, "asset.png");
    mkdirSync(cwd, { recursive: true });
    execFileSync("git", ["init", "-q", root]);
    writeFileSync(source, "");
    truncateSync(source, 10 * 1024 * 1024);
    const outside = join(lab.home, "unrelated.png");
    writeFileSync(outside, "private");
    await lab.start();
    lab.hook("claude", "Stop", {
      cwd,
      last_assistant_message: block(
        Array.from({ length: 13 }, (_, i) =>
          candidate(i, i === 0 ? outside : source),
        ),
      ),
    });
    const outcomes = (await prepared(lab)).map((c) =>
      "file" in c.preview ? "ok" : c.preview,
    );
    expect(outcomes).toEqual([
      { error: "outside" },
      ...Array(5).fill("ok"),
      ...Array(6).fill({ error: "total" }),
      { error: "count" },
    ]);
  } finally {
    await lab.dispose();
  }
});

test("a stalled regular-file copy does not hold Stop; its deadline releases the next preview", async () => {
  const lab = await sandbox();
  try {
    const bin = join(lab.home, "bin");
    mkdirSync(bin);
    // Pause the first server copy process during workspace discovery, not the hook's git call.
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh\nif [ "$4" = --show-toplevel ] && [ "$#" = 4 ] && mkdir "$HOME/paused" 2>/dev/null; then kill -STOP "$PPID"; fi\nexec "${Bun.which("git")}" "$@"\n`,
      { mode: 0o700 },
    );
    writeFileSync(join(lab.home, "regular.svg"), "<svg/>");
    await lab.start({ PATH: bin + ":" + process.env.PATH });
    const start = performance.now();
    const result = lab.hook("claude", "Stop", {
      last_assistant_message: block([
        candidate(1, "regular.svg"),
        candidate(2, "regular.svg"),
      ]),
    });
    expect(result.status).toBe(0);
    expect(performance.now() - start).toBeLessThan(1500);
    expect((await lab.feed()).posts[0].deck!.candidates[0].preview).toEqual({
      pending: true,
    });
    const [first, second] = await prepared(lab);
    expect(first.preview).toEqual({ error: "timeout" });
    expect(second.preview).toHaveProperty("file");
  } finally {
    await lab.dispose();
  }
});

test("deck drafts require UI credentials, survive restart, reject stale revisions and send exactly one localized free reply", async () => {
  const lab = await sandbox({ host: "0.0.0.0" });
  try {
    await lab.start();
    lab.hook("claude", "Stop", {
      last_assistant_message: block(
        [candidate(1, "x.svg"), candidate(2, "y.svg")],
        1,
      ),
    });
    let headers = await lab.uiHeaders();
    const body = (data: object) =>
      JSON.stringify({ seq: 1, revision: 0, ...data });
    const post = (
      route: string,
      data: object,
      h: HeadersInit = headers,
      url = lab.url,
    ) =>
      fetch(url + "/api/" + route, {
        method: "POST",
        headers: h,
        body: body(data),
      });
    const ip = Object.values(networkInterfaces())
      .flat()
      .find((i) => i && !i.internal && i.family === "IPv4")!.address;
    for (const route of ["deck/draft", "deck/send"]) {
      for (const key of ["Origin", "Cookie", "X-Afeed-Csrf", "Host"]) {
        const h = new Headers(headers);
        if (key === "Host") h.set(key, "bad.invalid");
        else h.delete(key);
        expect((await post(route, {}, h)).status).toBe(403);
      }
      expect(
        (
          await post(
            route,
            {},
            { ...headers, Origin: "https://foreign.invalid" },
          )
        ).status,
      ).toBe(403);
      const remote = `http://${ip}:${new URL(lab.url).port}`;
      expect(
        (await post(route, {}, { ...headers, Origin: remote }, remote)).status,
      ).toBe(403);
    }
    const a = { vote: "accept", note: "배경을 더 어둡게" },
      b = { vote: "reject", note: "" };
    expect((await post("reply", { text: "unreviewed choice" })).status).toBe(
      409,
    );
    expect((await post("deck/draft", { decisions: [a, a] })).status).toBe(409);
    // Notes individually fit; the localized names, escaping and labels put the final text over the limit.
    expect(
      (
        await post("deck/draft", {
          decisions: [
            { vote: "revise", note: "x".repeat(15999) },
            { vote: "revise", note: "y".repeat(15999) },
          ],
        })
      ).status,
    ).toBe(409);
    expect((await post("deck/draft", { decisions: [a] })).ok).toBe(true);
    expect((await post("deck/send", { revision: 1 })).status).toBe(409);
    await lab.stop();
    await lab.start();
    headers = await lab.uiHeaders();
    expect((await lab.feed()).posts[0]).toMatchObject({
      deck: { revision: 1, decisions: [a] },
      replies: [],
    });
    expect((await post("deck/draft", { decisions: [b] })).status).toBe(409);
    expect(
      (await post("deck/draft", { revision: 1, decisions: [a, b] })).ok,
    ).toBe(true);
    await post("language", { language: "ko" });
    expect((await post("deck/send", { revision: 2 })).ok).toBe(true);
    expect((await post("deck/send", { revision: 2 })).status).toBe(409);
    expect((await lab.feed()).posts[0].replies).toMatchObject([
      {
        text: '채택: 1 Logo 1 / 반려: 2 Logo 2 / 수정: 1 Logo 1 → "배경을 더 어둡게"',
        message: expect.stringMatching(/^\[afeed\] 게시물 #1 "Marks"에 대한 답글 \(\d\d:\d\d\)\n> Choose a direction\n\n채택:/),
        status: "pending",
      },
    ]);
  } finally {
    await lab.dispose();
  }
});

test("upgrading a pre-review deck preserves its draft and quarantines unverified snapshot URLs", async () => {
  const lab = await sandbox();
  try {
    writeFileSync(join(lab.home, "old.svg"), "<svg/>");
    await lab.start();
    lab.hook("claude", "Stop", {
      last_assistant_message: block([
        candidate(1, "old.svg"),
        candidate(2, "old.svg"),
      ]),
    });
    const [old] = await prepared(lab);
    if (!("file" in old.preview)) throw Error("missing old preview");
    const asset = lab.url + "/media/" + old.preview.file;
    expect((await fetch(asset)).status).toBe(200);
    const decisions = [{ vote: "accept", note: "keep" }];
    expect(
      (
        await fetch(lab.url + "/api/deck/draft", {
          method: "POST",
          headers: await lab.uiHeaders(),
          body: JSON.stringify({ seq: 1, revision: 0, decisions }),
        })
      ).ok,
    ).toBe(true);
    await lab.stop();
    const oldDB = new Database(join(lab.dir, "afeed.sqlite"));
    oldDB.exec("DROP TABLE verified_media; DROP TABLE preview_job");
    oldDB.close();
    await lab.start();
    expect((await lab.feed()).posts[0].deck).toMatchObject({
      revision: 1,
      decisions,
      candidates: [
        { preview: { error: "unverified" } },
        { preview: { error: "unverified" } },
      ],
    });
    expect((await fetch(asset)).status).toBe(404);
    expect(existsSync(join(lab.dir, "media", old.preview.file))).toBe(true);
  } finally {
    await lab.dispose();
  }
});
