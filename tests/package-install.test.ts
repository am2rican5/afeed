import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const script = resolve("install.sh");
const tag = "v0.1.0-rc.1", asset = "afeed-linux-arm64";
let home: string, commands: string, dest: string;
function command(name: string, body: string) {
  writeFileSync(join(commands, name), `#!/bin/sh\nset -eu\n${body}\n`, { mode: 0o755 });
}
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "afeed install-"));
  commands = join(home, "tools"); dest = join(home, ".local/bin/afeed");
  mkdirSync(commands);
  command("uname", 'if [ "$1" = -s ]; then echo Linux; else echo aarch64; fi');
  command("getconf", "echo 'glibc 2.39'");
  command("curl", 'printf "%s\\n" "$*" >> "$HOME/curl.log"; exit 22');
  command("gh", `printf '%s\\n' "$*" >> "$HOME/gh.log"
if [ "$2" = view ]; then echo ${tag}; exit; fi
[ "$2" = download ] && [ "$3" = ${tag} ] || exit 2
shift 3
while [ "$#" -gt 0 ]; do
  case $1 in --pattern) file=$2; shift 2;; --output) out=$2; shift 2;; *) shift;; esac
done
cp "$HOME/$file" "$out"`);
  const binary = `#!/bin/sh\ncase $1 in --version) echo ${tag.slice(1)};; install) printf '%s' "$0" > "$HOME/ran"; echo 'review hooks';; *) exit 1;; esac\n`;
  writeFileSync(join(home, asset), binary);
  writeFileSync(join(home, asset + ".sha256"), createHash("sha256").update(binary).digest("hex") + `  ${asset}\n`);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));
