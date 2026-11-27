#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"

rm -rf "$DIST"
mkdir -p "$DIST/icons"

cp "$ROOT/index.html" \
   "$ROOT/manifest.webmanifest" \
   "$ROOT/sw.js" \
   "$ROOT/storage.js" \
   "$ROOT/pwa.js" \
   "$DIST/"

cp "$ROOT"/icons/* "$DIST/icons/"

printf 'Built %s\n' "$DIST"
find "$DIST" -maxdepth 2 -type f | sort
