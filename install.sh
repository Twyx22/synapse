#!/usr/bin/env bash
# Synapse installer — one line:
#
#   curl -fsSL https://raw.githubusercontent.com/Twyx22/synapse/main/install.sh | bash
#
# Downloads the release archive, verifies it against the published SHA256SUMS.txt,
# then hands over to the bundled installer. Pin a release with SYNAPSE_VERSION=x.y.z.
set -Eeuo pipefail

REPO="Twyx22/synapse"
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

(( EUID != 0 )) || fail 'Do not run with sudo/root.'
for cmd in curl sha256sum mktemp; do command -v "$cmd" >/dev/null || fail "Missing command: $cmd"; done
command -v node >/dev/null 2>&1 || fail 'Node.js 22+ is required: https://nodejs.org/'
node -e 'if (+process.versions.node.split(".")[0] < 22) process.exit(1)' || fail 'Node.js 22+ is required.'

if [[ -n ${SYNAPSE_VERSION:-} ]]; then
    VERSION=$SYNAPSE_VERSION
else
    VERSION=$(curl -fsSL "https://api.github.com/repos/$REPO/releases?per_page=1" \
        | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s)[0];if(!r)process.exit(1);console.log(r.tag_name.replace(/^v/,""))})') \
        || fail 'Could not resolve the latest release; set SYNAPSE_VERSION=x.y.z.'
fi
[[ $VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || fail "Invalid version: $VERSION"

ARCHIVE="Synapse-OpenCode-v${VERSION}.zip"
URL="https://github.com/$REPO/releases/download/v${VERSION}"
WORK=$(mktemp -d)
trap 'rm -rf -- "$WORK"' EXIT

printf 'Synapse %s\n' "$VERSION"
printf 'Downloading %s\n' "$ARCHIVE"
curl -fsSL -o "$WORK/$ARCHIVE" "$URL/$ARCHIVE" || fail "Download failed: $URL/$ARCHIVE"
curl -fsSL -o "$WORK/SHA256SUMS.txt" "$URL/SHA256SUMS.txt" || fail 'Download failed: SHA256SUMS.txt'

printf 'Verifying checksum\n'
(cd "$WORK" && grep -F " $ARCHIVE" SHA256SUMS.txt | sha256sum -c -) || fail 'Checksum mismatch; refusing to install.'

printf 'Extracting\n'
if   command -v unzip    >/dev/null 2>&1; then unzip -q "$WORK/$ARCHIVE" -d "$WORK"
elif command -v bsdunzip >/dev/null 2>&1; then bsdunzip -q "$WORK/$ARCHIVE" -d "$WORK"
elif command -v python3  >/dev/null 2>&1; then python3 -m zipfile -e "$WORK/$ARCHIVE" "$WORK"
else fail 'No zip extractor available (unzip, bsdunzip or python3).'; fi

STAGE="$WORK/synapse-opencode"
[[ -f "$STAGE/scripts/install-synapse.sh" ]] || fail 'The archive does not look like a Synapse release.'

printf 'Handing over to the installer\n\n'
bash "$STAGE/scripts/install-synapse.sh" "$WORK/$ARCHIVE" "$@"
