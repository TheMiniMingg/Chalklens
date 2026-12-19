#!/bin/bash
set -euo pipefail
# Never let a check reach the user's own ladder book or win record.
export CHALK_LADDER_BOOK="${CHALK_LADDER_BOOK:-$(mktemp -d)/ladder-book.sqlite}"
export CHALK_RUN_RECORD="${CHALK_RUN_RECORD:-$(mktemp -d)/run-record.json}"
cd "$(dirname "$0")/.."
app=build/RecoveryFocusCheck.app
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" checks
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
  overlay/AreaCapture.swift overlay/DatabaseWindow.swift overlay/Reader.swift overlay/ChalkboardWindow.swift \
  overlay/Overlay.swift overlay/Scoring.swift overlay/SessionRuns.swift overlay/Lens.swift overlay/RecoveryCheck.swift -o "$app/Contents/MacOS/RecoveryFocusCheck"
sed -e 's/workspace1140/workspace1140.recoverytest/' -e 's/Chalk Lens 1.14.1/Lens Recovery Test/' -e 's/>ChalkLens</>RecoveryFocusCheck</' overlay/Info.plist >"$app/Contents/Info.plist"
codesign --force --sign - "$app"
if [[ "${1:-}" != --compile ]]; then "$app/Contents/MacOS/RecoveryFocusCheck" --focus; fi
