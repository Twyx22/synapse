#!/usr/bin/env bash
# Synapse installer for v2.0.0-rc.1 and subsequent compatible ZIP releases.
set -Eeuo pipefail
umask 077

usage() { printf '%s\n' 'Usage: bash install-synapse.sh [archive.zip] [installation-directory]' 'Default directory: ~/.local/share/synapse-opencode (XDG_DATA_HOME when set)' 'Without an archive argument: Synapse-OpenCode-v2.0.0-rc.1.zip next to this script.'; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
[[ ${1:-} != --help && ${1:-} != -h ]] || { usage; exit 0; }
(( $# <= 2 )) || { usage; exit 2; }
(( EUID != 0 )) || fail 'Do not run with sudo/root.'
for cmd in node npm realpath flock opencode mktemp cp mv curl sha256sum; do command -v "$cmd" >/dev/null || fail "Missing command: $cmd"; done
# unzip may be absent (Arch ships bsdunzip); python3's zipfile is the last resort.
if   command -v unzip    >/dev/null 2>&1; then ZIPTOOL=unzip
elif command -v bsdunzip >/dev/null 2>&1; then ZIPTOOL=bsdunzip
elif command -v python3  >/dev/null 2>&1; then ZIPTOOL=python3
else fail 'No zip extractor available (unzip, bsdunzip or python3).'; fi
zip_test()    { if [[ $ZIPTOOL == python3 ]]; then python3 -m zipfile -t "$1"; else "$ZIPTOOL" -tq "$1"; fi; }
zip_extract() { if [[ $ZIPTOOL == python3 ]]; then python3 -m zipfile -e "$1" "$2"; else "$ZIPTOOL" -q "$1" -d "$2"; fi; }
node -e 'if (+process.versions.node.split(".")[0] < 22) process.exit(1)' || fail 'Node.js 22+ required.'
HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
ARCHIVE=$(realpath -e -- "${1:-$HERE/Synapse-OpenCode-v2.0.0-rc.1.zip}") || fail 'Archive not found.'
[[ -f "$ARCHIVE" ]] || fail 'Invalid archive.'
DEST=${2:-${XDG_DATA_HOME:-$HOME/.local/share}/synapse-opencode}
[[ "$DEST" = /* && "$DEST" != / && "$DEST" != "$HOME" && ! -L "$DEST" ]] || fail 'Invalid destination or symlink.'
PARENT=$(realpath -e -- "$(dirname -- "$DEST")") || fail 'The parent directory must exist.'
BASE=$(basename -- "$DEST")
[[ "$BASE" != . && "$BASE" != .. ]] || fail 'Ambiguous destination.'
DEST="$PARENT/$BASE"
[[ "$DEST" != "$HOME" && "$DEST" != / && ! -L "$DEST" ]] || fail 'Forbidden destination.'
[[ ! -e "$DEST" || -d "$DEST" ]] || fail 'The destination is not a directory.'
if [[ -d "$DEST" ]]; then [[ $(realpath -e -- "$DEST") == "$DEST" ]] || fail 'Non-canonical destination path.'; fi
CONFIG="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"
[[ "$CONFIG" = /* ]] || fail 'XDG_CONFIG_HOME must be absolute.'
# Staging, backups and the install lock live in XDG state, not next to the destination.
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/synapse"
mkdir -p -- "$STATE"
exec 9>"$STATE/install.lock"
flock -n 9 || fail 'Another installation is in progress.'
WORK=$(mktemp -d "$STATE/install-XXXXXXXX")
BACKUP=$(mktemp -d "$STATE/backup-XXXXXXXX")
STOPPED=0; MOVED=0; PUBLISHED=0; CONFIG_SAVED=0; SUCCESS=0
CONFIG_FILES=(opencode.json opencode.jsonc agents/synapse.md)
cleanup() {
    local rc=$?
    trap - EXIT
    set +e
    if (( ! SUCCESS )); then
        printf '\nInstallation interrupted (code %s).\n' "$rc" >&2
        if (( CONFIG_SAVED )); then
            for file in "${CONFIG_FILES[@]}"; do
                if [[ -f "$BACKUP/config/$file" ]]; then
                    mkdir -p -- "$(dirname -- "$CONFIG/$file")"
                    cp -p -- "$BACKUP/config/$file" "$CONFIG/$file" || printf 'Restore config manually: %s\n' "$file" >&2
                else
                    rm -f -- "$CONFIG/$file"
                fi
            done
        fi
        if (( PUBLISHED )); then mv -- "$DEST" "$BACKUP/failed-install" || printf 'Move %s manually\n' "$DEST" >&2; fi
        if (( MOVED )); then mv -T -- "$BACKUP/previous-install" "$DEST" || printf 'Restore %s/previous-install manually\n' "$BACKUP" >&2; fi
        if (( STOPPED )); then printf 'Service stopped: after checking, run opencode service restart.\n' >&2; fi
    fi
    # The staging and backup directories are retained for inspection, even on failure.
    printf 'Backup: %s\n' "$BACKUP"
    printf 'Staging directory: %s\n' "$WORK"
    exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

printf 'Archive: %s\nDestination: %s\n' "$ARCHIVE" "$DEST"
printf 'Finish active missions and close OpenCode before continuing.\n'
# Never read the prompt from stdin: install.sh may be piped from curl.
if [[ -t 0 ]]; then
    read -r -p 'Confirm installation and service stop [y/N] : ' answer
elif [[ -r /dev/tty ]]; then
    read -r -p 'Confirm installation and service stop [y/N] : ' answer </dev/tty
else
    fail 'No terminal available for the confirmation prompt; run interactively.'
fi
[[ "$answer" == y || "$answer" == yes ]] || fail 'Installation cancelled.'
# Use only archives obtained from the official Synapse GitHub release.
zip_test "$ARCHIVE" >/dev/null
zip_extract "$ARCHIVE" "$WORK"
STAGE="$WORK/synapse-opencode"
[[ -f "$STAGE/scripts/health.mjs" && -f "$STAGE/package.json" && -f "$STAGE/scripts/install.mjs" && -f "$STAGE/src/core/storage.ts" ]] || fail 'Compatible Synapse archive (v0.15+) required.'
VERSION=$(node -e 'const p=require(process.argv[1]); if(p.name!=="synapse-opencode"||!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(p.version)||!p.scripts?.storage)process.exit(1);console.log(p.version)' "$STAGE/package.json")
if [[ -e "$DEST" ]]; then
    [[ -f "$DEST/package.json" ]] || fail 'The existing directory does not look like a Synapse installation.'
    node -e 'if(require(process.argv[1]).name!=="synapse-opencode")process.exit(1)' "$DEST/package.json" || fail 'The existing directory is not Synapse.'
fi
printf '\n[1/6] Synapse %s dependencies and tests\n' "$VERSION"
(cd "$STAGE"; if [[ -f package-lock.json ]]; then npm ci; else npm install; fi; npm test; npm run setup -- --global --dry-run)

printf '\n[2/6] Stopping the service and backing up configuration\n'
opencode service stop
STOPPED=1
for file in "${CONFIG_FILES[@]}"; do
    path="$CONFIG/$file"
    if [[ -e "$path" || -L "$path" ]]; then
        [[ -f "$path" && ! -L "$path" ]] || fail "Non-standard configuration: $path"
        mkdir -p -- "$(dirname -- "$BACKUP/config/$file")"
        cp -p -- "$path" "$BACKUP/config/$file"
    fi
done
CONFIG_SAVED=1

printf '\n[3/6] Checking permanent storage\n'
if [[ -d "$DEST" ]]; then
    node --experimental-strip-types "$STAGE/src/cli.ts" storage doctor --project "$DEST" > "$BACKUP/storage-before.json"
    cat "$BACKUP/storage-before.json"
    node -e 'const d=require(process.argv[1]); if(d.migrationLockPresent||d.persistent.invalid||d.legacy.invalid||d.locks?.runs?.length||d.locks?.evolution?.length)process.exit(1)' "$BACKUP/storage-before.json" || fail 'Invalid storage or outstanding lock: check offline before continuing.'
    if [[ -d "$DEST/.opencode/synapse-data" ]] && node -e 'const d=require(process.argv[1]);process.exit(d.migrationRecorded?1:0)' "$BACKUP/storage-before.json"; then
        node --experimental-strip-types "$STAGE/src/cli.ts" storage migrate --project "$DEST" > "$BACKUP/migration.json"
        cat "$BACKUP/migration.json"
        node -e 'const d=require(process.argv[1]);if(d.conflicts||d.invalid)process.exit(1)' "$BACKUP/migration.json" || fail 'Migration conflict: installation suspended, originals preserved.'
    fi
    # Snapshot the initialized target project's private XDG directory, while service is stopped.
    # Never overwrite the live XDG directory on rollback.
    DATA_DIR=$(node -e 'const d=require(process.argv[1]);if(d.initialized)process.stdout.write(d.directory)' "$BACKUP/storage-before.json")
    if [[ -n "$DATA_DIR" ]]; then
        [[ "$DATA_DIR" = /* && -d "$DATA_DIR" && ! -L "$DATA_DIR" ]] || fail 'Unexpected XDG directory.'
        cp -a -- "$DATA_DIR" "$BACKUP/xdg-project-snapshot"
        printf 'Private XDG copy: %s/xdg-project-snapshot\n' "$BACKUP"
    fi
    # Preserve local OpenCode config and legacy data as well as the separate XDG memory.
    for file in .opencode opencode.json opencode.jsonc; do
        if [[ -e "$DEST/$file" || -L "$DEST/$file" ]]; then
            [[ ! -e "$STAGE/$file" && ! -L "$STAGE/$file" ]] || fail "Local collision: $file"
            cp -a -- "$DEST/$file" "$STAGE/$file"
        fi
    done
    mv -T -- "$DEST" "$BACKUP/previous-install"
    MOVED=1
fi

printf '\n[4/6] Installing to the stable path\n'
mv -T -- "$STAGE" "$DEST"
PUBLISHED=1
(cd "$DEST"; npm run setup -- --global)
node --experimental-strip-types "$DEST/src/cli.ts" storage doctor --project "$DEST" > "$BACKUP/storage-after.json"
cat "$BACKUP/storage-after.json"
if [[ -f "$BACKUP/storage-before.json" ]]; then
    node -e 'const a=require(process.argv[1]),b=require(process.argv[2]);if(a.projectId!==b.projectId||b.persistent.invalid||b.migrationLockPresent||["runs","ideas","experiments"].some(k=>b.persistent[k]<a.persistent[k]))process.exit(1)' "$BACKUP/storage-before.json" "$BACKUP/storage-after.json" || fail 'Inconsistent inventory after installation.'
fi
printf '\n[5/6] Restarting OpenCode\n'
# Installation is committed; a service failure must not roll back files under a possibly live process.
SUCCESS=1
if ! opencode service restart; then
    printf 'Installation complete, but the restart failed. Run opencode service restart.\n' >&2
    exit 1
fi
printf '\n[6/6] Checking the plugin in the target project\n'
if ! node "$DEST/scripts/health.mjs" --project "$DEST" --plugin "$DEST" > "$BACKUP/health.json"; then
    cat "$BACKUP/health.json" >&2
    printf 'Files installed, but activation was not verified. Do not consider the update validated. Backups kept.\n' >&2
    exit 1
fi
cat "$BACKUP/health.json"
printf '\nSynapse %s installed; server plugin active. To verify the version actually loaded:\n' "$VERSION"
printf 'cd %q && opencode\n' "$DEST"
printf 'Check the version with synapse_version in the new session.\n'
