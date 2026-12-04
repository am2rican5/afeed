# Desktop compatibility on macOS

**Use Claude Desktop’s Code tab or ChatGPT Desktop’s Codex mode for afeed.** Both posted a turn and accepted a feed reply in the original session. An ordinary chat can display a `feed` block without publishing it to afeed.

| Desktop surface | Posts and story state | Free reply and delivery receipt | Choices and permission requests | Session name, cwd and project |
| --- | --- | --- | --- | --- |
| Claude · Code, local folder | Yes: the final `feed` block became a card; the story showed a waiting question and then completion. | Yes: the local mod submitted the reply and afeed confirmed it in the same session. | Conditional: `AskUserQuestion` accepted the selected answer. `pwd` ran without a permission request, so permission decisions remain unverified. | Yes: the desktop title, working directory and Git project matched. |
| Claude · ordinary chat, no folder | No: the chat rendered the block but published no matching card. | No card to reply to. | No request in the feed. | No matching feed session to attribute. |
| Claude · Cowork / folder-backed chat | No in the tested folder-backed Claude chat, even with session-only folder access. This build had no separate Cowork mode to test. | No card to reply to. | No request in the feed. | No matching feed session to attribute. |
| ChatGPT · Codex, local project | Yes: hooks posted the final `feed` block; the story moved from working to done. | Yes: a queued reply started the next turn in the original thread and afeed confirmed delivery. | Conditional: `AskUserQuestion` is Claude-specific. `pwd` ran without a permission request; Codex permission decisions remain unverified. | Conditional: cwd and Git project matched. No provider title reached afeed for the test thread; the feed uses its fallback name. |
| ChatGPT · ordinary chat | No: the chat rendered the block but published no matching card. | No card to reply to. | No request in the feed. | No matching feed session to attribute. |

## Versions and conditions

Tested with afeed **0.8.0** on December 4, 2026. Claude Desktop **6.28899.6** ran Claude Code **2.1.330**. ChatGPT Desktop **26.1120.50957** bundled Codex CLI **0.171.0-alpha.13.2**; the separately installed CLI on this Mac was **0.173.0**.

Claude Code used the installed `afeed-hooks` integration, including the mod that calls `$.prompt.submit`. ChatGPT’s Codex mode ran the user-level afeed hooks without asking for new hook trust on this installation. That is not a guarantee for a fresh install: review the commands and trust them yourself if prompted. Folder trust is separate from hook trust.

The test created a Claude Code workspace-trust entry for a fresh temporary Git folder. Folder-backed Claude chat was granted access for that session only. The local ChatGPT project entry was created and removed in the app, its Codex folder-trust entry was removed, and the temporary folder was deleted. No global hook configuration was changed.
