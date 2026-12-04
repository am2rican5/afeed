import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmdirSync, statSync, unlinkSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { events } from "./event";
import { mediaName } from "./deck";
import type { Change, SkillReceipt } from "./distribution";

export function checkedHome(home = process.env.HOME) {
  if (!home || !isAbsolute(home) || !statSync(home, { throwIfNoEntry: false })?.isDirectory() || realpathSync(home) === "/")
    throw Error("HOME must be an existing absolute directory other than root");
  return resolve(home);
}

// A configured boundary may not exist yet. Refuse aliases below it, including
// links back inside the same tree: path names alone do not establish ownership.
export function checkDirectories(base: string, directory: string) {
  const rel = relative(base, directory);
  if (rel === ".." || rel.startsWith("../") || isAbsolute(rel)) throw Error(`Path escapes ${base}: ${directory}`);
  let current = base;
  const physical = realpathSync(base);
  for (const part of rel.split("/").filter(Boolean)) {
    current = join(current, part);
    const st = lstatSync(current, { throwIfNoEntry: false });
    if (!st) break;
    if (!st.isDirectory() || realpathSync(current) !== join(physical, relative(base, current)))
      throw Error(`Refusing redirected or non-directory path: ${current}`);
  }
}

export interface Receipt {
  exe: string; createdFile: boolean; createdHooks: boolean; createdEvents: string[];
  waitSeconds?: number; pluginDir?: "afeed-hooks"; pluginVersion?: string;
  agentPlist?: string; agents?: string[]; pluginWaitSeconds?: number; skill?: SkillReceipt;
}
function record(x: unknown): x is Record<string, unknown> { return !!x && typeof x === "object" && !Array.isArray(x); }
function list(x: unknown, allowed: readonly string[]) {
  return Array.isArray(x) && x.every(s => allowed.includes(s)) && new Set(x).size === x.length;
}
export function integrationReceipt(path: string, home: string, exe: string, currentPlist: () => string): Receipt | undefined {
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (!st) return;
  const invalid = () => Error(`Invalid integration receipt; preserving ${path}`);
  if (!st.isFile()) throw invalid();
  let r: unknown;
  try { r = JSON.parse(readFileSync(path, "utf8")); } catch { throw invalid(); }
  if (!record(r) || Object.keys(r).some(k => !["exe", "createdFile", "createdHooks", "createdEvents", "waitSeconds", "pluginDir", "pluginVersion", "agentPlist", "agents", "pluginWaitSeconds", "skill"].includes(k)) ||
      typeof r.exe !== "string" || !isAbsolute(r.exe) || resolve(r.exe) !== r.exe ||
      typeof r.createdFile !== "boolean" || typeof r.createdHooks !== "boolean" || !list(r.createdEvents, events.codex) ||
      (r.agents !== undefined && !list(r.agents, ["claude", "codex"])) ||
      [r.waitSeconds, r.pluginWaitSeconds].some(n => n !== undefined && (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1 || n > 610)) ||
      (r.pluginDir !== undefined && r.pluginDir !== "afeed-hooks") ||
      (r.pluginVersion !== undefined && (typeof r.pluginVersion !== "string" || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(r.pluginVersion)))) throw invalid();
  if (r.exe !== exe) throw Error(`Installed binary path changed. Use the original binary at ${r.exe}; preserving ${path}.`);
  if (r.agentPlist !== undefined) {
    // The optional directory containing codex may change between sessions.
    const envPath = /<key>PATH<\/key><string>(?:\/[^<>]*:)?\/usr\/bin:\/bin:\/usr\/sbin:\/sbin<\/string>/;
    if (typeof r.agentPlist !== "string" || !envPath.test(r.agentPlist) ||
        r.agentPlist.replace(envPath, "") !== currentPlist().replace(envPath, "")) throw invalid();
  }
  if (r.skill !== undefined) {
    const s = r.skill;
    if (!record(s) || Object.keys(s).some(k => k !== "link" && k !== "hashes") ||
        (s.link !== undefined && s.link !== join(home, ".agents/skills/afeed"))) throw invalid();
    if (s.hashes !== undefined) {
      const hashes = s.hashes;
      if (!record(hashes) || Object.keys(hashes).length !== 2 ||
          !["SKILL.md", "scripts/install.sh"].every(k => typeof hashes[k] === "string" && /^[a-f0-9]{64}$/.test(hashes[k]))) throw invalid();
    }
  }
  return r as unknown as Receipt;
}

export function purgeData(dir: string, change: Change) {
  if (!existsSync(dir)) return;
  const uuid = "[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}";
  const spool = new RegExp(`^\\d+-${uuid}\\.(?:json|tmp)$`), part = new RegExp(`^${uuid}\\.part$`);
  function clean(folder: string): boolean {
    let empty = true;
    for (const entry of readdirSync(join(dir, folder), { withFileTypes: true })) {
      const name = entry.name, path = join(dir, folder, name);
      if (!folder && entry.isDirectory() && (name === "media" || name === "spool")) {
        if (!clean(name)) empty = false;
      } else if (entry.isFile() && (folder === "media" ? mediaName.test(name) || part.test(name) : folder === "spool" ? spool.test(name)
        : /^(?:afeed\.sqlite(?:-wal|-shm|-journal)?|token|config\.json|install\.json|serve\.log)$/.test(name))) {
        change(`Purge ${path}`, () => unlinkSync(path));
      } else { empty = false; console.log(`Keeping ${path}: not recognized as afeed data.`); }
    }
    if (empty) change(`Remove empty ${join(dir, folder)}`, () => rmdirSync(join(dir, folder)));
    return empty;
  }
  clean("");
}

export interface BinaryReceipt { hash: string; mode: "full" | "minimal"; dir: string; previous?: string }
export function binaryReceipt(file: string): BinaryReceipt | undefined {
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (!st) return;
  // Also written by install.sh. A fourth line exists only during replacement.
  const match = st.isFile() && /^([a-f0-9]{64})\n(full|minimal)\n(\/[^\n\r\0]*)\n(?:(new|[a-f0-9]{64})\n)?$/.exec(readFileSync(file, "utf8"));
  if (!match || resolve(match[3]) !== match[3] || match[3] === "/") throw Error(`Invalid binary receipt; preserving ${file}`);
  return { hash: match[1], mode: match[2] as BinaryReceipt["mode"], dir: match[3], previous: match[4] };
}
