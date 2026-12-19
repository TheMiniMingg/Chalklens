#!/bin/bash
set -euo pipefail
# Never let a check reach the user's own ladder book or win record.
export CHALK_LADDER_BOOK="${CHALK_LADDER_BOOK:-$(mktemp -d)/ladder-book.sqlite}"
export CHALK_RUN_RECORD="${CHALK_RUN_RECORD:-$(mktemp -d)/run-record.json}"
cd "$(dirname "$0")/.."
app=build/StabilityCheck.app
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" checks
swiftc -D STABILITY_CHECK -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.4" \
  overlay/AreaCapture.swift overlay/DatabaseWindow.swift overlay/Reader.swift overlay/ChalkboardWindow.swift \
  overlay/Overlay.swift overlay/Scoring.swift overlay/SessionRuns.swift overlay/Lens.swift overlay/StabilityCheck.swift -o "$app/Contents/MacOS/StabilityCheck"
sed -e 's/workspace1140/workspace1140.stability/' -e 's/Chalk Lens 1.14.1/Lens Synthetic Window/' -e 's/>ChalkLens</>StabilityCheck</' overlay/Info.plist >"$app/Contents/Info.plist"
cp build/ChalkLens.app/Contents/Resources/{ChalkLens.html,model.cjs,ladder.cjs,realistic.cjs,overlay-data.json,Preview-*.png} "$app/Contents/Resources/"
cp overlay/ladder_book.py "$app/Contents/Resources/"
codesign --force --sign - "$app"
if [[ "${1:-}" != --compile ]]; then "$app/Contents/MacOS/StabilityCheck"; fi
