#!/bin/sh
set -eu

die() { printf 'afeed: %s\n' "$*" >&2; exit 1; }
repo=am2rican5/afeed
releases=https://github.com/$repo/releases
tag=
minimal=false
while [ "$#" -gt 0 ]; do
  case $1 in
    --version) [ "$#" -ge 2 ] && [ -n "$2" ] || die '--version needs a tag (vX.Y.Z)'; tag=$2; shift 2 ;;
    --minimal) minimal=true; shift ;;
    *) die 'Usage: install.sh [--version vX.Y.Z] [--minimal]' ;;
  esac
done
os=$(uname -s); arch=$(uname -m)
case $os in Darwin) os=darwin ;; Linux) os=linux ;; *) die "Unsupported OS: $os (expected Darwin or Linux)" ;; esac
case $arch in arm64|aarch64) arch=arm64 ;; x86_64) arch=x64 ;; *) die "Unsupported architecture: $arch (expected arm64 or x86_64)" ;; esac
asset=afeed-$os-$arch
if [ -z "$tag" ]; then
  if url=$(curl -fsSL -o /dev/null -w '%{url_effective}' "$releases/latest") && [ "${url#"$releases/tag/"}" != "$url" ]; then
    tag=${url#"$releases/tag/"}
  else
    tag=$(gh release view --repo "$repo" --json tagName -q .tagName) || die 'No latest release accessible; for a prerelease, pass --version vX.Y.Z-rc.N. For private releases, authenticate gh.'
  fi
fi
printf '%s\n' "$tag" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.-]+)?$' || die "Invalid release tag: $tag"
case $tag in *[!a-zA-Z0-9.-]*) die "Invalid release tag: $tag" ;; esac

tmp=$(mktemp -d); staged=
trap 'rm -rf "$tmp"; if [ -n "$staged" ]; then rm -f "$staged"; fi' EXIT
trap 'exit 1' HUP INT TERM
for file in "$asset" "$asset.sha256"; do
  if ! curl -fsSL "$releases/download/$tag/$file" -o "$tmp/$file"; then
    command -v gh >/dev/null || die 'Download failed; private releases require an authenticated GitHub CLI (gh).'
    gh release download "$tag" --repo "$repo" --pattern "$file" --output "$tmp/$file" --clobber
  fi
done
if command -v sha256sum >/dev/null; then hash=sha256sum; else hash='shasum -a 256'; fi
observed=$(cd "$tmp" && $hash "$asset")
[ "$observed" = "$(cat "$tmp/$asset.sha256")" ] || die "SHA-256 mismatch: $asset; nothing installed"

bin=$HOME/.local/bin; dest=$bin/afeed
[ ! -d "$dest" ] || die "Expected a file: $dest"
mkdir -p "$bin"
staged=$(mktemp "$bin/.afeed.XXXXXXXX")
cp "$tmp/$asset" "$staged"
chmod 755 "$staged"
version=$("$staged" --version) || die 'Verified binary could not run; current installation unchanged.'
[ "$version" = "${tag#v}" ] || die "Expected $tag but binary reported $version; current installation unchanged."
mv -f "$staged" "$dest"; staged=
printf 'Installed afeed %s at %s\n' "$version" "$dest"
if [ "$minimal" = false ]; then "$dest" install; fi
