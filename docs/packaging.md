# Packaging and upgrades

The [distribution skill](../skills/afeed/SKILL.md) contains instructions and an installer, not an executable. The [`skills` CLI](https://github.com/vercel-labs/skills) copies it to `~/.agents/skills/afeed` and makes it available to the selected agents. Adding the skill does not run the installer, change hooks or start a service.

## Release artifacts

The [release workflow](../.github/workflows/release.yml) builds a single executable with the server and UI for each of macOS and Linux, on arm64 and x64. Linux requires glibc. macOS artifacts are ad-hoc signed and verified with `codesign --verify --strict`; they have neither a Developer ID signature nor notarization. A `v*` tag supplies the version reported by `afeed --version` and the Claude plugin manifest. Untagged source builds use `package.json`.

[`install.sh`](../skills/afeed/scripts/install.sh) selects the latest stable release unless given `--version vX.Y.Z` (prerelease tags are accepted). It tries the public release URLs first and falls back to authenticated `gh` if necessary. It checks the binary against the `.sha256` asset from the same release, runs its version check, then atomically replaces `~/.local/bin/afeed`. The checksum detects corruption; it is not an independent signature. `--minimal` stops here.

A full install invokes `install` from the permanent binary path, updates the local Claude plugin and Codex user hooks, and registers `dev.afeed.serve` on macOS. Linux gets no service. Keeping the same executable and data paths preserves the command strings that Codex asks the user to trust.

## Upgrading an existing installation

Back up your feed first (use SQLite's online backup if the server is running). Re-run the installer and start fresh agent sessions. If the managed plugin at `~/.claude/skills/afeed-hooks` still reports the old name `afeed`, a reinstall updates its name and release version in place using the install receipt. A different binary path requires uninstalling with the old binary first. The installer will not overwrite a modified managed plugin file.

**Older layout:** If `~/.claude/skills/afeed` is an actual plugin directory rather than the distribution skill, do **not** copy the skill over it. From the new release's source checkout, run `skills/afeed/scripts/install.sh` first. The installer moves the directory only when its complete contents match a known plugin generated from the receipt. Extra files, modified trees and skill symlinks are left alone. If a directory was preserved, inspect it and move your files aside before [adding the skill](../README.md#install).

For installation tests, use a temporary `HOME` and `AFEED_DATA_DIR`. Also set `AFEED_SKIP_LAUNCHCTL=1` on macOS: changing `HOME` alone does not isolate the current user's launchd domain.
