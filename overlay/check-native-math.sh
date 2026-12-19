#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/modules checks
flags=(-parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0")
swiftc "${flags[@]}" overlay/InvalidCheck.swift -o build/invalid-check
swiftc "${flags[@]}" overlay/AreaCapture.swift overlay/DatabaseWindow.swift overlay/Reader.swift overlay/ChalkboardWindow.swift overlay/Overlay.swift overlay/Scoring.swift overlay/SessionRuns.swift overlay/Lens.swift overlay/LadderCheck.swift -o build/ladder-check
if [[ "${1:-}" != --compile ]]; then
  build/invalid-check --base
  build/invalid-check
  build/ladder-check
fi
