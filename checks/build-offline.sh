#!/bin/bash
# Run in a disposable copy. Compile only. No application, renderer or fixture launch.
set -euo pipefail
cd "$(dirname "$0")/.."
base=../ChalkLens-1.13.4
test "$(shasum -a 256 "$base/checks/pin.sha256" | cut -d' ' -f1)" = 60c392f3b3bbc9ec5cc4b156adf01dbece8240ef54ad455abde7dea52a488f4b
(cd "$base" && shasum -a 256 -c checks/pin.sha256 && codesign --verify --strict build/ChalkLens.app) >/dev/null
app=build/ChalkLens.app
test ! -e "$app" || { echo 'Use a fresh build directory. Existing app preserved.' >&2; exit 1; }
mkdir -p build/modules build/test-pages
res="$base/$app/Contents/Resources"
for name in overlay-data.json history-index.json league.zip; do cp "$res/$name" build/; done
for n in {1..5}; do
    for ext in png json; do cp "$res/Preview-$n.$ext" "build/test-pages/page-$n.$ext"; done
done
# Offline NBA tables only. Reuse the archived game-log and review payloads.
cp "$res/Chalkboard.html" "$base/build/era-points.json" "$base/build/nba.sqlite" build/
cp "$base"/checks/{era_points,points_coverage}.csv checks/
# Preserve the evaluation JSON literally.
python3 -I -B - "$res/ChalkLens.html" <<'PY'
from pathlib import Path
import sys
old=Path(sys.argv[1]).read_text()
tag='<script type="application/json" id="evaluations">'
assert old.count(tag)==1
ledger=old.split(tag)[1].split('</script>')[0]
Path('build/evaluations.json').write_text(ledger)
page=Path('overlay/panel.html').read_text()
for name in ['panel.css','model.cjs','ladder.cjs','journal.cjs','panel.js','scenario.js','review.js','runs.js']:
    key='%%'+name+'%%'
    assert page.count(key)==1
    page=page.replace(key,Path('overlay',name).read_text())
page=page.replace('%%EVALUATIONS%%',ledger).replace('%%DATA%%',Path('build/overlay-data.json').read_text())
Path('build/ChalkLens.html').write_text(page.replace('%%ERA_POINTS%%',Path('build/era-points.json').read_text()))
PY
sources=(overlay/AreaCapture.swift overlay/DatabaseWindow.swift overlay/Reader.swift overlay/ChalkboardWindow.swift overlay/Overlay.swift overlay/Scoring.swift overlay/SessionRuns.swift overlay/Lens.swift overlay/Launcher.swift)
grep -Fxq "sources=(${sources[*]})" overlay/build.sh
swiftc --version
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" "${sources[@]}" -o build/ChalkLens
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp build/ChalkLens "$app/Contents/MacOS/"
cp overlay/Info.plist "$app/Contents/"
cp "$res"/Preview-* build/{Chalkboard.html,ChalkLens.html,overlay-data.json,history-index.json,league.zip} overlay/{model.cjs,history.py} "$app/Contents/Resources/"
codesign --force --sign - "$app"
codesign --verify --deep --strict --verbose=2 "$app"
codesign -d --verbose=4 "$app"
node overlay/check-parity.cjs --app
(cd build && /usr/bin/zip -q -X -r ChalkLens-1.13.5-23.zip ChalkLens.app)
