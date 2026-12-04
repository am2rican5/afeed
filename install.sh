#!/usr/bin/env bash
# The release asset and distribution skill both ship this installer.
set -euo pipefail

main() {
  local repo=am2rican5/afeed releases=https://github.com/am2rican5/afeed/releases
  local tag='' agents=auto minimal=false skill=true verify=false dry=false
  local os arch asset url tmp bin dest receipt digest staged='' stamp='' version
  local -a args
  local data mode=full prior=new recorded='' owner='' prior_dir='' pending='' path
  [[ ${HOME:-} == /* && -d $HOME && $(cd "$HOME" && pwd -P) != / ]] || die 'HOME must be an existing absolute directory other than root'
  data=${AFEED_DATA_DIR:-$HOME/.afeed}
  case "$data/" in *//*|*/../*|*/./*|*$'\n'*|*$'\r'*) die 'Expected a normalized absolute data directory' ;; esac
  [[ $data == /* && $data != "$HOME" ]] || die 'Expected an absolute data directory distinct from HOME'
  for path in "$HOME/.local" "$HOME/.local/bin"; do
    [[ ! -L $path && ( ! -e $path || -d $path ) ]] || die "Refusing redirected binary directory: $path"
  done
  while (($#)); do
    case $1 in
      --version) [[ -n ${2:-} ]] || die '--version needs a tag'; tag=$2; shift 2 ;;
      --agents) agents=${2:-}; case $agents in auto|claude|codex|claude,codex|codex,claude) ;; *) die 'Expected --agents auto, claude, codex or claude,codex';; esac; shift 2 ;;
      --minimal) minimal=true; shift ;;
      --no-skill) skill=false; shift ;;
      --verify-attestation) verify=true; shift ;;
      --dry-run) dry=true; shift ;;
      *) die 'Usage: install.sh [--version vX.Y.Z] [--minimal] [--agents auto|claude,codex] [--no-skill] [--verify-attestation] [--dry-run]' ;;
    esac
  done
  os=$(uname -s); arch=$(uname -m)
  case $os in Darwin) os=darwin ;; Linux) os=linux ;; *) die "Unsupported OS: $os (expected Darwin or Linux)" ;; esac
  case $arch in arm64|aarch64) arch=arm64 ;; x86_64) arch=x64 ;; *) die "Unsupported architecture: $arch (expected arm64 or x86_64)" ;; esac
  if [[ $os == linux && $(getconf GNU_LIBC_VERSION 2>/dev/null || :) != 'glibc '* ]]; then die 'Unsupported Linux libc: glibc required'; fi
  asset=afeed-$os-$arch
  if [[ -z $tag ]]; then
    if url=$(curl -fsSL -o /dev/null -w '%{url_effective}' "$releases/latest") && [[ $url == "$releases/tag/"* ]]; then tag=${url#"$releases/tag/"}
    else tag=$(gh release view --repo "$repo" --json tagName -q .tagName) || die 'Cannot resolve latest release; try --version vX.Y.Z'; fi
  fi
  [[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.-]+)?$ ]] || die "Invalid release tag: $tag"
  bin=$HOME/.local/bin; dest=$bin/afeed; receipt=$bin/.afeed.sha256
  if $minimal; then mode=minimal; fi
  if $verify; then command -v gh >/dev/null || die '--verify-attestation requires gh'; fi
  case :${PATH:-}: in *:"$bin":*) ;; *)
    # Print literal profile entries, not this installer's expanded PATH.
    # shellcheck disable=SC2016
    case ${SHELL##*/} in
      fish) echo 'PATH: run fish_add_path ~/.local/bin' ;;
      zsh) echo 'PATH: add export PATH="$HOME/.local/bin:$PATH" to ~/.zshrc' ;;
      bash) echo 'PATH: add export PATH="$HOME/.local/bin:$PATH" to ~/.bashrc (or ~/.bash_profile for login shells)' ;;
      *) echo 'PATH: add export PATH="$HOME/.local/bin:$PATH" to your shell profile' ;;
    esac ;;
  esac
  tmp=$(mktemp -d)
  # Use a subshell so cleanup runs while the local paths are still in scope.
  (
    trap 'rm -rf "$tmp"; if [[ -n $staged ]]; then rm -f "$staged"; fi; if [[ -n $stamp ]]; then rm -f "$stamp"; fi' EXIT
    download() {
      curl -fsSL "$releases/download/$tag/$1" -o "$tmp/$1" || gh release download "$tag" --repo "$repo" --pattern "$1" --output "$tmp/$1" --clobber
    }
    download "$asset"; download "$asset.sha256"
    digest=$(sha "$tmp/$asset")
    [[ $digest =~ ^[0-9a-f]{64}$ ]] || die "Could not compute SHA-256 for $asset"
    [[ $(cat "$tmp/$asset.sha256") == "$digest  $asset" ]] || die "SHA-256 mismatch: $asset; nothing installed"
    if $verify; then
      download provenance.jsonl
      gh attestation verify "$tmp/$asset" --repo "$repo" --source-ref "refs/tags/$tag" --signer-workflow "$repo/.github/workflows/release.yml" --bundle "$tmp/provenance.jsonl"
    fi
    chmod 755 "$tmp/$asset"
    version=$("$tmp/$asset" --version) || die 'Verified binary could not run; current installation unchanged.'
    [[ $version == "${tag#v}" ]] || die "Expected $tag but binary reported $version; current installation unchanged."
    for path in "$dest" "$receipt"; do
      [[ ! -L $path && ( ! -e $path || -f $path ) ]] || die "Not a regular file; preserving $path"
    done
    if [[ -f $receipt ]]; then
      {
        if ! IFS= read -r recorded || ! IFS= read -r owner || ! IFS= read -r prior_dir; then die "Invalid binary receipt: $receipt"; fi
        IFS= read -r pending || :
      } < "$receipt"
      local -a fields=("$recorded" "$owner" "$prior_dir")
      if [[ -n $pending ]]; then fields+=("$pending"); fi
      [[ $recorded =~ ^[a-f0-9]{64}$ && ( $owner == full || $owner == minimal ) && $prior_dir == /* && ( -z $pending || $pending == new || $pending =~ ^[a-f0-9]{64}$ ) ]] || die "Invalid binary receipt: $receipt"
      cmp -s "$receipt" <(printf '%s\n' "${fields[@]}") || die "Invalid binary receipt: $receipt"
      case "$prior_dir/" in *//*|*/../*|*/./*|*$'\r'*) die "Invalid binary receipt: $receipt" ;; esac
      [[ $prior_dir == "$data" ]] || die "Binary belongs to $prior_dir; use that data directory"
      if [[ $owner == full ]]; then mode=full; fi
    fi
    if [[ -f $dest ]]; then
      prior=$(sha "$dest")
      [[ $recorded == "$prior" || $pending == "$prior" ]] || die "Binary has no matching installer receipt; move $dest aside and rerun."
    elif [[ -e $receipt && $pending != new ]]; then die "Orphaned receipt; inspect and move $receipt aside before reinstalling."
    fi
    args=(install --agents "$agents")
    if ! $skill; then args+=(--no-skill); fi
    if $dry; then
      echo "Would install $asset ($tag) at $dest with checksum receipt $receipt"
      if ! $minimal; then AFEED_RELEASE_PREVIEW=1 "$tmp/$asset" "${args[@]}" --dry-run; fi
      exit 0
    fi
    if ! $minimal || [[ -e $data/install.json || -L $data/install.json ]]; then
      AFEED_RELEASE_PREVIEW=1 "$tmp/$asset" "${args[@]}" --dry-run >/dev/null
    fi
    mkdir -p "$bin"
    staged=$(mktemp "$bin/.afeed.XXXXXXXX"); stamp=$(mktemp "$bin/.afeed-receipt.XXXXXXXX")
    cp "$tmp/$asset" "$staged"; chmod 755 "$staged"
    # Journal both possible hashes first. A failed rename leaves the next
    # installer able to recognize either the old binary or its replacement.
    printf '%s\n' "$digest" "$mode" "$data" "$prior" > "$stamp"
    mv -f "$stamp" "$receipt"; stamp=''
    mv -f "$staged" "$dest"; staged=''
    stamp=$(mktemp "$bin/.afeed-receipt.XXXXXXXX")
    printf '%s\n' "$digest" "$mode" "$data" > "$stamp"
    mv -f "$stamp" "$receipt"; stamp=''
    echo "Installed afeed $version at $dest"
    if ! $minimal; then "$dest" "${args[@]}"; fi
  )
}
die() { printf 'afeed: %s\n' "$*" >&2; exit 1; }
sha() {
  local result
  if command -v sha256sum >/dev/null; then result=$(sha256sum < "$1"); else result=$(shasum -a 256 < "$1"); fi
  printf '%s' "${result%% *}"
}
# A truncated curl response must not start a partial install.
{ SHELL=${SHELL:-sh} main "$@"; }