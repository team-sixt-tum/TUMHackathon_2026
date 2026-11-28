#!/bin/bash
# Wait for the NEXT new .mp3 in ~/Downloads (one that appears after this script
# starts) and copy it into the game under the given playlist file name.
# Older files in Downloads are never touched.
#   usage: take_next_download.sh 04-ring-road-drift.mp3 [timeout-seconds]
# Env: EXT=mp4 waits for another file type, DEST=<dir> copies somewhere else.
set -euo pipefail

TARGET_NAME="$1"
TIMEOUT="${2:-120}"
EXT="${EXT:-mp3}"
DEST="${DEST:-$(cd "$(dirname "$0")/../.." && pwd)/public/audio/sixt-fm}"
MARKER="$(mktemp)"
trap 'rm -f "$MARKER"' EXIT

mkdir -p "$DEST"
echo "Waiting up to ${TIMEOUT}s for a new $EXT in ~/Downloads -> $TARGET_NAME"
for ((i = 0; i < TIMEOUT; i++)); do
  NEW="$(find "$HOME/Downloads" -maxdepth 1 -type f -iname "*.$EXT" -newer "$MARKER" | head -n 1)"
  if [ -n "$NEW" ]; then
    # wait until the file size stops changing (download finished)
    SIZE=-1
    while [ "$SIZE" != "$(stat -f%z "$NEW")" ]; do
      SIZE="$(stat -f%z "$NEW")"
      sleep 1
    done
    cp -p "$NEW" "$DEST/$TARGET_NAME"
    echo "OK $TARGET_NAME <- $(basename "$NEW") ($SIZE bytes)"
    exit 0
  fi
  sleep 1
done
echo "TIMEOUT: no new $EXT arrived for $TARGET_NAME"
exit 1
