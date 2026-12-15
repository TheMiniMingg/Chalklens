#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app="build/ChalkRecorder.app"
mkdir -p "$app/Contents/MacOS" build/recorder-modules
cp recorder/Info.plist "$app/Contents/"
swiftc -parse-as-library -module-cache-path build/recorder-modules -target "$(uname -m)-apple-macos15.2" \
    recorder/Recorder.swift -o "$app/Contents/MacOS/ChalkRecorder"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
swiftc -parse-as-library -module-cache-path build/recorder-modules -target "$(uname -m)-apple-macos15.2" \
    recorder/Index.swift -o build/index-review
