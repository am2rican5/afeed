# How afeed works

## From a terminal turn to a feed card

1. Claude Code and Codex run `afeed hook <provider> <event>`. `SessionStart` gives the agent the format for an optional `feed` block at the end of a turn. A `Stop` without a valid block still produces a card from the original text. Sessions are keyed by provider **and** session ID, not by project name.
2. The hook posts an event to the local `afeed serve` process. If the server is unavailable, the hook writes it to `spool/` under the data directory. The server drains the spool on startup and periodically thereafter. Replaying an event with the same ID does not create another post.
3. The server stores sessions, posts, replies and the read cursor in `afeed.sqlite`. Raw events expire after seven days; posts and replies remain. A React UI bundled in the executable loads the feed over HTTP and follows changes with server-sent events. Sequence numbers let a reconnecting browser catch up.

`identity(project, sessionKey)` in `src/identity.ts` maps the exact project path to its animal, hue and light/dark paper and title colors. The provider-qualified session key selects a repeating SVG pattern and a 32-bit avatar seed. Project headers pass an empty session key and omit the agent badge. This is a stable, client/server-safe presentation contract; do not normalize keys, reorder the tables, or substitute a runtime hash. Post kinds remain independent of identity.

Each species owns one immutable mirrored silhouette and its characteristic features (for example, upright ears, a mane, or paired eye patches). Session seeds vary the field, coat, markings, eyes, and occasional glasses, never the species geometry. A session displays its last reported provider title; without one, the provider-qualified key maps to a short, locale-independent two-word name. Display names are not route keys and need not be unique.

A card uses the first ready deck preview, then its optional `artifact` (a path to an existing image, SVG or standalone HTML file in the final `feed` block). Both use the same background snapshot queue and share its per-post limits. Until a local preview is ready, the card prints a built-in illustration on the session's paper; agents do not choose or generate cover art.

Completion cards report the tracked, unstaged working-tree diff under the hook's working directory, **not** changes attributable to the agent. The server runs a best-effort `git diff --stat -- .` after accepting a live Stop, with a one-second deadline. Non-Git folders, failed collection and offline replays show no metrics. Elapsed time runs from the session's last observed prompt to Stop; without a prompt timestamp it is omitted.

## From a card back to the terminal

| Action | Delivery |
| --- | --- |
| Comment, heart, feed question answer or submitted swipe summary → Claude | The `afeed-hooks` mod polls for its own session. It claims one reply when the main turn is idle and the input is empty, rechecks both conditions and the session ID, then calls `$.prompt.submit({ text })`. It never types over a draft. |
| Same actions → Codex | The server claims one reply and runs `codex queue --thread=<session> --message=<text>` with separate arguments. No shell or simulated keystrokes. |
| Waiting hook question or permission decision | A waiting `PreToolUse` hook for Claude's `AskUserQuestion`, or a `PermissionRequest` hook for either provider, returns the user's decision to that same request. A decision is not a new prompt. |

**A hook failure must not break the session.** Invalid input and unavailable storage or server do not produce a blocking decision. Interactive waits have a deadline (ten minutes by default). After expiry the terminal handles the request normally; the feed cannot grant permission by default. Headless sessions are read-only.

Free replies start with `[afeed]`, the post number, title and local time, then a single quoted caption line if space permits. A carousel uses the turn-ending post, not the slide currently on screen. The 32,000-character limit applies to the complete message: afeed shortens or omits the caption before rejecting a reply; it never truncates the user's text. The stored message is used unchanged for delivery, receipt matching and manual retries, even after a language change. Waiting hook decisions do not carry this header.

**Never resend a reply automatically.** Queue acceptance is not a delivery receipt. Confirmation requires matching the submitted text to a single attempt in the same session's `UserPromptSubmit` hook. An absent or ambiguous receipt leaves the outcome unconfirmed. After a claim, even a lost acknowledgement can mean the prompt was submitted: a manual retry warns about duplicates. Unlike replaying a stored hook event, resending a prompt could start a second turn.

## Trust boundaries

- **Writes are local only.** The default listener is `127.0.0.1:43127`. Browser writes require a loopback socket peer and local Host, exact same Origin, UI cookie and CSRF header. Hook and mod writes require a loopback peer, no Origin and a separate bearer token (`~/.afeed/token`, mode `0600`). Forwarding headers do not establish locality. Do not publish or reverse-proxy the listener: feed reads have no login and can include prompts and tool inputs. This is not isolation from programs running as the same OS user.
- **The browser cannot browse the filesystem.** `Stop` sends preview paths, not file contents. The server copies allowed media only from within the verified Git worktree, or the session working directory outside Git. A symlink cannot widen that boundary. Special files, hard-link aliases, `.env*` and hidden directories under the home folder are excluded. A deck gets at most 12 previews, 10 MiB per file, 50 MiB total and a two-second copy deadline per file. Offline events take their snapshot only once processed.
- **Previews are untrusted.** Only a local browser can fetch snapshots. Images have a restrictive CSP. Single-file HTML is served with a sandbox CSP and displayed in an iframe with `allow-scripts` but not `allow-same-origin`. Inline scripts can implement a mockup; external assets and network connections are blocked by CSP.

## Verified agent versions

Interactive terminal delivery was exercised on macOS with Claude Code **2.1.334** and **2.1.335**, and **codex-cli 0.173.0**. Question and permission handling, milestone cards and swipe replies were checked with Claude Code 2.1.335 and Codex 0.173.0 as applicable. Claude can show its terminal permission prompt while a feed decision is pending. These are tested versions, not a guarantee for all CLI releases; answer in the terminal if an integration is unavailable.
