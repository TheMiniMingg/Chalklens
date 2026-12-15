#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app="build/ChalkRecorder.app"
source ./mac-bundle.sh
mkdir -p build/recorder-modules
identity="${CHALK_RECORDER_SIGN_IDENTITY:--}"
stamp=build/.chalkrecorder-build
binary="$app/Contents/MacOS/ChalkRecorder"
fingerprint=$(
    {
        printf '%s\n' "$identity" "$(uname -m)"
        swiftc --version
        shasum -a 256 overlay/ChalkboardWindow.swift recorder/Recorder.swift recorder/Info.plist recorder/build.sh mac-bundle.sh
    } | shasum -a 256
)
swiftc -parse-as-library -module-cache-path build/recorder-modules -target "$(uname -m)-apple-macos15.2" \
    recorder/Index.swift -o build/index-review
if unchanged_bundle; then
    echo "Unchanged $app (signature preserved)"
else
    stage_bundle
    cp recorder/Info.plist "$next/Contents/"
    swiftc -parse-as-library -module-cache-path build/recorder-modules -target "$(uname -m)-apple-macos15.2" \
        overlay/ChalkboardWindow.swift recorder/Recorder.swift -o "$next/Contents/MacOS/ChalkRecorder"
    install_bundle
fi
if [[ "${1:-}" == "--check" ]]; then
    check="build/ChalkRecorderSelfTest.app"
    mkdir -p "$check/Contents/MacOS"
    sed -e 's/design.minime.chalkrecorder/design.minime.chalkrecorder.selftest/' \
        -e 's/Chalk Recorder/Chalk Recorder Self Test/g' \
        -e 's/<string>ChalkRecorder<\//<string>ChalkRecorderSelfTest<\//' recorder/Info.plist > "$check/Contents/Info.plist"
    swiftc -D RECORDER_CHECK -parse-as-library -module-cache-path build/recorder-modules -target "$(uname -m)-apple-macos15.2" \
        overlay/ChalkboardWindow.swift recorder/Recorder.swift recorder/RecordCheck.swift -o "$check/Contents/MacOS/ChalkRecorderSelfTest"
    codesign --force --sign - "$check"
    codesign --verify --strict "$check"
fi
