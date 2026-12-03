import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const script = resolve("skills/afeed/scripts/install.sh");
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
