import { execFile } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
export interface DiffStat { files: number; added: number; deleted: number; elapsedMs?: number }

// Optional decoration, never part of hook acknowledgement. Count tracked, unstaged
// changes under this cwd only. Do not inherit Git overrides or invoke checkout helpers.
export async function diffStat(cwd: string, timeoutMs = 1000): Promise<DiffStat | undefined> {
  if (!isAbsolute(cwd)) return;
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const here = await realpath(cwd);
    const git = async (...args: string[]) => (await exec("git", ["-c", "core.fsmonitor=false", ...args], {
      cwd: here, signal, killSignal: "SIGKILL", maxBuffer: 64 * 1024,
      env: { PATH: process.env.PATH, LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_OPTIONAL_LOCKS: "0" },
    })).stdout;
    const root = await realpath((await git("rev-parse", "--show-toplevel")).trimEnd());
    // Reject core.worktree overrides that move the root beyond its own checkout.
    for (let dir = here; ; dir = dirname(dir)) {
      const marker = await lstat(join(dir, ".git")).catch(() => undefined);
      if (marker) {
        if (dir !== root || !(marker.isFile() || marker.isDirectory())) return;
        break;
      }
      if (dir === root || dirname(dir) === dir) return;
    }
    // Even a stat can run a configured clean/process filter on working-tree bytes.
    const keys = await git("config", "--name-only", "--null", "--list");
    if (keys.split("\0").some(k => /^filter\..*\.(clean|process)$/.test(k))) return;
    const out = await git(`--work-tree=${root}`, "diff", "--stat", "--stat-count=1", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--ignore-submodules=all", "--", ".");
    if (!out.trim()) return { files: 0, added: 0, deleted: 0 };
    const totals = /^(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?$/.exec(out.trimEnd().split("\n").at(-1)!.trim());
    if (totals) return { files: Number(totals[1]), added: Number(totals[2] ?? 0), deleted: Number(totals[3] ?? 0) };
  } catch { /* A non-checkout, timeout or unavailable Git leaves the card unchanged. */ }
}
