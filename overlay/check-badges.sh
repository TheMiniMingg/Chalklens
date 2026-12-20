#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
  overlay/AreaCapture.swift overlay/Reader.swift overlay/ChalkboardWindow.swift overlay/Overlay.swift \
  overlay/Scoring.swift overlay/SessionRuns.swift overlay/BadgeRender.swift -o build/render
mkdir -p checks
build/render checks/badges.png