function run(...args: string[]) {
  return spawnSync(script, args, { encoding: "utf8", env: { HOME: home, TMPDIR: home, PATH: commands + ":/usr/bin:/bin" } });
}
test("pinned minimal install falls back from public assets to gh and does not run hooks", () => {
  const r = run("--version", tag, "--minimal");
  expect(r.status).toBe(0);
  expect(readFileSync(dest, "utf8")).toBe(readFileSync(join(home, asset), "utf8"));
  expect(existsSync(join(home, "ran"))).toBe(false);
  const curl = readFileSync(join(home, "curl.log"), "utf8");
  expect(curl).toContain(`https://github.com/am2rican5/afeed/releases/download/${tag}/${asset}`);
  expect(curl).not.toContain("/latest");
  expect(readFileSync(join(home, "gh.log"), "utf8")).toContain(`release download ${tag}`);
});
test("latest private release runs install from its permanent path and relays output", () => {
  const r = run();
  expect(r.status).toBe(0);
  expect(r.stdout).toContain("review hooks");
  expect(readFileSync(join(home, "ran"), "utf8")).toBe(dest);
  expect(readFileSync(join(home, "gh.log"), "utf8")).toContain("release view");
});
test("checksum failure preserves the previous executable without running hooks", () => {
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  writeFileSync(dest, "previous"); writeFileSync(join(home, asset + ".sha256"), "0".repeat(64) + `  ${asset}\n`);
  const r = run("--version", tag);
  expect(r.status).toBe(1); expect(r.stderr).toContain("SHA-256 mismatch");
  expect(readFileSync(dest, "utf8")).toBe("previous"); expect(existsSync(join(home, "ran"))).toBe(false);
});
test("unsupported OS or architecture exits before download", () => {
  for (const [os, arch] of [["OpenBSD", "x86_64"], ["Linux", "riscv64"]]) {
    command("uname", `if [ "$1" = -s ]; then echo ${os}; else echo ${arch}; fi`);
    const r = run(); expect(r.status).toBe(1); expect(r.stderr).toContain("Unsupported");
    expect(existsSync(join(home, "curl.log"))).toBe(false); expect(existsSync(dest)).toBe(false);
  }
});
test("supported targets resolve the correct release asset and reject non-glibc Linux", () => {
  for (const [os, arch, target] of [["Darwin", "arm64", "darwin-arm64"], ["Darwin", "x86_64", "darwin-x64"], ["Linux", "x86_64", "linux-x64"], ["Linux", "aarch64", "linux-arm64"]]) {
    command("uname", `if [ "$1" = -s ]; then echo ${os}; else echo ${arch}; fi`);
    const binary = readFileSync(join(home, asset));
    writeFileSync(join(home, "afeed-" + target), binary);
    writeFileSync(join(home, "afeed-" + target + ".sha256"), createHash("sha256").update(binary).digest("hex") + `  afeed-${target}\n`);
    const r = run("--version", tag, "--minimal", "--dry-run");
    expect(r.stdout).toContain("Would install afeed-" + target);
    expect(r.stdout).toContain("PATH:");
    expect(existsSync(dest)).toBe(false);
  }
  command("getconf", "exit 1");
  expect(run("--version", tag).stderr).toContain("glibc required");
});
test("a rejected attestation blocks installation before executing or writing the binary", () => {
  writeFileSync(join(home, "provenance.jsonl"), "invalid");
  const r = run("--version", tag, "--verify-attestation");
  expect(r.status).not.toBe(0);
  expect(readFileSync(join(home, "gh.log"), "utf8")).toContain("attestation verify");
  expect(existsSync(dest)).toBe(false);
  expect(existsSync(join(home, "ran"))).toBe(false);
});
test("reinstall updates matching binaries but preserves replacements", () => {
  expect(run("--version", tag, "--minimal").status).toBe(0);
  expect(run("--version", tag, "--minimal").status).toBe(0);
  writeFileSync(dest, "mine");
  expect(run("--version", tag, "--minimal").stderr).toContain("no matching installer receipt");
  expect(readFileSync(dest, "utf8")).toBe("mine");
});
test("forwards explicit agent and skill choices from the shell entry point", () => {
  const probe = `#!/bin/sh\ncase "$1" in --version) echo ${tag.slice(1)};; install) printf '%s\\n' "$@" > "$HOME/options";; esac\n`;
  writeFileSync(join(home, asset), probe);
  writeFileSync(join(home, asset + ".sha256"), createHash("sha256").update(probe).digest("hex") + `  ${asset}\n`);
  expect(run("--version", tag, "--agents", "codex", "--no-skill").status).toBe(0);
  expect(readFileSync(join(home, "options"), "utf8")).toBe("install\n--agents\ncodex\n--no-skill\n");
});
test("no line prefix or truncated final call starts installation", () => {
  command("uname", 'touch "$HOME/started"; exit 1');
  const bytes = readFileSync(script), last = bytes.lastIndexOf(10) + 1;
  const cuts = new Set<number>([0]);
  for (let i = 0; i < bytes.length; ++i) if (bytes[i] === 10 || i >= last) cuts.add(i);
  for (const i of cuts) {
    spawnSync("/bin/bash", ["-s", "--", "--dry-run"], { input: bytes.subarray(0, i), env: { HOME: home, PATH: commands + ":/usr/bin:/bin" } });
    expect(existsSync(join(home, "started"))).toBe(false);
  }
  run("--dry-run"); expect(existsSync(join(home, "started"))).toBe(true);
});
test("bootstrap rejects invalid HOME and redirected binary parents before downloading", () => {
  for (const invalid of ["", "relative", join(home, "absent")]) {
    const r = spawnSync(script, [], { encoding: "utf8", env: { HOME: invalid, PATH: commands + ":/usr/bin:/bin" } });
    expect(r.stderr).toContain("HOME must be");
  }
  symlinkSync(commands, join(home, ".local"));
  expect(run("--minimal").stderr).toContain("redirected binary directory");
  expect(existsSync(join(commands, "bin"))).toBe(false);
  expect(existsSync(join(home, "curl.log"))).toBe(false);
});
test("interrupted binary rename leaves a recoverable receipt; malformed receipts are not adopted", () => {
  command("mv", 'case "$*" in *"/bin/afeed") exit 1;; esac; exec /bin/mv "$@"');
  expect(run("--version", tag, "--minimal").status).not.toBe(0);
  expect(existsSync(dest)).toBe(false);
  rmSync(join(commands, "mv"));
  expect(run("--version", tag, "--minimal").status).toBe(0);
  const receipt = join(home, ".local/bin/.afeed.sha256");
  const valid = readFileSync(receipt, "utf8");
  for (const bad of ["null", valid + "\n", valid.replace("minimal", "invalid"), valid.replace(home, "relative")]) {
    writeFileSync(receipt, bad);
    expect(run("--version", tag, "--minimal").stderr).toContain("Invalid binary receipt");
    expect(readFileSync(receipt, "utf8")).toBe(bad);
  }
});
