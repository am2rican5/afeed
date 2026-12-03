// The installer binds this module to its own private data directory.
const dir = __AFEED_DATA_DIRECTORY__;

export function register(on) {
  let turn = null,
    generation = 0,
    timer;
  on("turn.start", ($, e, next) => {
    if (!e.agentId) {
      turn = e.turnId;
      generation++;
    }
    return next(e);
  });
  on("turn.complete", ($, e, next) => {
    if (!e.agentId && turn === e.turnId) {
      turn = null;
      generation++;
    }
    return next(e);
  });
  on("session.end", ($, e, next) => {
    generation++;
    timer?.cancel();
    return next(e);
  });
  on("session.start", async ($, e, next) => {
    timer?.cancel();
    generation++;
    turn = null;
    const session = await $.session.id();
    let polling = false;
    timer = $.clock.every(1000, async () => {
      if (turn !== null || polling) return;
      polling = true;
      const epoch = generation;
      try {
        const cfg = JSON.parse(
          (await $.fs.read(dir + "/config.json").catch(() => "{}")) || "{}",
        );
        const port = cfg.port ?? 43127;
        if (!Number.isInteger(port) || port < 1 || port > 65535) return;
        const host =
          cfg.host === "::" || cfg.host === "::1" ? "[::1]" : "127.0.0.1";
        const token = (await $.fs.read(dir + "/token")).trim();
        const call = (route, body) =>
          $.http.fetch("http://" + host + ":" + port + "/api/" + route, {
            method: "POST",
            headers: {
              Authorization: "Bearer " + token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(body),
          });
        if (
          epoch !== generation ||
          (await $.prompt.read())?.text ||
          session !== (await $.session.id())
        )
          return;
        const response = await call("claim", { session });
        if (response.status !== 200) return;
        const { id, text } = JSON.parse(response.text);
        let ok = false;
        try {
          if (
            session === (await $.session.id()) &&
            !(await $.prompt.read())?.text &&
            epoch === generation &&
            turn === null
          ) {
            const result = await $.prompt.submit({ text });
            ok = !result?.drop;
          }
        } finally {
          await call("ack", { session, id, ok });
        }
      } catch {
        /* Losing a claim or acknowledgement must not resubmit it. */
      } finally {
        polling = false;
      }
    });
    return next(e);
  });
}
