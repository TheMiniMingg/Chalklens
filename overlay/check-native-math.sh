#!/bin/bash
set -euo pipefail
# Never let a check reach the user's own ladder book or win record.
export CHALK_LADDER_BOOK="${CHALK_LADDER_BOOK:-$(mktemp -d)/ladder-book.sqlite}"
export CHALK_RUN_RECORD="${CHALK_RUN_RECORD:-$(mktemp -d)/run-record.json}"
cd "$(dirname "$0")/.."
mkdir -p build/modules checks
flags=(-parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0")
swiftc "${flags[@]}" overlay/InvalidCheck.swift -o build/invalid-check
swiftc "${flags[@]}" overlay/AreaCapture.swift overlay/DatabaseWindow.swift overlay/Reader.swift overlay/ChalkboardWindow.swift overlay/Overlay.swift overlay/Scoring.swift overlay/SessionRuns.swift overlay/Lens.swift overlay/LadderCheck.swift -o build/ladder-check
# A bare binary: Bundle.main is build/, so the book helper goes beside it.
cp overlay/ladder_book.py build/
if [[ "${1:-}" != --compile ]]; then
  build/invalid-check --base
  build/invalid-check
  build/ladder-check
fi
