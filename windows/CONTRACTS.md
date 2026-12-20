# Chalk Lens for Windows: module contracts (v0.1)

Owner of this file and of `windows/app/`: the lead thread ("Build Lens for friends' Windows PCs").
Change a contract only through the lead; say what changed in the PR.

Mac reference: `overlay/` at **f668678** (branch `lens-1.14.4-capture`, Lens 1.14.4 build 30: fada535, the cash-out math fixes, and its recheck fixes; was a1c2ffa).
When Mac 1.14.4 merges, the pin moves to that merge commit (see `MAC_PIN`). The Windows code never
imports from `overlay/` at run time: it copies what it needs into `windows/` with
`scripts/sync-mac.cjs`, which records the source commit and file hashes.

## Scope

Every user-facing feature of Mac 1.14.4 **minus all data recording**:

- Kept: live overlay on the phone mirror window (badges, ★ yellow, ◆ teal, orange ring on a
  less-sure ★, close-call lines, blink on panel click), answer-first live panel with its
  switches (Needs, Stats, Est, Who), text size, cash-out tip in the panel and on the game
  (Play safe / Max EV), Typical this round, Open board (screenshots), card lookup ("history"
  action, read-only over the bundled league data).
- Dropped (recording): ladder book, SOLVED, My picks, Picks by player, Real odds, History
  store and Review of saved rounds, Runs list and record file, end-screen log, pick log,
  `historyStore`, `runs`, `ladder`, `bookMarks`, `bookmark` actions and their callbacks.
- Dropped for v0.1 (Mac-only or later): area capture (`area`), macOS settings (`settings`),
  sample preview (`preview`). The panel hides their controls on Windows.
- No Python at run time. No personal data in the app or in the release (no nba.sqlite, no
  History, no recordings, no ladder book). `league.zip` and `nba.sqlite` stay release assets
  of v1.14.0 and are never committed.

## Layout

| Folder | Owner thread | What |
|---|---|---|
| `windows/app/` | lead | Electron main: window picker, live pipeline, panel host + preload, native Win32 calls, Open board, settings, packaging |
| `windows/reader/` | "Build PC card reader for mirror window" | capture of the chosen window, change detection, OCR (PaddleOCR on ONNX), Reader rules, LiveBoard, replay source |
| `windows/overlay/` | "Build PC overlay window" | transparent click-through overlay over the mirror, badge and tip drawing, `tipSpot` |
| `windows/engine/` | "Build PC panel and odds engine" | odds engine: model.cjs + ladder.cjs + realistic.cjs + data, player lookup in JS |
| `windows/panel/` | "Build PC panel and odds engine" | the panel page (Mac page API kept), recording UI removed |
| `windows/shared/` | lead | `mark.js` (rank, ★/◆ rules), `contracts.js` (validators), small fixtures |
| `windows/test/` | everyone | `node --test` suites; CI runs them on Windows |

Branches: each module thread works on `win-reader`, `win-overlay`, `win-panel` (engine + panel)
and opens PRs into **`windows-dev`**. Nothing goes to `main` until the audits pass and the user
says so. Release tags: `windows-vX.Y.Z`; asset `ChalkLens-Windows-X.Y.Z.zip`. Mac tags and
assets are never touched.

Code style: CommonJS, Node 22 / Electron 45, no TypeScript build step, no network at run time.
Every module's pure logic runs under plain `node --test` on Linux (cloud) with no Electron.

## Shared types

**Box** (OCR text box), exactly the Mac `Reader.read` format:
`{t: string, x, y, w, h: number}`; normalized 0..1 to the **content image** (below), `x,y` is
the top-left corner, `y` grows downward. Extra keys allowed (`s` = OCR score). A retried read
may end with an evidence entry carrying `priorTerms` (Mac `Reader.retryEvidence`).

**Content image**: the phone screen inside the mirror window. The reader crops the mirror
window's frame to the phone screen (no title bar, no letterbox bars) and OCRs that crop, so the
Mac rules (which expect the Chalkboard screen) hold. `content` = `{x, y, w, h}` in pixels of the
captured window frame; `frameSize` = `{w, h}` of that frame.

