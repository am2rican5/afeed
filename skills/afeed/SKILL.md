---
name: afeed
description: Install or update afeed, open its local Claude Code and Codex session feed, check its status, or uninstall its hooks.
---

## Install or update

Before running anything, tell the user the installer replaces `~/.local/bin/afeed`, installs the Claude plugin at `~/.claude/skills/afeed-hooks`, updates `~/.codex/hooks.json`, and on macOS registers or restarts the `dev.afeed.serve` LaunchAgent. On Linux it installs no service.

Run `scripts/install.sh` **relative to this SKILL.md**, not the working repository. Use `--version vX.Y.Z` for a requested release (including prerelease tags), or `--minimal` if the user wants only the binary. Private releases need `gh` authenticated with read access. Relay installer output and errors. For a full install, ask the user to review and trust the afeed commands in Codex `/hooks` → **User config**, then open fresh Claude Code and Codex sessions. Trust is the user's decision.

## Open or check the feed

The default feed is <http://127.0.0.1:43127>. If configured otherwise, use the host and port in `${AFEED_DATA_DIR:-$HOME/.afeed}/config.json`. For a status request, run `~/.local/bin/afeed --version` and check the HTTP response (`curl -fsS --max-time 3 -o /dev/null http://127.0.0.1:43127/api/feed` for the default). Report the binary version and server availability separately. To open a responding feed use `open` (macOS) or `xdg-open` (Linux) with the feed URL; if there is no desktop, give the user the URL. On Linux, start the server in a terminal with `~/.local/bin/afeed serve` and leave it running.

## Uninstall

Run `~/.local/bin/afeed uninstall` to remove the managed hooks, plugin and macOS LaunchAgent. Feed data, binary and this skill remain. On Linux the user can stop the foreground server with Ctrl-C.
