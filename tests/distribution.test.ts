import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  put(binary, "my binary"); put(".local/bin/.afeed.sha256", "0".repeat(64) + `\nfull\n${path(".afeed")}\n`);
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
  put(binary, "managed"); put(".local/bin/.afeed.sha256", createHash("sha256").update("managed").digest("hex") + `\nminimal\n${path(".afeed")}\n`);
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
test("purge only removes known feed files and generated spool/media children", () => {
  expect(run("install").status).toBe(0);
  const uuid = "d1609ea0-be3a-4885-8db2-87c6ebb4cc55";
  const managed = ["afeed.sqlite", "afeed.sqlite-wal", "afeed.sqlite-shm", "serve.log", `spool/1234567890-${uuid}.json`, `media/${uuid}.png`, `media/${uuid}.part`];
  const personal = ["notes.txt", "afeed.sqlite.backup", "spool/custom.json", "media/photo.png"];
  for (const f of [...managed, ...personal]) put(".afeed/" + f, f);
  symlinkSync(path(".afeed/notes.txt"), path(".afeed/config.json"));
  expect(run("uninstall", "--purge", "--yes").status).not.toBe(0);
  rmSync(path(".afeed/config.json"));
  const preview = run("uninstall", "--purge", "--dry-run");
  for (const f of personal) expect(preview.stdout).toContain(`Keeping ${path(".afeed/" + f)}`);
  expect(run("uninstall", "--purge", "--yes").status).toBe(0);
  for (const f of managed) expect(existsSync(path(".afeed/" + f))).toBe(false);
  for (const f of personal) expect(readFileSync(path(".afeed/" + f), "utf8")).toBe(f);
});
test("bad receipts stop both commands before writing or trusting anything", () => {
  expect(run("install", "--agents", "codex").status).toBe(0);
  const initial = JSON.parse(readFileSync(path(".afeed/install.json"), "utf8"));
  const original = readFileSync(path(hooks), "utf8");
  for (const [file, bad] of [
    [".afeed/install.json", "null"], [".afeed/install.json", JSON.stringify({...initial, createdEvents: "Stop"})],
    [".afeed/install.json", JSON.stringify({...initial, agents: ["other"]})],
    [".afeed/install.json", JSON.stringify({...initial, agentPlist: "not an afeed job"})],
    [".local/bin/.afeed.sha256", "null"],
  ]) {
    put(".afeed/install.json", JSON.stringify(initial)); put(file, bad);
    for (const cmd of ["install", "uninstall"]) {
      expect(run(cmd).stderr).toContain("receipt");
      expect(readFileSync(path(file), "utf8")).toBe(bad);
      expect(readFileSync(path(hooks), "utf8")).toBe(original);
    }
  }
});
test("invalid HOME and redirected integration parents fail closed", () => {
  for (const invalid of ["", "relative", path("missing")]) {
    env.HOME = invalid;
    for (const cmd of ["install", "uninstall"]) expect(run(cmd).stderr).toContain("HOME must be");
  }
  env.HOME = home;
  const outside = mkdtempSync(join(tmpdir(), "afeed outside "));
  try {
    for (const f of [".local", ".codex", ".claude", ".agents", ".afeed"]) {
      symlinkSync(outside, path(f));
      for (const cmd of ["install", "uninstall"]) expect(run(cmd).stderr).toContain("Refusing redirected");
      rmSync(path(f));
    }
    expect(existsSync(join(outside, "hooks.json"))).toBe(false);
  } finally { rmSync(outside, { recursive: true }); }
});
test("a full binary survives the wrong data directory, missing receipt and still-referenced cleanup", () => {
  put(binary, "managed");
  put(".local/bin/.afeed.sha256", createHash("sha256").update("managed").digest("hex") + `\nfull\n${path(".afeed")}\n`);
  env.AFEED_DATA_DIR = path("other");
  expect(run("uninstall").stdout).toContain("binary belongs to");
  delete env.AFEED_DATA_DIR;
  expect(run("uninstall").stdout).toContain("no matching integration receipt");
  expect(run("install", "--agents", "codex").status).toBe(0);
  const before = JSON.parse(readFileSync(path(hooks), "utf8"));
  before.hooks.Stop.push({ hooks: [{ type: "command", command: `${path(binary)} --version` }] }); put(hooks, JSON.stringify(before));
  expect(run("uninstall", "--dry-run").stdout).toContain("still referenced");
  expect(run("uninstall").stdout).toContain("still referenced"); expect(existsSync(path(binary))).toBe(true);
});
test("a separate LaunchAgent can retain a matching minimal binary", () => {
  put(binary, "managed");
  put(".local/bin/.afeed.sha256", createHash("sha256").update("managed").digest("hex") + `\nminimal\n${path(".afeed")}\n`);
  put("Library/LaunchAgents/my-job.plist", `<plist><dict><key>Program</key><string>${path(binary)}</string></dict></plist>`);
  expect(run("uninstall").stdout).toContain("my-job.plist");
  expect(existsSync(path(binary))).toBe(true);
});
for (const [location, value] of [[".agents/.skill-lock.json", '{"skills":{"afeed":{}}}'], ["state/skills/.skill-lock.json", "broken"]]) {
  test(`both the skill and link survive a conflicting lock at ${location}`, () => {
    env.XDG_STATE_HOME = path("state");
    expect(run("install", "--agents", "claude").status).toBe(0);
    put(location, value);
    expect(run("uninstall").status).toBe(0);
    expect(readlinkSync(path(link))).toBe(path(skill)); expect(existsSync(path(skill + "/SKILL.md"))).toBe(true);
  });
}
test("release preflight recognizes the installed executable through a HOME alias", () => {
  mkdirSync(path("physical/.local/bin"), { recursive: true });
  symlinkSync(path("physical"), path("alias"));
  env.HOME = path("alias");
  const installed = join(env.HOME, binary);
  copyFileSync(exe, installed);
  expect(spawnSync(installed, ["install", "--agents", "codex"], { env }).status).toBe(0);
  const original = readFileSync(join(env.HOME, hooks));
  env.AFEED_RELEASE_PREVIEW = "1";
  const r = run("install", "--agents", "codex", "--dry-run");
  expect(r.status).toBe(0);
  expect(readFileSync(join(env.HOME, hooks))).toEqual(original);
});
