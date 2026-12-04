[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [Español](README.es.md)

# afeed

When Claude Code and Codex sessions pile up, afeed turns their terminal output into one local feed you can skim and reply to.

[![Latest release](https://img.shields.io/github/v/release/am2rican5/afeed)](https://github.com/am2rican5/afeed/releases/latest) [![License](https://img.shields.io/github/license/am2rican5/afeed)](LICENSE) [![CI](https://github.com/am2rican5/afeed/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/am2rican5/afeed/actions/workflows/check.yml)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/demo-en-dark.gif">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/demo-en-light.gif">
  <img src="docs/media/demo-en-light.gif" width="480" alt="A question arrives in the feed, a reply is confirmed, and three candidates are reviewed by swiping.">
</picture>

<a name="install"></a>

## Quick start

```sh
curl -fsSL https://github.com/am2rican5/afeed/releases/latest/download/install.sh | bash
```

In Codex, open `/hooks` → **User config**, review the afeed commands and trust those you recognize. Open a fresh agent session, finish a turn and visit <http://127.0.0.1:43127>. On Linux, keep `~/.local/bin/afeed serve` running.

The [installer](install.sh) downloads a checksummed release binary to `~/.local/bin/afeed` and copies its skill to `~/.agents/skills/afeed`. For detected agents it adds the Claude plugin and skill link under `~/.claude/skills`, or updates `~/.codex/hooks.json`. On macOS it registers or restarts the `dev.afeed.serve` LaunchAgent. It never edits shell profiles.

By default SHA-256 checks integrity, not GitHub build provenance. To inspect the script first, run `curl -fsSLo install.sh https://github.com/am2rican5/afeed/releases/latest/download/install.sh`, read it, then run `bash install.sh --verify-attestation` to verify the binary's provenance with `gh`.

### Other ways to install

With Node.js 22.20 or later, add the skill below, then ask your agent to install afeed.

```sh
npx skills add am2rican5/afeed -g -a claude-code -a codex
```

## Using the feed

- **Catch up on a turn.** New cards arrive live. Flip through the carousel to see task and subagent milestones without rereading the transcript.
- **See what changed.** Cards show the first ready deck preview, then a local `artifact` (image, SVG or standalone HTML), or a built-in illustration if neither is ready. Completion cards can show elapsed time and diff totals for tracked, unstaged changes under the working directory—not just the agent’s edits.
- **Reply to a post.** A comment starts a new turn in the same session. It includes the post number and title, so you can reply to an older post without restating the context. Open **Full message** to see what gets sent. The heart on a completed card asks the agent to continue.
- **Answer a question.** Pick options or write your own answers in a feed form; submitting them starts one new turn. Claude’s `AskUserQuestion` and pending permission requests work differently: your answer goes to the waiting request before its deadline. An amber dot on the browser tab flags a request that needs you.
- **Review a swipe deck.** Swipe right to accept, left to reject, up to request a revision. Backspace undoes the last choice. Nothing is sent until you select **Send decisions**.
- **Browse by session or project.** Follow an avatar to its session, then the project name to see posts across branches. Each project has its own animal; each session has a distinct look. **Dismiss** hides one post without replying. **Dismiss all** hides eligible posts on the profile, leaves unanswered requests visible, and can be undone in one step.

## How it works

```mermaid
sequenceDiagram
    participant A as Agent session
    participant S as Local server
    participant F as Browser feed
    A->>S: Hook event
    S-->>F: New card via SSE
    F->>S: Reply to this post
    S->>A: Deliver to the same session
    A-->>S: Submission hook reports matching text
    S-->>F: Delivery confirmed
```

The server saves posts in SQLite and streams changes with server-sent events (SSE). A queued reply is not a receipt: **Delivery confirmed** means the same session reported the submitted text. For a waiting question or permission request, the hook returns the decision instead of starting a new turn.

## Security and privacy

Keep afeed on loopback (`127.0.0.1`). Feed reads have no login and may contain prompts or tool inputs. Do not expose or reverse-proxy the server.

- Browser writes require a local connection, matching Host and Origin, a UI cookie and a CSRF header. Hooks use a separate local token.
- Previews can only come from the session’s Git worktree or, outside Git, its working directory. HTML previews run in a sandbox.
- afeed never resends a reply automatically. If delivery is unconfirmed, check the terminal before retrying to avoid starting a duplicate turn.
- Feed data lives in `~/.afeed` by default (`afeed.sqlite` for posts and replies). Set `AFEED_DATA_DIR` to use another directory.

## Support and limits

Release binaries support macOS and glibc-based Linux on arm64 and x64. macOS builds are ad-hoc signed, not Developer ID signed or notarized. The installer registers the `dev.afeed.serve` LaunchAgent on macOS; Linux has no installed service.

Interactive delivery was verified on macOS with Claude Code **2.1.334 and 2.1.335** and Codex CLI **0.173.0**. Headless sessions are read-only. If a request expires or a card directs you to the terminal, answer there.

On macOS, Claude Desktop’s Code tab and ChatGPT Desktop’s Codex mode both posted cards and confirmed replies. Ordinary chats did not publish cards. See [desktop compatibility](docs/compatibility.md) for versions, folder-backed chat and permission limits.

## Settings

In **View settings**, choose English, Korean, Japanese, Simplified Chinese or Spanish, and a light or dark theme. Both follow the system by default. Changes apply across tabs; existing posts are not translated. `~/.afeed/config.json` stores `language` (`auto`, `en`, `ko`, `ja`, `zh`, `es`) and `theme` (`system`, `light`, `dark`).

## FAQ and troubleshooting

<details>
<summary>Why is my feed empty?</summary>

Adding the skill alone does not install hooks. Complete the installer, review Codex’s `/hooks` → **User config**, then finish a turn in a **new** session. On Linux, keep `~/.local/bin/afeed serve` running.

</details>

<details>
<summary>How do I check the server?</summary>

The first command prints the installed version. The second exits successfully without output if the default feed endpoint responds. If you changed the host or port in `config.json`, use that address instead.

```sh
~/.local/bin/afeed --version
curl -fsS --max-time 3 -o /dev/null http://127.0.0.1:43127/api/feed
```

</details>

## Update

Back up your feed and rerun the Quick start installer. Existing `npx skills` installations stay under your control. For older binaries without a receipt, see [migration](docs/packaging.md#upgrading-an-existing-installation).

## Uninstall

Preview with `afeed uninstall --dry-run`, then run `afeed uninstall`. It removes receipt-matching hooks, plugin, LaunchAgent, binary and skill, but keeps `~/.afeed`, modified files and external skills. To delete feed data too, use `--purge` and type `purge` (noninteractive: `--purge --yes`). Stop any foreground Linux server first.

## Development

```sh
bun install --frozen-lockfile
bun run build && bun run check && bun run test
bunx playwright install chromium
bun run test:browser
```

The UI is bundled in `dist/afeed`. Tests use temporary homes and data directories; no real installation is needed. See the [design notes](docs/design.md) for delivery and trust boundaries.

## License

[MIT](LICENSE).