Mac frames include the Chalkboard window's title bar (the "Chalkboard" title box sits at
y ≈ 0.02, see `overlay/badge-cases.json`), so a crop without it shifts every y by about 5%.
Rules that use absolute positions (Frames buttons band rows 320..<360 of 360, clock region,
`tipSpot` label maxY < 0.4, the tip's top-edge fallback) must be re-checked on crops. The
reader thread owns that check and writes down any threshold it changes; the overlay thread
does the same for `tipSpot`.

**LiveCard** `{name, pace, defense, minutes, era, pid|null, ppg|null}` and **Mark**
`{card, reason?, left, right, y, height, rate?, line, over, n, estimate?, small?, top?, bottom?, typical?}`:
exactly the JSON of Mac `Scoring.score` (Chalk.overlayFrame marks + `typical`). Positions
normalized to the content image. Ranking, ★ (`'top'`), ◆ (`'near'`) and rings come only from
`shared/mark.js` (port of Mark/BadgeView rules).

## Reader (`windows/reader/index.js`)

```js
const reader = require('../reader');
const ocr = reader.createOcr({ modelsDir });     // ONNX in a worker or utilityProcess, never blocks main
await ocr.ready;                                  // rejects with an Error the panel can show
ocr.isReady;                                      // true once ready resolved (sync check in the live loop)
const boxes = await ocr.read(image);               // image = {width, height, data: Uint8Array, format: 'rgba'|'bgra'}; the reader picks its own zoom: fitZoom, the phone screen to about 2,052 px tall (1x-4x; 2x on the reading test's 1,026 px screens)
const big = await ocr.read(image, { scale: 2 });   // Mac magnifiedRead: twice the reader's normal zoom
// Boxes come back tidied (reader/tidy.js): each "Next payout" / "Cash out" label is followed by
// the multiplier under it and dropped spaces are put back, as Vision reads them, so Reader.terms and
// the panel's Ladder.context see labelled payouts. reader.tidy(boxes) is exported for tests and replays.
ocr.close();

reader.rules.round(boxes)        // {state:'known', number} | {state:'missing'} | {state:'ambiguous'}
reader.rules.hint(boxes)         // same strings as Mac Reader.hint (e.g. 'Show names, years and all hints', 'Results…')
reader.rules.terms(boxes)        // same keys/values as Mac Reader.terms: {now?, next?, picks?, remaining?} arrays of numbers
reader.rules.top(boxes)          // boolean
reader.rules.clock(boxes)        // {rect:{x,y,w,h}, indices:[start,end]} | null
reader.rules.retryEvidence(first, retry) // boxes
new reader.LiveBoard()           // .accept(marks, boxes) -> marks, .best (Rank|null), .warning (string|null), .reset()

const cap = reader.capture({ sourceId, hwnd }, {
  onFrame(f),    // f = {token, image, content, frameSize, at}; only frames that changed (Mac Frames.sameBoard rules, buttons band and clock mask);
                 // frameSize = the whole captured frame, content = the phone screen in that frame's pixels
  onBlank(token),// unusable/placeholder frame (Mac deliver(nil)): clear badges
  onActivity(at),// any pixel buffer, for the 15 s silence watchdog
  onEnded(err),  // capture stopped (window closed, access lost)
});
cap.current(boxes, token);       // does the read of frame `token` still count (reader/checks.js): its token is the newest, or every
                                 // newer frame changed only inside the clock and button band that read found, or (on a board, hint
                                 // 'Show names, years and all hints') only outside the text boxes that read found (a tap)
cap.clockOnly(boxes, token);     // the first two only: the newest frame shows the same board and needs no new read
cap.setClock(boxes, token);      // for a read that counts: mask its clock, and move the button band to the bar labels it found
                                 // (14 rows above the topmost; the fixed rows 320-360 of 360 until one is read)
cap.stamp;                       // current token
cap.stop();

reader.replay(folderOrVideo, sameCallbacks) // test source: plays saved frames through the same path
```

## Engine (`windows/engine/index.js`)

```js
const engine = require('../engine').create({ dataDir });
const { marks, archive } = await engine.score(boxes, round); // round 1..8 or 0
```
`marks` equals Mac `Scoring.score(boxes, extra, 'rs', round).marks` including the on-demand
player lookup (Mac history.py over league.zip, ported to JS). `archive` is what Mac sends the
panel with `lensArchive`; the host forwards it. `engine.lookup(keys)` answers the panel's
`history` action (`[[pid, era], ...]`, 1-10 keys) with the same entries as Mac history.py.

## Overlay (`windows/overlay/index.js`)

```js
const overlay = require('../overlay').create({ native, ownWindows });  // native = require('../app/native'); ownWindows() -> Lens's own hwnds
overlay.follow({ hwnd, content, frameSize });  // place over the mirror window; track moves/resizes (>=10 Hz); show only while the mirror is visible and
                               // the foreground window is the mirror or one of ownWindows() (Mac: only while Chalkboard is in front)
overlay.marks(marks, best);    // draw badges; best = LiveBoard.best (null in Open board)
overlay.clear();               // on every changed or blank frame, before reading (Mac hides badges at once)
overlay.hint(text | null);     // status text ('Waiting for cards', warnings): kept in status().hint, not drawn on the
                               // game (Mac live mode never draws it); create({drawHints: true}) draws the pill
overlay.tipSpot(spot | null);  // spot = overlay.tipSpotOf(boxes) = {area, cover} (port of GameScreens.tipSpot, 03cbdc3),
                               // normalized to content; null keeps the last spot (the header is pinned)
overlay.cashTip(tip | null);   // {title<=40, detail<=60, round 2..8, line}; dropped when marks change line or clear
overlay.flash(card);           // white ring blinks 3x on that card's badge
overlay.emphasize(on);         // badgeEmphasis
overlay.stop();
overlay.status();              // {state: 'shown'|'background'|'minimized'|'hidden'|'gone'|'stopped', visible, bounds, hint, error?}
require('../overlay').tipSpotOf(boxes) // {area: rect, cover: rect} | null; area = room right of the line, cover = "Next payout" + multiplier
```
The overlay window is transparent, frameless, always on top, `setIgnoreMouseEvents(true)`,
never takes focus, and is excluded from capture (`setContentProtection(true)`) so Lens never
reads its own badges. Rules, Mac differences and checks: `overlay/README.md`.

## Native (`windows/app/native.js`, lead)

`windowRect(hwnd)` -> `{x, y, w, h}` physical px (DWM extended frame bounds) or null;
`clientRect(hwnd)` -> the client area (no title bar or borders) in physical screen px, or null;
`dipRect(hwnd)` -> same in Electron DIP; `isMinimized(hwnd)`, `isVisible(hwnd)`,
`foreground()` -> hwnd, `processName(hwnd)`, `title(hwnd)`. Off Windows (tests) it returns a
fake you can drive.

## Panel host (`windows/panel/` <-> `windows/app/`)

- One built page with data inline. Loaded from `file://` with `contextIsolation: true`,
  `sandbox: true`, `nodeIntegration: false`.
- Page -> host: the preload exposes `window.webkit.messageHandlers.lens.postMessage(body)`
  (so Mac panel.js runs unchanged) and the alias `window.lensBridge.postMessage(body)`.
- Actions the host handles: `attach`, `choose`, `stopOverlay`, `hideControls`, `resetBoard`,
  `cashTip`, `flashCard`, `badgeEmphasis`, `pin`, `details`, `paste`, `image`, `open`,
  `cancelRead`, `history`, `database` (later). Others are ignored.
- Host -> page (via `executeJavaScript` with JSON arguments): `configureLens(version, available, canCapture)`,
  `restorePanel(null, keepPinned)`, `panelHasContent()`, `readerReady(ok)`, `waitingForReader()`,
  `message(text)`, `overlayStatus(text)`, `choosingWindow()`, `overlayEnded(notice, needsAccess, choose)`,
  `invalidateLive(generation)` (host waits for 2 animation frames), `liveFrame(rows, round, reset, terms, generation, top)`,
  `lensResult(payload)`, `lensArchive(entries)`, `details(bool)`.
- The host checks `cashTip` and `flashCard` exactly like Mac Lens.swift: live session only,
  same generation, round and line as the frame on screen; anything else takes the tip down.

## Live pipeline (lead, `windows/app/live.js`) - port of Overlay.changed + Lens.take/publish

1. `onFrame` -> `overlay.clear()`, host `invalidateLive(++generation)`; keep only the newest frame.
2. Worker loop: wait 75 ms, take the newest frame, `ocr.read(image)`; drop it unless `cap.current(boxes, token)`
   (Mac: only the newest frame counts; a Windows read can outlast the clock tick and a tap). No glimpses: nothing
   is recorded. After an accepted read the newest frame is read next unless `cap.clockOnly(boxes, token)`.
3. `cap.setClock(boxes, token)`; `engine.score(boxes, round)`.
4. No marks and hint is 'Show names, years and all hints' -> `ocr.read(image, {scale: 2})`,
   `rules.retryEvidence`, score the enlarged read.
5. `LiveBoard.accept(marks, boxes)`; `overlay.marks(marks, board.best)`; panel
   `liveFrame(rows, round, reset, terms, generation, top)` with `reset = hint starts with 'Results'`;
   `overlay.tipSpot(tipSpotOf(boxes))` when there are marks; status text as on Mac.
6. Window closed/minimized or 15 s with no pixels -> stop with the Mac messages.

## Tests and audits

- Each module ships `node --test` suites under `windows/test/<module>/` that run on Linux.
- Parity fixtures: `overlay/screen-frames.json`, `overlay/badge-cases.json` (in repo). The 2,047
  Dec 15 frames and their OCR live in project files (`windows-lens/reading-test/`), never in git
  or in the app.
- Audits after integration: reading on mirror windows, odds/marks parity with Mac on the same
  boxes, badges and tip placement on the mirror, panel actions, install from the zip on a clean
  Windows, and a scan that the zip holds no personal data.
