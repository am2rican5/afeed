import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { diffStat } from "../src/diff-stat";
import { sandbox } from "./lab";

// This observes a real subprocess owned by the separate server; fake clocks cannot reap it.
async function until(ready: () => boolean) {
  const end = Date.now() + 2500;
  while (!ready()) {
    if (Date.now() >= end) throw Error("Collector did not reach the expected state");
    await Bun.sleep(15);
  }
}

test("diff totals are limited to tracked, unstaged changes under the working directory", async () => {
  const lab = await sandbox();
  try {
    const cwd = join(lab.home, "repo"), sub = join(cwd, "sub");
    mkdirSync(sub, { recursive: true });
    expect(await diffStat(sub)).toBeUndefined();
    const git = (...args: string[]) => execFileSync("git", args, { cwd, env: { ...process.env, HOME: lab.home, GIT_CONFIG_NOSYSTEM: "1" } });
    git("init", "-q");
    for (const f of ["first", "second", "../sibling"]) writeFileSync(join(sub,f), "old\n");
    git("add", ".");
    expect(await diffStat(sub)).toEqual({ files: 0, added: 0, deleted: 0 });
    for (const f of ["first", "second", "../sibling", "untracked"]) writeFileSync(join(sub,f), "new\nline\n");
    expect(await diffStat(sub)).toEqual({ files: 2, added: 4, deleted: 2 });
    git("config", "core.worktree", lab.home);
    expect(await diffStat(sub)).toBeUndefined();
  } finally { await lab.dispose(); }
});

test("a stalled stats command is killed while subsequent hooks can already advance the session", async () => {
  const lab = await sandbox();
  try {
    const bin = join(lab.home, "bin"), marker = join(lab.home, "collector.pid");
    mkdirSync(bin);
    writeFileSync(join(bin, "git"), '#!/bin/sh\nprintf "%s" "$$" > "$PWD/collector.pid"\nexec sleep 30\n', { mode: 0o700 });
    await lab.start({ PATH: bin + ":" + process.env.PATH });
    const hook = lab.hook("claude", "Stop");
    expect(hook.status).toBe(0);
    expect(hook.stdout).toBe("");
    await until(() => { try { return Number(readFileSync(marker, "utf8")) > 1; } catch { return false; } });
    const pid = Number(readFileSync(marker, "utf8"));
    expect(process.kill(pid, 0)).toBe(true);
    lab.hook("claude", "UserPromptSubmit");
    expect((await lab.feed()).sessions[0].state).toBe("working");
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
    expect((await lab.feed()).posts[0].stats).toBeUndefined();
  } finally { await lab.dispose(); }
});
