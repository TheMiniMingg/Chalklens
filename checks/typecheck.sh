#!/bin/bash
# Compile-time checks only. Never launch any of these native test targets.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/modules
shared=(overlay/{AreaCapture,Reader,ChalkboardWindow,Overlay,Scoring}.swift)
panel=(overlay/{DatabaseWindow,SessionRuns,Lens}.swift)
for check in Stream Panel Stability Ladder; do
  config=()
  case "$check" in
    Stream) config=(-D STREAM_CHECK);;
    Stability) config=(-D STABILITY_CHECK "${panel[@]}");;
    Ladder) config=("${panel[@]}");;
  esac
  swiftc -typecheck -parse-as-library -module-cache-path build/modules -target arm64-apple-macos14.4 "${shared[@]}" ${config[@]+"${config[@]}"} "overlay/${check}Check.swift"
  echo "PASS ${check}Check typecheck only (no launch)"
done
