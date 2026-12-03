import { releaseVersion } from "./version";
import { dataDir } from "./settings";
import { hook } from "./hook";
import { serve } from "./server";
import { install } from "./install";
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
    case "install":
    case "uninstall":
      install(dataDir(), process.execPath, command === "uninstall");
      break;
    default:
      console.error(
        "Usage: afeed --version | serve | hook <claude|codex> <Event> | install | uninstall",
      );
      process.exitCode = command === "--help" ? 0 : 2;
  }
} catch (e) {
  if (command !== "hook") {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
