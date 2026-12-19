#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/modules
flags=(-parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0")
swiftc "${flags[@]}" overlay/{Reader,SessionRuns,SessionRunsCheck}.swift -o build/session-runs-check
build/session-runs-check --snapshot
swiftc "${flags[@]}" overlay/{Reader,ChalkboardWindow,BoundsCheck}.swift -o build/bounds-check
build/bounds-check
for name in overlay/{panel,review,runs,scenario}.js overlay/{ladder,journal,model}.cjs; do node --check "$name"; done
node --test overlay/check-runs.cjs
