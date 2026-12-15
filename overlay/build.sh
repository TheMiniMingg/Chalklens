#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 overlay/export.py
app="build/ChalkLens.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" build/modules
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
    overlay/Reader.swift overlay/Fixture.swift -o build/fixture
build/fixture --pages
for i in 1 2 3 4 5; do
    cp "build/test-pages/page-$i.png" "$app/Contents/Resources/Preview-$i.png"
done
cp overlay/Info.plist "$app/Contents/Info.plist"
cp build/ChalkLens.html build/overlay-data.json overlay/model.cjs build/history-index.json overlay/history.py "$app/Contents/Resources/"
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
    overlay/Reader.swift overlay/ChalkboardWindow.swift overlay/Overlay.swift overlay/Scoring.swift overlay/Lens.swift -o "$app/Contents/MacOS/ChalkLens"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
echo "Built $app"
if [[ "${1:-}" == "--check" ]]; then
    check="build/ChalkLensSelfTest.app"
    mkdir -p "$check/Contents/MacOS" "$check/Contents/Resources"
    cp build/test-pages/page-*.png build/overlay-data.json overlay/model.cjs "$check/Contents/Resources/"
    sed -e 's/design.minime.chalklens/design.minime.chalklens.selftest/' -e 's/Chalk Lens/Chalk Lens Self Test/g' \
        -e 's/<string>ChalkLens<\//<string>ChalkLensSelfTest<\//' overlay/Info.plist > "$check/Contents/Info.plist"
    swiftc -D STREAM_CHECK -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.4" \
        overlay/Reader.swift overlay/ChalkboardWindow.swift overlay/Overlay.swift overlay/Scoring.swift overlay/StreamCheck.swift -o "$check/Contents/MacOS/ChalkLensSelfTest"
    codesign --force --sign - "$check"
    codesign --verify --strict "$check"
    echo "Built $check"
fi
