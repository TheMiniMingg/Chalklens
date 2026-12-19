#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
  overlay/AreaCapture.swift overlay/Reader.swift overlay/ChalkboardWindow.swift overlay/Overlay.swift \
  overlay/Scoring.swift overlay/PanelCheck.swift -o build/offscreen-panel-check
build/offscreen-panel-check
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
  overlay/StorageCheck.swift -o build/storage-check
build/storage-check
