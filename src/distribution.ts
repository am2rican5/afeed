import { createHash } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, readSync, realpathSync, renameSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import instructions from "../skills/afeed/SKILL.md" with { type: "text" };
import installer from "../install.sh" with { type: "text" };
import type { BinaryReceipt } from "./install-safety";

// Both files come from the same release checkout as the verified binary.
const files = { "SKILL.md": instructions, "scripts/install.sh": installer };
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const digest = (body: string | Buffer) => createHash("sha256").update(body).digest("hex");
export type Change = (description: string, apply: () => void) => void;
export interface SkillReceipt { hashes?: Record<string, string>; link?: string }

function matches(root: string, hashes: Record<string, string>) {
  function check(dir: string, prefix: string): boolean {
    const entries = readdirSync(dir, { withFileTypes: true });
    const expected = new Set(Object.keys(files).filter(f => f.startsWith(prefix)).map(f => f.slice(prefix.length).split("/")[0]));
    return entries.length === expected.size && entries.every(e => {
      const key = prefix + e.name, path = join(dir, e.name);
      return expected.has(e.name) && (Object.hasOwn(files, key)
        ? e.isFile() && digest(readFileSync(path)) === hashes[key]
        : e.isDirectory() && check(path, key + "/"));
    });
  }
  return stat(root)?.isDirectory() && check(root, "");
}
export function manageSkill(home: string, receipt: SkillReceipt, claude: boolean, uninstall: boolean, change: Change) {
  const root = join(home, ".agents/skills/afeed"), link = join(home, ".claude/skills/afeed");
  const locks = [join(home, ".agents/.skill-lock.json"), join(process.env.XDG_STATE_HOME || join(home, ".local/state"), "skills/.skill-lock.json")];
  const external = locks.some(lock => {
    try {
      if (!stat(lock)) return false;
      if (!stat(lock)?.isFile()) return true;
      const entries = JSON.parse(readFileSync(lock, "utf8")).skills;
      return !entries || typeof entries !== "object" || Array.isArray(entries) || Object.hasOwn(entries, "afeed");
    } catch { return true; } // An unreadable lock cannot establish afeed ownership.
  });
  const owned = !external && receipt.hashes && matches(root, receipt.hashes);
  if (stat(root) && !owned) console.log(`Keeping ${root}: ${external || !receipt.hashes ? "external skill (possibly npx skills)" : "skill differs from receipt"}.`);
  if (uninstall) {
    if (stat(link)) {
      if (!external && receipt.link === root && stat(link)?.isSymbolicLink() && readlinkSync(link) === root)
        change(`Remove ${link}`, () => unlinkSync(link));
      else console.log(`Keeping ${link}: no matching afeed link receipt.`);
    }
    if (owned) change(`Remove ${root}`, () => {
      for (const name of Object.keys(files)) unlinkSync(join(root, name));
      rmdirSync(join(root, "scripts")); rmdirSync(root);
    });
    return;
  }
  if (!external && (!stat(root) || owned)) {
    const hashes = Object.fromEntries(Object.entries(files).map(([f, body]) => [f, digest(body)]));
    if (!owned || !matches(root, hashes)) change(`Install skill at ${root}`, () => {
      mkdirSync(join(root, "scripts"), { recursive: true });
      for (const [f, body] of Object.entries(files)) {
        const tmp = join(dirname(join(root, f)), `.afeed-${crypto.randomUUID()}`);
        writeFileSync(tmp, body, { flag: "wx", mode: f.endsWith(".sh") ? 0o755 : 0o644 });
        renameSync(tmp, join(root, f));
      }
    });
    receipt.hashes = hashes;
  }
  if (claude && !external && !stat(link)) {
    change(`Link ${link} to ${root}`, () => {
      mkdirSync(dirname(link), { recursive: true }); symlinkSync(root, link);
    });
    receipt.link = root;
  } else if (claude && stat(link) && (!stat(link)?.isSymbolicLink() || resolve(dirname(link), readlinkSync(link)) !== root)) {
    console.log(`Keeping ${link}: existing path is not the afeed skill link.`);
  }
}
export function removeBinary(home: string, dir: string, owner: BinaryReceipt | undefined, hasIntegration: boolean, projected: Map<string, string>, change: Change) {
  const path = join(home, ".local/bin/afeed"), receipt = join(dirname(path), ".afeed.sha256");
  if (!stat(path)) return;
  if (owner && (owner.dir !== dir || (owner.mode === "full" && !hasIntegration))) {
    console.log(`Keeping ${path}: ${owner.dir !== dir ? "binary belongs to " + owner.dir : "full installation has no matching integration receipt"}.`);
    return;
  }
  if (owner && stat(path)?.isFile()) {
    const forms = ["~/.local/bin/afeed", "$HOME/.local/bin/afeed", "${HOME}/.local/bin/afeed"];
    for (const p of new Set([path, realpathSync(path)]))
      forms.push(p, p.replaceAll("'", "'\\''"), p.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"));
    const sources = [".codex/hooks.json", ".claude/settings.json", ".claude/settings.local.json", ".claude/skills/afeed-hooks/hooks/hooks.json", ".claude/skills/afeed/hooks/hooks.json"];
    const jobs = join(home, "Library/LaunchAgents");
    try {
      if (stat(jobs)) for (const f of readdirSync(jobs)) if (f.endsWith(".plist")) sources.push(join("Library/LaunchAgents", f));
    } catch { console.log(`Keeping ${path}: cannot inspect ${jobs}.`); return; }
    for (const f of sources) {
      const source = join(home, f);
      try {
        const st = stat(source);
        if (st && !st.isFile() && !projected.has(source)) { console.log(`Keeping ${path}: cannot inspect ${source}.`); return; }
        const text = projected.get(source) ?? (st ? readFileSync(source, "utf8") : "");
        const decoded = text && f.endsWith(".json") ? JSON.stringify(JSON.parse(text)) : text;
        if (text && (forms.some(s => text.includes(s) || decoded.includes(JSON.stringify(s).slice(1, -1))) ||
          (f.endsWith(".plist") && !text.includes("<plist")))) {
          console.log(`Keeping ${path}: still referenced by ${source}.`); return;
        }
      } catch { console.log(`Keeping ${path}: cannot rule out references in ${source}.`); return; }
    }
    const hash = createHash("sha256"), buf = Buffer.allocUnsafe(128 * 1024), fd = openSync(path, "r");
    try {
      let n: number;
      while ((n = readSync(fd, buf)) > 0) hash.update(buf.subarray(0, n));
    } finally { closeSync(fd); }
    if (owner.hash === hash.digest("hex")) {
      change(`Remove ${path} and its receipt`, () => { unlinkSync(path); unlinkSync(receipt); });
      return;
    }
  }
  console.log(`Keeping ${path}: binary has no matching installer receipt.`);
}
