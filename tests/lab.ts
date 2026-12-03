import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import type { Feed, Provider } from "../src/event";

export async function sandbox(
  config: { waitMs?: number; confirmMs?: number; host?: string; language?: string } = {},
) {
  const home = mkdtempSync(join(tmpdir(), "afeed-test-")),
    dir = join(home, ".afeed");
  mkdirSync(dir);
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  if (!address || typeof address === "string") throw Error();
  const port = address.port;
  const closed = once(socket, "close");
  socket.close();
  await closed;
  writeFileSync(join(dir, "config.json"), JSON.stringify({ port, ...config }));
  const url = `http://127.0.0.1:${port}`,
    env = { ...process.env, HOME: home, AFEED_DATA_DIR: dir },
    exe = resolve("dist/afeed");
  let processHandle: ChildProcess | undefined;
  function run(args: string[], input?: string) {
    return spawnSync(exe, args, {
      env,
      input,
      encoding: "utf8",
      timeout: 4000,
    });
  }
  async function start(extraEnv: NodeJS.ProcessEnv = {}) {
    processHandle = spawn(exe, ["serve"], {
      env: {...env,...extraEnv},
      stdio: ["ignore", "pipe", "pipe"],
    });
    await Promise.race([
      once(processHandle.stdout!, "data"),
      once(processHandle, "exit").then(([code, signal]) => {
        throw Error(`server exited ${signal ?? code}`);
      }),
    ]);
  }
  async function stop() {
    if (
      processHandle &&
      processHandle.exitCode === null &&
      processHandle.signalCode === null
    ) {
      const done = once(processHandle, "exit");
      processHandle.kill();
      await done;
    }
    processHandle = undefined;
  }
  function hook(
    p: Provider,
    event: string,
    override: Record<string, unknown> = {},
  ) {
    const input = JSON.parse(
      readFileSync(`fixtures/${p}/${event}.json`, "utf8"),
    );
    return run(
      ["hook", p, event],
      JSON.stringify({ ...input, cwd: home, ...override }),
    );
  }
  async function feed(): Promise<Feed> {
    return (await fetch(url + "/api/feed")).json();
  }
  async function uiHeaders() {
    const r = await fetch(url + "/api/feed");
    return {
      "Content-Type": "application/json",
      Origin: url,
      Cookie: r.headers.getSetCookie()[0].split(";")[0],
      "X-Afeed-Csrf": (await r.json()).csrf as string,
    };
  }
  async function waitHook(provider: Provider, event: string, input: object) {
    const proc = spawn(exe, ["hook", provider, event], {
      env,
      stdio: ["pipe", "pipe", "inherit"],
    });
    proc.stdin.end(
      JSON.stringify({
        session_id: "<session>",
        hook_event_name: event,
        cwd: home,
        ...input,
      }),
    );
    let result = "";
    for await (const chunk of proc.stdout.setEncoding("utf8")) result += chunk;
    return result;
  }
  async function dispose() {
    await stop();
    rmSync(home, { recursive: true, force: true });
  }
  return {
    home,
    dir,
    url,
    exe,
    run,
    start,
    stop,
    hook,
    feed,
    dispose,
    uiHeaders,
    waitHook,
  };
}
