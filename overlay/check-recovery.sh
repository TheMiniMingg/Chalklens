#!/bin/bash
set -euo pipefail
# Never let a check reach the user's own ladder book or win record.
export CHALK_LADDER_BOOK="${CHALK_LADDER_BOOK:-$(mktemp -d)/ladder-book.sqlite}"
export CHALK_RUN_RECORD="${CHALK_RUN_RECORD:-$(mktemp -d)/run-record.json}"
cd "$(dirname "$0")/.."
mkdir -p build/modules checks
check=RecoveryCheck
binary=build/recovery-check
if [[ "${1:-}" == --blocked-load ]]; then
  check=LoadTimeoutCheck
  binary=build/blocked-load-check
  shift
fi
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
  overlay/AreaCapture.swift overlay/DatabaseWindow.swift overlay/Reader.swift overlay/ChalkboardWindow.swift \
  overlay/Overlay.swift overlay/Scoring.swift overlay/SessionRuns.swift overlay/Lens.swift "overlay/$check.swift" -o "$binary"
if [[ "${1:-}" != --compile ]]; then "$binary" "$@"; fi
