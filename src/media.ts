import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { mediaName, type Preview } from "./deck";

const types: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".html": "text/html; charset=utf-8",
};
const limit = 10 * 1024 * 1024;
const outside = (root: string, path: string) => {
  const r = relative(root, path);
  return r === ".." || r.startsWith(".." + sep) || isAbsolute(r);
};
function protectedPath(path: string, home: string) {
  // Use case-insensitive comparisons for macOS volumes, including spelling aliases of HOME.
  const p = path.toLowerCase(),
    h = home.toLowerCase();
  return (
    basename(p).startsWith(".env") ||
    (!outside(h, p) &&
      relative(h, dirname(p))
        .split(sep)
        .some((s) => s.startsWith(".") && s !== ".."))
  );
}
function mediaDir(dir: string) {
  const path = join(realpathSync(dir), "media");
  if (!lstatSync(path).isDirectory()) throw Error("invalid media directory");
  return path;
}
// Read the verified inode, not a reopened pathname. Refuse special files and hard-link aliases.
function bytes(path: string, remaining = limit) {
  const expected = lstatSync(path);
  if (!expected.isFile() || expected.nlink !== 1) throw Error("path");
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const st = fstatSync(fd);
    if (
      !st.isFile() ||
      st.dev !== expected.dev ||
      st.ino !== expected.ino ||
      st.nlink !== 1 ||
      realpathSync(path) !== path
    )
      throw Error("path");
    if (st.size > limit) throw Error("size");
    if (st.size > remaining) throw Error("total");
    const data = Buffer.alloc(st.size);
    let at = 0;
    while (at < data.length) {
      const n = readSync(fd, data, at, data.length - at, at);
      if (!n) throw Error("changed");
      at += n;
    }
    const end = fstatSync(fd);
    if (end.size !== st.size || end.ctimeMs !== st.ctimeMs)
      throw Error("changed");
    return data;
  } finally {
    closeSync(fd);
  }
}
type CopyRequest = {
  cwd: string;
  source: string;
  stem: string;
  remaining: number;
};
type CopyResult = {
  preview: Exclude<Preview, { pending: true }>;
  size: number;
};
function workspace(cwd: string) {
  const here = realpathSync(cwd);
  const git = spawnSync("git", ["-C", here, "rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    timeout: 500,
    killSignal: "SIGKILL",
    env: {
      PATH: process.env.PATH,
      HOME: homedir(),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
    },
  });
  if (git.status !== 0) return here;
  const root = realpathSync(git.stdout.trimEnd());
  // A core.worktree override must not widen a checkout beyond its own .git marker.
  if (outside(root, here)) return here;
  for (let at = here; ; at = dirname(at)) {
    if (lstatSync(join(at, ".git"), { throwIfNoEntry: false }))
      return at === root ? root : here;
    if (at === root) return here;
  }
}
// Runs only in the disposable copy subprocess, never in the hook or HTTP loop.
export function copyPreview(
  dir: string,
  { cwd, source, stem, remaining }: CopyRequest,
): CopyResult {
  try {
    if (
      !isAbsolute(cwd) ||
      source.split(sep).includes("..") ||
      /^\w+:\/\//.test(source)
    )
      throw Error("path");
    const absolute = resolve(cwd, source),
      home = realpathSync(homedir());
    if (protectedPath(absolute, homedir()) || protectedPath(absolute, home))
      throw Error("path");
    const path = realpathSync(absolute),
      ext = extname(path).toLowerCase();
    if (protectedPath(path, home)) throw Error("path");
    if (outside(workspace(cwd), path)) throw Error("outside");
    if (!Object.hasOwn(types, ext) || extname(source).toLowerCase() !== ext)
      throw Error("type");
    const data = bytes(path, remaining);
    const file = stem + ext;
    if (!mediaName.test(file)) throw Error("path");
    writeFileSync(join(mediaDir(dir), stem + ".part"), data, {
      flag: "wx",
      mode: 0o600,
    });
    return { preview: { file }, size: data.length };
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    return {
      size: 0,
      preview: {
        error:
          message === "outside" ||
          message === "path" ||
          message === "type" ||
          message === "size" ||
          message === "total"
            ? message
            : "missing",
      },
    };
  }
}
export async function snapshot(
  dir: string,
  job: CopyRequest,
): Promise<CopyResult> {
  let part: string | undefined;
  try {
    mkdirSync(join(dir, "media"), { recursive: true, mode: 0o700 });
    const media = mediaDir(dir);
    part = join(media, job.stem + ".part");
    rmSync(part, { force: true }); // A server restart may leave this job's staging file.
    const processCopy = Bun.spawn([process.execPath, "preview-copy"], {
      stdin: new Blob([JSON.stringify(job)]),
      stdout: "pipe",
      stderr: "ignore",
      env: { ...process.env, AFEED_DATA_DIR: dir },
      timeout: 2000,
      killSignal: "SIGKILL",
    });
    const [exit, output] = await Promise.all([
      processCopy.exited,
      new Response(processCopy.stdout).text(),
    ]);
    if (processCopy.signalCode === "SIGKILL")
      return { preview: { error: "timeout" }, size: 0 };
    if (exit !== 0) throw Error();
    const result: CopyResult = JSON.parse(output);
    if ("file" in result.preview) {
      if (
        !mediaName.test(result.preview.file) ||
        !result.preview.file.startsWith(job.stem + ".")
      )
        throw Error();
      renameSync(part, join(media, result.preview.file));
    }
    return result;
  } catch {
    return { preview: { error: "missing" }, size: 0 };
  } finally {
    if (part) rmSync(part, { force: true });
  }
}
export function mediaResponse(dir: string, file: string) {
  if (mediaName.test(file))
    try {
      const ext = extname(file),
        path = join(mediaDir(dir), file);
      const csp =
        ext === ".html"
          ? "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:;"
          : "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:;";
      return new Response(bytes(path), {
        headers: {
          "Content-Type": types[ext],
          "Content-Security-Policy":
            csp +
            " base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "Cross-Origin-Resource-Policy": "same-origin",
        },
      });
    } catch {
      /* never serve a substitute or an original file */
    }
  return new Response(null, { status: 404 });
}
