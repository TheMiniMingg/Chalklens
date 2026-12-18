#!/bin/bash
# Offline recovery build. Never launch or install the app.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
mkdir -p build
out=$(mktemp -d "$PWD/build/lens.XXXXXXXX")
app="$out/ChalkLens.app"
resources="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$out/modules"

python3 -B lens/recover.py "$resources"
cp lens/Info.plist "$app/Contents/Info.plist"
swift=(/usr/bin/swiftc -parse-as-library -module-cache-path "$out/modules"
       -target "$(uname -m)-apple-macos14.0" -file-prefix-map "$PWD"=.)
"${swift[@]}" lens/Preview.swift -o "$out/preview"
"$out/preview" "$resources"
"${swift[@]}" -module-name ChalkLens \
    lens/{AreaCapture,DatabaseWindow,Reader,ChalkboardWindow,Overlay}.swift \
    lens/{Scoring,Lens,Launcher,SessionRuns,HistoryStore}.swift \
    -o "$app/Contents/MacOS/ChalkLens"

/usr/bin/codesign --force --sign - "$app"
/usr/bin/codesign --verify --strict --deep "$app"
printf '%s\n' "$app"
