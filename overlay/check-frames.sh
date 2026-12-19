#!/bin/bash
# Offline: which picture changes hide the badges. Nothing is opened or captured.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d build/.frames.XXXXXX)
trap 'rm -rf "$work"' EXIT
mkdir -p build/modules
cat overlay/Overlay.swift overlay/FrameCheck.swift > "$work/FrameCheck.swift"
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
  overlay/Reader.swift overlay/ChalkboardWindow.swift "$work/FrameCheck.swift" -o "$work/frame-check"
"$work/frame-check"
# What the board asks for, read from the boxes of a whole screen.
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
  overlay/Reader.swift overlay/ChalkboardWindow.swift overlay/BoundsCheck.swift -o "$work/bounds-check"
"$work/bounds-check"
