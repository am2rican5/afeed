---
name: afeed
description: Install or update afeed, open its local Claude Code and Codex session feed, check its status, or uninstall its hooks.
---

## Install or update

Explain the changes first: the installer replaces its binary at `~/.local/bin/afeed`, installs the release skill in `~/.agents/skills/afeed` unless externally managed, and configures detected agents. Claude gets a local plugin and skill link; Codex gets user hooks. macOS registers or restarts `dev.afeed.serve`; Linux has no managed service.

Run `scripts/install.sh` **relative to this SKILL.md**. Use `--version vX.Y.Z` for a pinned release, `--minimal` for binary only or `--dry-run` to preview. Relay any preservation warnings. For Codex, ask the user to review the afeed commands under `/hooks` → **User config** and trust those they recognize. Open fresh sessions afterward.

## Open or check the feed

The default feed is <http://127.0.0.1:43127>. If configured otherwise, use the host and port in `${AFEED_DATA_DIR:-$HOME/.afeed}/config.json`. For a status request, run `~/.local/bin/afeed --version` and check the HTTP response (`curl -fsS --max-time 3 -o /dev/null http://127.0.0.1:43127/api/feed` for the default). Report the binary version and server availability separately. To open a responding feed use `open` (macOS) or `xdg-open` (Linux) with the feed URL; if there is no desktop, give the user the URL. On Linux, start the server in a terminal with `~/.local/bin/afeed serve` and leave it running.

## Uninstall

Run `~/.local/bin/afeed uninstall` to remove receipt-matching hooks, plugin, LaunchAgent, skill and binary. External skills and feed data remain. Use `--dry-run` for a preview. Only request `--purge` if the user explicitly wants to delete feed data. On Linux, stop the foreground server with Ctrl-C.
