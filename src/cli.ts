import { releaseVersion } from "./version";
import { dataDir } from "./settings";
import { hook } from "./hook";
import { serve } from "./server";
import { guardPurge, install } from "./install";
import { checkedHome } from "./install-safety";
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";
import { copyPreview } from "./media";
const [command, provider, event] = process.argv.slice(2);
try {
  switch (command) {
    case "--version":
      console.log(releaseVersion);
      break;
    case "preview-copy":
      console.log(JSON.stringify(copyPreview(dataDir(),JSON.parse(await Bun.stdin.text()))));
      break;
    case "hook":
      await hook(provider, event);
      break;
    case "serve":
      process.umask(0o077);
      serve(dataDir());
      break;
    case "install": {
      const home = checkedHome();
      const { values } = parseArgs({ args: process.argv.slice(3), options: {
        agents: { type: "string" }, "no-skill": { type: "boolean" }, "dry-run": { type: "boolean" },
      } });
      const exe = values["dry-run"] && process.env.AFEED_RELEASE_PREVIEW === "1"
        ? join(realpathSync(home), ".local/bin/afeed") : process.execPath;
      install(dataDir(), exe, false, { agents: values.agents, skill: !values["no-skill"], dryRun: values["dry-run"] });
      break;
    }
    case "uninstall": {
      const home = checkedHome();
      const { values } = parseArgs({ args: process.argv.slice(3), options: {
        purge: { type: "boolean" }, yes: { type: "boolean" }, "dry-run": { type: "boolean" },
      } });
      const dir = dataDir();
      if (values.purge) {
        guardPurge(home, dir);
        if (!values["dry-run"]) {
          if (process.stdin.isTTY) {
            const rl = createInterface({ input: process.stdin, output: process.stderr });
            try {
              if (await rl.question(`Delete feed data at ${dir}? Type purge: `) !== "purge")
                throw Error("Purge cancelled; nothing changed.");
            } finally { rl.close(); }
          } else if (!values.yes) throw Error("Noninteractive purge requires --yes; nothing changed.");
        }
      }
      install(dir, process.execPath, true, { purge: values.purge, dryRun: values["dry-run"] });
      break;
    }
    default:
      console.error(
        "Usage: afeed --version | serve | hook <claude|codex> <Event> | install [--agents auto|claude,codex] [--no-skill] [--dry-run] | uninstall [--dry-run] [--purge [--yes]]",
      );
      process.exitCode = command === "--help" ? 0 : 2;
  }
} catch (e) {
  if (command !== "hook") {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
