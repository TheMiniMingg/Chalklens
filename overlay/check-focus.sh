#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app=build/RecoveryFocusCheck.app
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" checks
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
  overlay/AreaCapture.swift overlay/DatabaseWindow.swift overlay/Reader.swift overlay/ChalkboardWindow.swift \
  overlay/Overlay.swift overlay/Scoring.swift overlay/SessionRuns.swift overlay/Lens.swift overlay/RecoveryCheck.swift -o "$app/Contents/MacOS/RecoveryFocusCheck"
sed -e 's/workspace1140/workspace1140.recoverytest/' -e 's/Chalk Lens 1.14.0/Lens Recovery Test/' -e 's/>ChalkLens</>RecoveryFocusCheck</' overlay/Info.plist >"$app/Contents/Info.plist"
codesign --force --sign - "$app"
if [[ "${1:-}" != --compile ]]; then "$app/Contents/MacOS/RecoveryFocusCheck" --focus; fi
