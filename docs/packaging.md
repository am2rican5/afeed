# Packaging and upgrades

The [release installer](../install.sh) installs a native binary, integrations for detected agents, and the release's [distribution skill](../skills/afeed/SKILL.md). No Node.js or Git checkout is required. Alternatively, `npx skills add` installs the skill but does not run its installer, change hooks or start a service.

## Release artifacts

The [release workflow](../.github/workflows/release.yml) builds a single executable with the server and UI for each of macOS and Linux, on arm64 and x64. Linux requires glibc. macOS artifacts are ad-hoc signed and verified with `codesign --verify --strict`; they have neither a Developer ID signature nor notarization. A `v*` tag supplies the version reported by `afeed --version` and the Claude plugin manifest. Untagged source builds use `package.json`.

Each release includes `install.sh`, a binary and `.sha256` per target, and `provenance.jsonl`. The installer resolves the latest stable release unless given `--version vX.Y.Z` (including prereleases). It tries the public release URLs first, with authenticated `gh` as a fallback. It checks SHA-256 and the binary's version before an atomic replacement at `~/.local/bin/afeed`. The checksum detects corruption, not a compromised release. Add `--verify-attestation` to require GitHub CLI verification of the signed SLSA provenance for the repository, workflow and tag before executing any downloaded binary. The bundle is public; no GitHub login is needed. This verifies the binary, not the shell script you chose to execute.

`--minimal` writes only the executable and its checksum receipt in `~/.local/bin`. Otherwise the binary configures agents found on PATH or via their home directories. `--agents claude`, `--agents codex` or `--agents claude,codex` explicitly selects integrations. Skipping an agent does not remove earlier integrations. On macOS, a full install registers or restarts the managed LaunchAgent; on Linux, run `~/.local/bin/afeed serve`.

The binary embeds the tagged `skills/afeed` files. It installs them at `~/.agents/skills/afeed` and links the selected Claude installation at `~/.claude/skills/afeed`. External skills and modified files are not replaced. `--no-skill` skips this step. Use `--dry-run` to download and verify the release and preview changes without installing it. Pass flags after `bash -s --` in the one-line command.

## Upgrading an existing installation

Back up your feed first (use SQLite's online backup if the server is running). Re-run the installer and start fresh agent sessions. If the managed plugin at `~/.claude/skills/afeed-hooks` still reports the old name `afeed`, a reinstall updates its name and release version in place using the install receipt. A different binary path requires uninstalling with the old binary first. The installer will not overwrite a modified managed plugin file.

Pre-receipt binaries (including v0.8.0) are not silently adopted. Move the old executable to a backup name, keep the same data directory and run the new installer. If installation fails, the backup is available to restore. Keep `npx skills` in charge of any skill it installed; use its own update/remove commands. A manually installed or edited LaunchAgent is preserved, not restarted. Inspect its job before deciding whether to move it aside and reinstall.

**Older layout:** If `~/.claude/skills/afeed` is an actual plugin directory rather than the distribution skill, do **not** copy the skill over it. From the new release's source checkout, run `skills/afeed/scripts/install.sh` first. The installer moves the directory only when its complete contents match a known plugin generated from the receipt. Extra files, modified trees and skill symlinks are left alone. If a directory was preserved, inspect it and move your files aside before [adding the skill](../README.md#install).

## Uninstall

Run `afeed uninstall --dry-run` to inspect the plan, then `afeed uninstall`. Only matching installed components are removed; the default leaves local feed data intact. A full binary receipt belongs to the data directory used at installation. A different directory, missing integration receipt or remaining hook or LaunchAgent reference keeps the binary. The rc.1 checksum-only receipt lacks this ownership information: inspect and move both the old binary and its receipt aside before upgrading from that prerelease.

Stop a foreground Linux server first. `afeed uninstall --purge` removes recognized feed files from `~/.afeed` after you type `purge`; noninteractive use requires `--yes`. Unknown files are listed and preserved, even inside `media` and `spool`. Only empty directories are removed. Custom data paths and symlinked directories are never purged.

For installation tests, use a temporary `HOME` and `AFEED_DATA_DIR`. Also set `AFEED_SKIP_LAUNCHCTL=1` on macOS: changing `HOME` alone does not isolate the current user's launchd domain.
