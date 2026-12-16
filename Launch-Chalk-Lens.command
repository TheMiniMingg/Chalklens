#!/bin/bash
# Finder entry point. Always open this checkout's app, never a name lookup.
set -euo pipefail
cd "$(dirname "$0")"
app="$PWD/build/ChalkLens.app"
if [[ ! -f build/Chalkboard.html || ! -f build/nba.sqlite ]]; then
    python3 research.py
fi
if [[ ! -x "$app/Contents/MacOS/ChalkLens" ]] ||
    [[ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$app/Contents/Info.plist" 2>/dev/null || true)" != "$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' overlay/Info.plist)" ]] ||
    ! codesign --verify --strict "$app" 2>/dev/null; then
    ./overlay/build.sh
fi
if [[ "${1:-}" == "--check" ]]; then
    echo "$app"
    exit 0
fi
exec /usr/bin/open "$app"
