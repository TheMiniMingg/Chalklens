#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/modules
for name in baseline build22 candidate; do
  flags=()
  src=overlay
  if [[ $name == baseline ]]; then src=../ChalkLens-1.13.3/overlay; flags=(-D BASE21); fi
  if [[ $name == build22 ]]; then src=../ChalkLens-1.13.4/overlay; flags=(-D BASE22); fi
  cat "$src/Overlay.swift" checks/FrameProbe.swift > "build/$name.swift"
  swiftc -parse-as-library -module-cache-path build/modules -target arm64-apple-macos14.0 \
    ${flags[@]+"${flags[@]}"} "$src/Reader.swift" "$src/ChalkboardWindow.swift" "build/$name.swift" -o "build/$name-probe"
  "build/$name-probe" "checks/$name.json" >"checks/$name.log"
  cat "checks/$name.log"
  if [[ ${1:-} == --baseline ]]; then break; fi
done
