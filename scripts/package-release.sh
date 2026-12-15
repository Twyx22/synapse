#!/usr/bin/env bash
# Package committed source; never include local runtime data or .git.
set -Eeuo pipefail
cd -- "$(git rev-parse --show-toplevel)"
version=$(node -p 'require("./package.json").version')
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || { echo 'Expected a semantic version (prerelease allowed).' >&2; exit 1; }
[[ -z $(git status --porcelain --untracked-files=normal) ]] || { echo 'Commit changes before packaging.' >&2; exit 1; }
notes="release/v${version}.md"
[[ -f $notes ]] || { echo "Missing $notes" >&2; exit 1; }
# Version-specific installer defaults must match this release.
grep -Fq "Synapse-OpenCode-v${version}.zip" scripts/install-synapse.sh || { echo 'Update installer default archive name.' >&2; exit 1; }
out=release-assets
mkdir -p "$out"
archive="Synapse-OpenCode-v${version}.zip"
git archive --format=zip --prefix=synapse-opencode/ -o "$out/$archive" HEAD
install -m 0755 install.sh "$out/install.sh"
(cd "$out"; sha256sum "$archive" install.sh > SHA256SUMS.txt; sha256sum -c SHA256SUMS.txt)
# unzip may be absent on the packaging host (Arch ships bsdunzip); python3's zipfile is the fallback.
if command -v unzip >/dev/null; then unzip -tq "$out/$archive"
elif command -v bsdunzip >/dev/null; then bsdunzip -tq "$out/$archive"
elif command -v python3 >/dev/null; then python3 -m zipfile -t "$out/$archive"
else echo 'No zip verifier available (unzip, bsdunzip or python3); archive not tested.' >&2; fi
printf '\nAssets ready in %s/ :\n  %s\n  install.sh\n  SHA256SUMS.txt\n\n' "$out" "$archive"
printf 'Release notes for the GitHub release body: %s\n' "$notes"
printf 'One-liner: curl -fsSL https://raw.githubusercontent.com/Twyx22/synapse/main/install.sh | bash\n'
