import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { spawnSync } from "node:child_process";
import mod from "./claude-mod.js" with { type: "text" };
import { parse as parsePlist } from "plist";
import {
  findNodeAtLocation,
  getNodeValue,
  parseTree,
  type Node,
} from "jsonc-parser";
import { events } from "./event";
import { initToken, settings } from "./settings";
import { releaseVersion } from "./version";

const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
function group(
  provider: keyof typeof events,
  event: string,
  exe: string,
  dir: string,
  waitSeconds: number,
) {
  return {
    ...(event === "PreToolUse" ? { matcher: "AskUserQuestion" } : {}),
    hooks: [
      {
        type: "command",
        command: `AFEED_DATA_DIR=${quote(dir)} ${quote(exe)} hook ${provider} ${event}`,
        timeout:
          event === "PreToolUse" || event === "PermissionRequest"
            ? waitSeconds
            : 3,
        ...(event === "PostToolUse" ? { async: true } : {}),
      },
    ],
  };
}
export function plugin(
  exe: string,
  dir: string,
  // Numbers reconstruct the three pre-release manifest formats for old receipts.
  version: string | 1 | 2 | 3 = releaseVersion,
  waitSeconds = settings(dir).gateTimeoutSeconds,
) {
  const phase = typeof version === "number" ? version : 3;
  return new Map([
    [
      ".claude-plugin/plugin.json",
      JSON.stringify({
        name: typeof version === "number" ? "afeed" : "afeed-hooks",
        version: typeof version === "number" ? `0.${phase}.0` : version,
        description: phase === 1
          ? "Local read-only session feed"
          : "Local interactive session feed",
        author: { name: "afeed" },
      }),
    ],
    [
      "hooks/hooks.json",
      JSON.stringify({
        ...(phase !== 1 && { modules: ["./register.js"] }),
        hooks: Object.fromEntries(
          events.claude
            .filter(
              (e) =>
                (phase === 3 || (e !== "TaskCompleted" && e !== "SubagentStop")) &&
                (phase !== 1 || (e !== "PermissionRequest" && e !== "PreToolUse")),
            )
            .map((e) => [e, [group("claude", e, exe, dir, waitSeconds)]]),
        ),
      }),
    ],
    ...(phase !== 1
      ? [
          [
            "hooks/register.js",
            mod.replace("__AFEED_DATA_DIRECTORY__", () => JSON.stringify(dir)),
          ] as [string, string],
        ]
      : []),
  ]);
}
function read(path: string, fallback: string) {
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (!st) return fallback;
  if (!st.isFile()) throw Error(`Expected regular file: ${path}`);
  return readFileSync(path, "utf8");
}
function save(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${crypto.randomUUID()}.tmp`;
  writeFileSync(temp, text, {
    flag: "wx",
    mode: lstatSync(path, { throwIfNoEntry: false })?.mode ?? 0o600,
  });
  renameSync(temp, path);
}
function tree(text: string) {
  JSON.parse(text); // Reject invalid JSON instead of repairing someone else's file.
  const root = parseTree(text);
  if (root?.type !== "object") throw Error("hooks.json: expected object");
  return root;
}
function append(text: string, node: Node, item: string) {
  const last = node.children?.at(-1),
    offset = last ? last.offset + last.length : node.offset + 1;
  return text.slice(0, offset) + (last ? "," : "") + item + text.slice(offset);
}
function remove(text: string, node: Node) {
  const siblings = node.parent!.children!,
    i = siblings.indexOf(node),
    prev = siblings[i - 1],
    next = siblings[i + 1];
  const end = node.offset + node.length;
  const comma = prev
    ? text.lastIndexOf(",", node.offset - 1)
    : next
      ? text.indexOf(",", end)
      : -1;
  if (comma < 0) return text.slice(0, node.offset) + text.slice(end);
  if (prev)
    return (
      text.slice(0, comma) +
      text.slice(comma + 1, node.offset) +
      text.slice(end)
    );
  return (
    text.slice(0, node.offset) + text.slice(end, comma) + text.slice(comma + 1)
  );
}
interface Receipt {
  exe: string;
  createdFile: boolean;
  createdHooks: boolean;
  createdEvents: string[];
  waitSeconds?: number;
  pluginDir?: "afeed-hooks";
  pluginVersion?: string;
  agentPlist?: string;
}
// Old receipts stored the executable and timeout, not file hashes. Reconstruct
// each complete historical payload; never follow a skill or a child symlink.
function matchesPlugin(root: string, files: Map<string, string>) {
  function matches(dir: string, prefix: string): boolean {
    const names = new Set([...files.keys()].filter(f => f.startsWith(prefix))
      .map(f => f.slice(prefix.length).split("/")[0]));
    const entries = readdirSync(dir, { withFileTypes: true });
    return entries.length === names.size && entries.every(entry => {
      if (!names.has(entry.name)) return false;
      const key = prefix + entry.name, path = join(dir, entry.name);
      return files.has(key)
        ? entry.isFile() && readFileSync(path, "utf8") === files.get(key)
        : entry.isDirectory() && matches(path, key + "/");
    });
  }
  return matches(root, "");
}
const label = "dev.afeed.serve";
const xml = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
function plist(exe: string, dir: string) {
  const codex = Bun.which("codex");
  const path = [
    ...(codex ? [dirname(codex)] : []),
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ].join(":");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(exe)}</string><string>serve</string></array>
<key>EnvironmentVariables</key><dict><key>AFEED_DATA_DIR</key><string>${xml(dir)}</string><key>PATH</key><string>${xml(path)}</string></dict>
<key>KeepAlive</key><true/><key>RunAtLoad</key><true/>
<key>StandardErrorPath</key><string>${xml(join(dir, "serve.log"))}</string>
<key>StandardOutPath</key><string>${xml(join(dir, "serve.log"))}</string>
</dict></plist>\n`;
}
function ownsAgent(file: string, exe: string, dir: string, receipt?: Receipt) {
  try {
    const body = read(file, ""),
      job = parsePlist(body);
    if (
      !job ||
      typeof job !== "object" ||
      !("Label" in job) ||
      job.Label !== label
    )
      return false;
    if (receipt?.agentPlist === body) return true;
    const env = job.EnvironmentVariables;
    return (
      isDeepStrictEqual(job.ProgramArguments, [exe, "serve"]) &&
      job.KeepAlive === true &&
      Object.keys(job).every((k) =>
        [
          "Label",
          "ProgramArguments",
          "EnvironmentVariables",
          "KeepAlive",
          "RunAtLoad",
          "StandardErrorPath",
          "StandardOutPath",
          "WorkingDirectory",
        ].includes(k),
      ) &&
      !!env &&
      typeof env === "object" &&
      "AFEED_DATA_DIR" in env &&
      env.AFEED_DATA_DIR === dir &&
      Object.keys(env).every((k) => k === "AFEED_DATA_DIR" || k === "PATH")
    );
  } catch {
    return false;
  }
}
function launchctl(...args: string[]) {
  // Exercise plist generation without touching the logged-in user's launchd domain.
  if (process.env.AFEED_SKIP_LAUNCHCTL === "1") return false;
  const r = spawnSync("/bin/launchctl", args, { encoding: "utf8" });
  if ((args[0] === "bootout" || args[0] === "print") &&
      (r.status === 3 || r.status === 113)) return false;
  if (r.status !== 0)
    throw r.error ?? Error(r.stderr.trim() || `launchctl ${args[0]}: ${r.status}`);
  return true;
}
export function install(
  dir: string,
  exe: string,
  uninstall: boolean,
  {
    home = homedir(),
    mac = process.platform === "darwin",
    control = launchctl,
    sleep = Bun.sleepSync,
  } = {},
) {
  const target = join(home, ".codex", "hooks.json"),
    root = join(home, ".claude", "skills", "afeed-hooks"),
    legacy = join(home, ".claude", "skills", "afeed"),
    receipt = join(dir, "install.json");
  const saved: Receipt | undefined =
    JSON.parse(read(receipt, "null")) ?? undefined;
  if (uninstall && !saved) {
    console.log("afeed is not installed.");
    return;
  }
  if (saved && saved.exe !== exe && !uninstall)
    throw Error(
      "Installed binary path changed. Uninstall before reinstalling.",
    );
  const waitSeconds = settings(dir).gateTimeoutSeconds;
  const templates = plugin(saved?.exe ?? exe, dir, releaseVersion, waitSeconds);
  const priorTimeout = saved?.waitSeconds ?? 610;
  const previous = saved?.pluginVersion
    ? [plugin(saved.exe, dir, saved.pluginVersion, priorTimeout)]
    : saved
    ? ([1, 2, 3] as const).map(phase => plugin(saved.exe, dir, phase, priorTimeout))
    : [];
  const agentFile = join(home, "Library", "LaunchAgents", label + ".plist");
  const agentExists = mac && !!lstatSync(agentFile, { throwIfNoEntry: false });
  const manageAgent =
    mac &&
    (!agentExists || ownsAgent(agentFile, saved?.exe ?? exe, dir, saved));
  if (mac && !manageAgent)
    console.warn(
      `LaunchAgent unchanged: label or job does not match afeed ownership: ${agentFile}`,
    );
  const domain = `gui/${process.getuid?.()}`;
  const original = read(target, "{}"),
    existed = existsSync(target);
  let text = original;
  const state: Receipt = saved ?? {
    exe,
    createdFile: !existed,
    createdHooks: false,
    createdEvents: [] as string[],
  };
  const pluginStat = lstatSync(root, { throwIfNoEntry: false });
  if (pluginStat && (!saved?.pluginDir || !pluginStat.isDirectory()))
    throw Error(`Existing plugin not owned by afeed: ${root}`);
  for (const sub of [".claude-plugin", "hooks"]) {
    const st = lstatSync(join(root, sub), { throwIfNoEntry: false });
    if (st && !st.isDirectory()) throw Error(`Not a plugin directory: ${join(root, sub)}`);
  }
  for (const [file, body] of templates) {
    const installed = read(join(root, file), body);
    if (installed !== body && !previous.some(template => installed === template.get(file)))
      throw Error(`Modified plugin; leaving it intact: ${file}`);
  }
  for (const event of events.codex) {
    const expected = group("codex", event, state.exe, dir, waitSeconds);
    const prior =
      saved && group("codex", event, state.exe, dir, saved.waitSeconds ?? 610);
    const obj = tree(text),
      hooks = findNodeAtLocation(obj, ["hooks"]),
      arr = findNodeAtLocation(obj, ["hooks", event]);
    if ((hooks && hooks.type !== "object") || (arr && arr.type !== "array"))
      throw Error(`hooks.json: invalid ${event} configuration`);
    const matches =
      arr?.children?.filter(
        (n) =>
          isDeepStrictEqual(getNodeValue(n), expected) ||
          (!!prior && isDeepStrictEqual(getNodeValue(n), prior)),
      ) ?? [];
    if (matches.length > 1 || (matches.length && !saved))
      throw Error(`Ambiguous existing ${event} hook`);
    if (uninstall) {
      if (matches.length) text = remove(text, matches[0]);
      const empty = findNodeAtLocation(tree(text), ["hooks", event]);
      if (
        state.createdEvents.includes(event) &&
        empty &&
        !empty.children?.length
      )
        text = remove(text, empty.parent!);
    } else if (
      matches.length &&
      !isDeepStrictEqual(getNodeValue(matches[0]), expected)
    ) {
      const n = matches[0];
      text =
        text.slice(0, n.offset) +
        JSON.stringify(expected) +
        text.slice(n.offset + n.length);
    } else if (!matches.length) {
      const g = JSON.stringify(expected);
      if (arr) text = append(text, arr, g);
      else {
        const prop = `${JSON.stringify(event)}:[${g}]`;
        text = hooks
          ? append(text, hooks, prop)
          : append(text, obj, `"hooks":{${prop}}`);
        if (!hooks) state.createdHooks = true;
        if (!state.createdEvents.includes(event))
          state.createdEvents.push(event);
      }
    }
  }
  if (saved && !saved.pluginDir) {
    const st = lstatSync(legacy, { throwIfNoEntry: false });
    if (st?.isDirectory() && previous.some(files => matchesPlugin(legacy, files))) {
      renameSync(legacy, root);
    } else if (st) {
      console.warn(`Legacy path does not match the install receipt; leaving it intact: ${legacy}`);
    }
  }
  if (uninstall) {
    if (manageAgent && agentExists) {
      control("bootout", `${domain}/${label}`);
      unlinkSync(agentFile);
    }
    const hooks = findNodeAtLocation(tree(text), ["hooks"]);
    if (state.createdHooks && hooks && !hooks.children?.length)
      text = remove(text, hooks.parent!);
    if (state.createdFile && existed && text === "{}") unlinkSync(target);
    else if (text !== original) save(target, text);
    for (const file of templates.keys())
      if (existsSync(join(root, file))) unlinkSync(join(root, file));
    for (const path of ["hooks", ".claude-plugin", ""])
      try {
        rmdirSync(join(root, path));
      } catch (e) {
        if (
          !["ENOENT", "ENOTEMPTY"].includes(
            (e as NodeJS.ErrnoException).code ?? "",
          )
        )
          throw e;
      }
    unlinkSync(receipt);
    console.log("afeed hooks removed. Local feed data retained.");
  } else {
    initToken(dir);
    const agentBody = manageAgent ? plist(exe, dir) : undefined;
    state.waitSeconds = waitSeconds;
    state.pluginDir = "afeed-hooks";
    state.pluginVersion = releaseVersion;
    if (agentBody) state.agentPlist = agentBody;
    save(receipt, JSON.stringify(state));
    for (const [file, body] of templates)
      if (read(join(root, file), "") !== body) save(join(root, file), body);
    if (text !== original) save(target, text);
    if (agentBody) {
      const service = `${domain}/${label}`;
      save(agentFile, agentBody);
      try {
        if (agentExists) {
          control("bootout", service);
          for (let i = 0; control("print", service); i++) {
            if (i === 30) throw Error(`Timed out waiting for ${service} to unload`);
            sleep(100);
          }
        }
        try {
          control("bootstrap", domain, agentFile);
        } catch {
          sleep(500);
          control("bootstrap", domain, agentFile);
        }
      } catch (err) {
        throw Error(`${err instanceof Error ? err.message : err}\nManual recovery after unload: launchctl bootstrap ${domain} ${quote(agentFile)}`);
      }
    }
    console.log(
      `Claude: ${root}\nCodex: /hooks → User config (${target}) → review and trust the afeed hooks. Open new Claude Code and Codex sessions.${manageAgent ? "\nLaunchAgent: " + agentFile + (process.env.AFEED_SKIP_LAUNCHCTL === "1" ? " (launchctl skipped)" : "") : mac ? "" : "\nNo Linux service installed. Start manually: afeed serve"}`,
    );
  }
}
