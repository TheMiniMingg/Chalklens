#!/bin/bash
# Offline: what Lens reads from the game's result and end screens for the ladder
# book, the end-screen counts it passes on, and the end-screen log. Nothing is
# opened or captured; the log goes to a temporary folder.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d build/.screens.XXXXXX)
trap 'rm -rf "$work"' EXIT
mkdir -p build/modules
export CHALK_RUN_RECORD="$work/run-record.json" CHALK_LADDER_BOOK="$work/ladder-book.sqlite" CHALK_END_LOG="$work/end-screens"
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
  overlay/Reader.swift overlay/SessionRuns.swift overlay/GameScreensCheck.swift -o "$work/game-screens-check"
"$work/game-screens-check" overlay/screen-frames.json
# Session runs still behave as in 1.14.1.
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
  overlay/Reader.swift overlay/SessionRuns.swift overlay/SessionRunsCheck.swift -o "$work/session-runs-check"
"$work/session-runs-check"
