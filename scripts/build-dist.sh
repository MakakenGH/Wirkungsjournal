#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"

rm -rf "$DIST"
mkdir -p "$DIST/icons"

cp "$ROOT/index.html" \
   "$ROOT/manifest.webmanifest" \
   "$ROOT/storage.js" \
   "$ROOT/pwa.js" \
   "$DIST/"

cp "$ROOT"/icons/* "$DIST/icons/"

VERSION="$(
  cd "$ROOT"
  sha256sum index.html manifest.webmanifest storage.js pwa.js icons/* \
    | sha256sum \
    | cut -c1-12
)"
sed "s/__CACHE_VERSION__/$VERSION/g" "$ROOT/sw.js" > "$DIST/sw.js"

printf 'Built %s\n' "$DIST"
find "$DIST" -maxdepth 2 -type f | sort
