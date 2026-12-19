#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
source ./mac-bundle.sh
for input in era_points.py history/league.zip history/league-tree.txt research.py results.py shooting.py overlay/true_minutes.py explorer.html history/roster.json.gz history/shooting.json.gz inputs/*.csv inputs/*.json inputs/*.txt inputs/sessions/*.csv; do
    if [[ ! -f build/nba.sqlite || ! -f build/Chalkboard.html || "$input" -nt build/Chalkboard.html ]]; then
        python3 research.py
        break
    fi
done
python3 overlay/export.py
app="build/ChalkLens.app"
mkdir -p build/modules
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
    overlay/Reader.swift overlay/Fixture.swift -o build/fixture
build/fixture --pages
# A local signature is specific to one build. Never replace a valid app
# when only the self-test changed or the packaged inputs are identical.
identity="${CHALK_LENS_SIGN_IDENTITY:--}"
sources=(overlay/AreaCapture.swift overlay/DatabaseWindow.swift overlay/Reader.swift overlay/ChalkboardWindow.swift overlay/Overlay.swift overlay/Scoring.swift overlay/SessionRuns.swift overlay/Lens.swift overlay/Launcher.swift)
resources=(build/league.zip build/Chalkboard.html build/ChalkLens.html build/overlay-data.json overlay/model.cjs overlay/ladder.cjs overlay/realistic.cjs build/history-index.json overlay/history.py overlay/ladder_book.py)
stamp=build/.chalklens-build
binary="$app/Contents/MacOS/ChalkLens"
fingerprint=$(
    {
        printf '%s\n' "$identity" "$(uname -m)"
        swiftc --version
        shasum -a 256 "${sources[@]}" "${resources[@]}" overlay/Info.plist overlay/build.sh mac-bundle.sh build/test-pages/page-{1..5}.{png,json}
    } | shasum -a 256
)
if unchanged_bundle; then
    echo "Unchanged $app (signature preserved)"
else
    stage_bundle
    swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
        "${sources[@]}" -o "$next/Contents/MacOS/ChalkLens"
    for i in 1 2 3 4 5; do
        cp "build/test-pages/page-$i.png" "$next/Contents/Resources/Preview-$i.png"
        cp "build/test-pages/page-$i.json" "$next/Contents/Resources/Preview-$i.json"
    done
    cp overlay/Info.plist "$next/Contents/Info.plist"
    cp "${resources[@]}" "$next/Contents/Resources/"
    install_bundle
fi
if [[ "${1:-}" == "--check" ]]; then
    check="build/ChalkLensSelfTest.app"
    mkdir -p "$check/Contents/MacOS" "$check/Contents/Resources"
    cp build/test-pages/page-*.png build/overlay-data.json overlay/model.cjs overlay/ladder.cjs overlay/realistic.cjs "$check/Contents/Resources/"
    # Include a local replay only on explicit opt-in, never in the main app.
    for ext in png matched.json; do
        name="lens-replay-test.$ext"
        if [[ "${CHALK_LENS_TEST_REPLAY:-0}" == 1 ]]; then
            cp "build/$name" "$check/Contents/Resources/$name"
        else
            rm -f "$check/Contents/Resources/$name"
        fi
    done
    sed -e 's/chalklens.workspace1140/chalklens.workspace1140.selftest/' -e 's/Chalk Lens/Chalk Lens Self Test/g' \
        -e 's/14\.0/14.4/' -e 's/<string>ChalkLens<\//<string>ChalkLensSelfTest<\//' overlay/Info.plist > "$check/Contents/Info.plist"
    swiftc -D STREAM_CHECK -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.4" \
        overlay/AreaCapture.swift overlay/Reader.swift overlay/ChalkboardWindow.swift overlay/Overlay.swift overlay/Scoring.swift overlay/StreamCheck.swift -o "$check/Contents/MacOS/ChalkLensSelfTest"
    codesign --force --sign - "$check"
    codesign --verify --strict "$check"
    echo "Built $check"
fi
