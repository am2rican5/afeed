import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const exe = resolve("dist/afeed");
let home: string, env: Record<string, string>;
const path = (f: string) => join(home, f);
function put(f: string, body: string) {
  mkdirSync(dirname(path(f)), { recursive: true }); writeFileSync(path(f), body, { mode: 0o700 });
}
function run(...args: string[]) {
  return spawnSync(exe, args, { env, encoding: "utf8" });
}
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "afeed release "));
  env = { HOME: home, PATH: path("tools") + ":/usr/bin:/bin", AFEED_SKIP_LAUNCHCTL: "1" };
});
afterEach(() => rmSync(home, { recursive: true, force: true }));
const skill = ".agents/skills/afeed", link = ".claude/skills/afeed", plugin = link + "-hooks", hooks = ".codex/hooks.json", binary = ".local/bin/afeed";
for (const [claude, codex] of [[false,false], [false,true], [true,false], [true,true]]) {
  test(`auto selection: Claude executable=${claude}, Codex directory=${codex}`, () => {
    if (claude) put("tools/claude", "#!/bin/sh\nexit 1\n");
    if (codex) mkdirSync(path(".codex"));
    const r = run("install"); expect(r.status).toBe(0);
    if (!claude) expect(r.stdout).toContain("Skipping claude");
    if (!codex) expect(r.stdout).toContain("Skipping codex");
    expect(existsSync(path(".claude"))).toBe(claude); expect(existsSync(path(".codex"))).toBe(codex);
    expect(existsSync(path(plugin))).toBe(claude); expect(existsSync(path(hooks))).toBe(codex);
    if (claude) expect(readlinkSync(path(link))).toBe(path(skill));
    expect(readFileSync(path(skill + "/scripts/install.sh"))).toEqual(readFileSync("install.sh"));
    if (codex) {
      const initial = readFileSync(path(hooks), "utf8");
      expect(run("install").status).toBe(0); expect(readFileSync(path(hooks), "utf8")).toBe(initial);
    }
    expect(run("uninstall").status).toBe(0); expect(existsSync(path(skill))).toBe(false);
    expect(existsSync(path(plugin))).toBe(false); expect(existsSync(path(hooks))).toBe(false);
    expect(existsSync(path(".afeed/token"))).toBe(true);
  });
}
test("explicit selection skips without creating agent directories or skills", () => {
  const args = ["install", "--no-skill", "--agents", "codex"];
  expect(run(...args, "--dry-run").stdout).toContain(hooks);
  expect(existsSync(path(".afeed"))).toBe(false); expect(existsSync(path(hooks))).toBe(false);
  expect(run(...args).status).toBe(0); expect(existsSync(path(hooks))).toBe(true);
  expect(existsSync(path(".claude"))).toBe(false); expect(existsSync(path(".agents"))).toBe(false);
});
test("the installer leaves an npx skill and its existing Claude link untouched", () => {
  put(skill + "/SKILL.md", "external"); mkdirSync(dirname(path(link)), { recursive: true });
  symlinkSync(path(skill), path(link));
  expect(run("install", "--agents", "claude").status).toBe(0);
  expect(run("uninstall").stdout).toContain("external skill");
  expect(readFileSync(path(link + "/SKILL.md"), "utf8")).toBe("external");
  expect(readlinkSync(path(link))).toBe(path(skill));
});
test("modified components and an npx takeover survive cleanup; unchanged files do not", () => {
  expect(run("install", "--agents", "claude,codex").status).toBe(0);
  put(plugin + "/hooks/register.js", "my changes");
  put(".agents/.skill-lock.json", JSON.stringify({ skills: { afeed: { source: "am2rican5/afeed" } } }));
  put(binary, "my binary"); put(".local/bin/.afeed.sha256", "old receipt");
  const before = JSON.parse(readFileSync(path(hooks), "utf8"));
  before.hooks.SessionStart[0].hooks[0].timeout++; put(hooks, JSON.stringify(before));
  expect(run("uninstall", "--dry-run").stdout).toContain("Would:");
  expect(existsSync(path(plugin + "/hooks/hooks.json"))).toBe(true);
  expect(run("uninstall").status).toBe(0);
  expect(readFileSync(path(binary), "utf8")).toBe("my binary");
  expect(readFileSync(path(plugin + "/hooks/register.js"), "utf8")).toBe("my changes");
  expect(existsSync(path(plugin + "/hooks/hooks.json"))).toBe(false);
  expect(existsSync(path(skill))).toBe(true); expect(readlinkSync(path(link))).toBe(path(skill));
  expect(JSON.parse(readFileSync(path(hooks), "utf8")).hooks).toEqual({ SessionStart: before.hooks.SessionStart });
});
test("modified skill is preserved on reinstall and uninstall; binary-only receipt is sufficient", () => {
  expect(run("install").status).toBe(0); put(skill + "/SKILL.md", "edited");
  expect(run("install").stdout).toContain("skill differs from receipt");
  expect(run("uninstall").status).toBe(0); expect(readFileSync(path(skill + "/SKILL.md"), "utf8")).toBe("edited");
  put(binary, "managed"); put(".local/bin/.afeed.sha256", createHash("sha256").update("managed").digest("hex") + "\n");
  expect(run("uninstall").status).toBe(0); expect(existsSync(path(binary))).toBe(false);
});
test("purge confirms before changing integrations; refuses root, home, unrelated and symlinked directories", () => {
  expect(run("install", "--agents", "codex").status).toBe(0);
  expect(run("uninstall", "--purge").stderr).toContain("--yes");
  expect(run("uninstall", "--purge", "--dry-run").stdout).toContain("Purge");
  expect(existsSync(path(hooks))).toBe(true);
  for (const dir of ["/", home, path("other")]) {
    env.AFEED_DATA_DIR = dir; expect(run("uninstall", "--purge", "--yes").stderr).toContain("Refusing purge");
  }
  delete env.AFEED_DATA_DIR;
  renameSync(path(".afeed"), path("other")); symlinkSync(path("other"), path(".afeed"));
  expect(run("uninstall", "--purge", "--yes").stderr).toContain("Refusing purge");
  expect(existsSync(path("other/token"))).toBe(true);
  rmSync(path(".afeed")); renameSync(path("other"), path(".afeed"));
  expect(run("uninstall", "--purge", "--yes").status).toBe(0);
  expect(existsSync(path(hooks))).toBe(false); expect(existsSync(path(".afeed"))).toBe(false);
});
test("interactive purge requires the literal confirmation even with --yes", async () => {
  expect(run("install").status).toBe(0);
  for (const answer of ["no", "purge"]) {
    let output = "", answered = false;
    const proc = Bun.spawn([exe, "uninstall", "--purge", "--yes"], { env, terminal: {
      data(terminal, data) {
        output += new TextDecoder().decode(data);
        if (!answered && output.includes("Type purge:")) { answered = true; terminal.write(answer + "\n"); }
      },
    } });
    try { expect(await proc.exited).toBe(answer === "purge" ? 0 : 1); }
    finally { proc.terminal?.close(); }
    expect(answered).toBe(true); expect(existsSync(path(".afeed"))).toBe(answer !== "purge");
  }
});
