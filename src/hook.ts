import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  rule,
  supported,
  type Envelope,
  type EventName,
  type Provider,
  type Question,
} from "./event";
import { dataDir, serverLanguage, settings } from "./settings";
import { dictionaries } from "./i18n";

function metadata(cwd: string, deadline: number) {
  const result = spawnSync(
    "git",
    ["-C", cwd, "rev-parse", "--show-toplevel", "--abbrev-ref", "HEAD"],
    {
      encoding: "utf8",
      timeout: Math.max(1, Math.min(120, deadline - Date.now())),
    },
  );
  const [root, branch] = result.stdout?.trim().split("\n") ?? [];
  return {
    project: root || cwd,
    branch: result.status === 0 ? branch || "" : "",
  };
}
// Hook stdin is always a pipe (even for a TUI). Inspect only our launch ancestry,
// never persist argv, and allow automation to identify itself explicitly.
function isHeadless(provider: Provider, deadline: number) {
  if (process.env.AFEED_HEADLESS !== undefined)
    return process.env.AFEED_HEADLESS === "1";
  let pid = process.ppid;
  for (let depth = 0; pid > 1 && depth < 6 && Date.now() < deadline; depth++) {
    const r = spawnSync(
      "/bin/ps",
      ["-ww", "-p", String(pid), "-o", "ppid=,command="],
      {
        encoding: "utf8",
        timeout: Math.max(1, Math.min(35, deadline - Date.now())),
      },
    );
    const m = r.stdout?.trim().match(/^(\d+)\s+(.*)$/);
    if (!m) break;
    const cmd = m[2];
    if (provider === "claude" && /(?:^|\/)claude(?:\s|$)/.test(cmd))
      return /(?:^|\s)(?:-p|--print)(?:\s|$)/.test(cmd);
    if (
      provider === "codex" &&
      /(?:^|\/)codex(?:\s|$)/.test(cmd) &&
      /\s(?:exec|e)(?:\s|$)/.test(cmd)
    )
      return true;
    pid = Number(m[1]);
  }
  return false;
}
export async function hook(p: string, name: string) {
  if (!supported(p, name)) return;
  try {
    const at = Date.now();
    const dir = dataDir(),
      cfg = settings(dir),
      gate = name === "PreToolUse" || name === "PermissionRequest";
    if (name === "SessionStart")
      console.log(JSON.stringify({
        hookSpecificOutput: { hookEventName: name, additionalContext: rule(serverLanguage(cfg.language)) },
      }));
    const deadline = gate ? at + cfg.waitMs : Infinity;
    const signal = gate
      ? AbortSignal.timeout(Math.max(0, deadline - Date.now()))
      : undefined;
    const input = JSON.parse(
      signal
        ? await new Response(
            Bun.stdin.stream().pipeThrough(new TransformStream(), { signal }),
          ).text()
        : await Bun.stdin.text(),
    );
    if (
      input?.hook_event_name !== name ||
      typeof input.session_id !== "string" ||
      !input.session_id
    )
      return;
    const cwd = typeof input.cwd === "string" ? input.cwd : process.cwd();
    const ask = name === "PreToolUse",
      permission = name === "PermissionRequest";
    // After AskUserQuestion's PreToolUse wait, the picker itself can raise
    // PermissionRequest. A second wait here would double the fallback deadline.
    if (p === "claude" && permission && input.tool_name === "AskUserQuestion")
      return;
    let questions: Question[] | undefined;
    if (ask) {
      if (
        input.tool_name !== "AskUserQuestion" ||
        !Array.isArray(input.tool_input?.questions) ||
        !input.tool_input.questions.length
      )
        return;
      questions = input.tool_input.questions.map(
        (
          q: {
            question: string;
            options: { label: string }[];
            multiSelect?: boolean;
          },
          i: number,
        ) => ({
          id: String(i),
          text: q.question,
          options: q.options.map((o) => o.label),
          multiple: q.multiSelect === true,
        }),
      );
      if (new Set(questions!.map((q) => q.text)).size !== questions!.length)
        return;
    }
    const milestone = name === "TaskCompleted" || name === "SubagentStop";
    const text = milestone
      ? (name === "TaskCompleted" ? input.task_subject : input.last_assistant_message)
      : name === "Stop" ? input.last_assistant_message
        : name === "StopFailure"
          ? input.error_details || input.error || input.last_assistant_message
          : name === "UserPromptSubmit"
            ? input.prompt
            : permission
              ? JSON.stringify(input.tool_input ?? null, null, 2)
              : "";
    const title = p === "claude" ? input.session_title : input.thread_name;
    const e: Envelope = {
      id: crypto.randomUUID(),
      at,
      provider: p,
      event: name as EventName,
      session: input.session_id,
      ...(typeof title === "string" && title.trim() && { sessionTitle: title.trim().replace(/\s+/g, " ").slice(0, 120) }),
      ...(name === "Stop" && { cwd }),
      ...metadata(cwd, deadline),
      headless:
        (name === "SessionStart" || ask || permission) &&
        isHeadless(p, deadline),
      ...(questions && { questions }),
      text: typeof text !== "string" ? "" : milestone ? text.trim().split(/\r?\n/, 1)[0].slice(0, 140) : text,
      tool:
        (name === "PostToolUse" || ask || permission) &&
        typeof input.tool_name === "string"
          ? input.tool_name
          : "",
    };
    const waiting = gate && !e.headless;
    const body = JSON.stringify(waiting ? { ...e, deadline } : e);
    try {
      const token = readFileSync(join(dir, "token"), "utf8").trim();
      if (waiting && Date.now() >= deadline) throw Error("expired");
      const res = await fetch(
        `${cfg.hookUrl}/api/${waiting ? "wait" : "events"}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body,
          redirect: "error",
          signal: signal ?? AbortSignal.timeout(850),
        },
      );
      if (res.ok) {
        if (waiting && res.status === 200) {
          const answer = await res.json();
          if (Date.now() >= deadline || signal?.aborted) return;
          if (ask && answer.answers)
            console.log(
              JSON.stringify({
                hookSpecificOutput: {
                  hookEventName: name,
                  permissionDecision: "allow",
                  updatedInput: {
                    ...input.tool_input,
                    answers: answer.answers,
                  },
                },
              }),
            );
          if (
            permission &&
            (answer.behavior === "allow" || answer.behavior === "deny")
          )
            console.log(
              JSON.stringify({
                hookSpecificOutput: {
                  hookEventName: name,
                  decision:
                    answer.behavior === "deny"
                      ? { behavior: "deny", message: dictionaries[serverLanguage(settings(dir).language)].deniedMessage }
                      : { behavior: "allow" },
                },
              }),
            );
        }
        return;
      }
    } catch {
      /* No server, missing token or lost acknowledgement: queue the same ID. */
    }
    const spool = join(dir, "spool");
    mkdirSync(spool, { recursive: true, mode: 0o700 });
    const path = join(spool, `${at}-${e.id}`);
    writeFileSync(`${path}.tmp`, body, { mode: 0o600, flag: "wx" });
    renameSync(`${path}.tmp`, `${path}.json`);
  } catch {
    /* An invalid input or unwritable disk must never interrupt a session. */
  }
}
