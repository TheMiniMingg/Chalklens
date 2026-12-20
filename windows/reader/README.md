# Card reader (Windows)

Reads the phone mirror window (scrcpy, an AirPlay receiver, an emulator) and
hands the live loop (`app/live.js`) what the Mac reader hands Lens: text boxes,
the round, the hint line, the payout terms, the clock, and the board kept across
frames. Port of the Mac reader in `overlay/` at **a1c2ffa** (1.14.4) without
anything that records data: no ladder book, no History, no end-screen or pick
logs, no run record, no glimpses, no LiveTrace. Interface: `CONTRACTS.md`
(Reader).

| File | What | Mac source |
| --- | --- | --- |
| `index.js` | the module's exports | |
| `capture.js` | live capture, main process: hidden window, grant, port, window place | `Overlay.start`, `Frames` |
| `capture.html`, `capture-page.js`, `capture-preload.js` | the hidden capture page | `Frames.stream` |
| `pipeline.js` | one frame's path: activity, blank, crop, change check, copy (page and replay share it) | `Frames.acceptImage` |
| `frames.js` | 216 x 360 gray thumbnail, `sameBoard`, tokens, clock mask, button band, frame history | `Frames` |
| `checks.js` | does a finished read still count (`cap.current`, `cap.clockOnly`, `cap.setClock`), shared by capture and replay | (Windows only) |
| `crop.js` | phone screen inside the mirror window | (Windows only) |
| `replay.js` | saved frames or a video through the same path | |
| `ocr.js`, `ocr-worker.js`, `paddle.js` | PaddleOCR on onnxruntime-node in a worker | `Reader.read` (Vision) |
| `rules.js` | `round`, `hint`, `terms`, `top`, `clock`, `clockRegion`, `clockEvidence`, `retryEvidence` | `Reader` |
| `tidy.js` | header and pick-instruction text in Vision's shape: a payout label followed by its multiplier, dropped spaces put back (applied to every `ocr.read`) | (Windows only) |
| `liveboard.js` | one board's round, line and card hints across frames | `LiveBoard` |
| `png.js` | PNG decoder for replays and tests | |
| `fetch-models.cjs` | downloads the models, checks SHA-256 | |

## Text reader

PaddleOCR, the engine that passed the Windows reading test
(`windows-lens/reading-test/REPORT.md` in project files): PP-OCRv4 mobile
detection (as bundled in rapidocr_onnxruntime 1.4.4), PP-OCRv5 Latin mobile
recognition (GreatV/oar-ocr v0.3.0), no angle classifier, the frame zoomed 2x.
`paddle.js` reproduces RapidOCR 1.4.4's pre- and post-processing step by step
(side limits, DB post-process with dilation, unclip through Clipper, box
order, crop and rotate, CTC decode) with opencv.js and clipper-lib, including
Python's round-half-even, NumPy's float32 casts and pyclipper's integer corners.

Checked on the 2,047 Dec 15 frames against the Python reader the reading test used:
same text on all 2,047, box corners identical on 1,984 and within one pixel on
63 (two equal boxes can then swap order); the Reader rules give identical answers
on all 2,047; scored against the hand logs it matches the reading test exactly
(line 605/605, round 605/605, names 1,230 known and 0 unknown, PPG 1,215 right,
15 blank, 0 wrong; 202 end screens the same).

`ocr.read(image)` zooms the phone screen to 2,052 px tall (`fitZoom`, 1x to
4x): the size the reading test passed with (the Mac window's 1,026 px phone
area at 2x), so text keeps its tested size in any mirror window. On the board
frames shrunk to 70% (a 403 x 718 phone screen, like the cloud test desktop's
mirror), a fixed 2x read Jason Terry's 17.1 as 7.1 twice (PPG 1,184 right, 44
blank, 2 wrong); the fitted zoom gave 1,215 right, 15 blank, 0 wrong, the same
as full size. `ocr.read(image, {scale: 2})` is the Mac's magnified retry: twice
the fitted zoom with the detector's size cap raised to match. On the one 70%
frame where the line was missed it found the line (22.5) and all 4 cards; the
same zoom without raising the cap, or half the zoom, did not. The retry only
runs on a board frame with no badges (0 of 605 at full size, 1 of 605 at 70%).

Read time (21 board frames each, the app's worker with 3 threads, 4 cloud
cores, nothing else running): 403 x 718 phone screen (70% window) median
1,074 ms (max 1,458), fixed 2x there 697 ms; 576 x 1,026 (Mac size) 951 ms
(max 1,022); 806 x 1,436 (140%) 893 ms (max 1,151). The fitted zoom costs
about half again on small windows, for the text size that was tested.

Closing: `await ocr.close()` lets the read in progress finish, drops queued
reads, frees the models and ends the worker. Ending the worker inside an
onnxruntime run aborts the whole process (`terminate called after throwing an
instance of 'Napi::Error'`), so the app quits only after `close()` settles.
Models: `npm run fetch-models` (pinned URLs and SHA-256, never committed;
packaging copies `reader/models` to `resources/models`).

## Live capture

`capture({sourceId, hwnd}, callbacks)` opens a hidden window (`show: false`,
sandboxed, context isolation, no Node) in an in-memory session (`lens-capture`,
no `persist:`). The session's display-media handler grants exactly the picked
source, video only, only to that page; every other request is denied. Main
starts the page with `executeJavaScript(..., userGesture = true)` because
Chromium wants a user activation for `getDisplayMedia`; if that still fails the
page falls back to `getUserMedia` with `chromeMediaSource: 'desktop'` (Electron
45 still takes window ids there). Frames are read with
`MediaStreamTrackProcessor` at up to 24 fps (the Mac stream rate).

Every 250 ms main sends the window's place (`native.windowRect`,
`native.clientRect`, physical px). The page maps the client area into the frame
by the frame/window size ratio (so a scaled stream still lines up), then trims
black bars in pairs (top with bottom, left with right, only as deep as the
shallower one, so an Android navigation bar is never cut). It looks again when
the frame size or the window's place changes and once a second; a different
crop is taken at once after a size or place change, else after 3 checks agree.

`f.frameSize` is the whole captured frame and `f.content` the phone screen in
that frame's pixels; the overlay maps both onto the window by ratio.

Messages to main go over a `MessagePort` without a transfer list: Electron 45
silently drops a renderer message that transfers an `ArrayBuffer` to a
`MessagePortMain`, so the frame is copied (structured clone). Only changed
frames are sent.

## Reads slower than the board clock

Every board shows a countdown clock that changes once a second, and a Windows
read takes about that long (0.9 s alone on 4 cloud cores). Under the Mac rule (a
read counts only while its frame is the newest, and only such a read may mask
the clock) a read is overtaken by the next tick before it can mask the clock,
so no board would ever show. Windows keeps the thumbnails of the last 16 frames
(`frames.History`, kept in the page and, from the thumbnails sent with each
frame, in main): a read of frame T still counts, and may set the clock mask,
when every newer frame equals T outside the clock that read found (and the
button band), with no blank or crop change in between. `cap.current(boxes,
token)` answers that for the live loop. On the two recordings' change events,
simulated with reads of 0.95 to 1.6 s, the Mac rule shows 14 to 29 of 31-35
boards per recording and this rule shows every board.

## Button band from the read (Android nav bar)

A mirrored Android phone can show its nav or gesture bar under the app. That
pushes the button bar, and its looping SUBMIT / CASH OUT shine, up out of the
fixed rows 320..<360 (PC reader audit S2: a 24 px bar under a 1,026 px screen
gave a changed frame every 1.6-2.7 s). So once a read finds a bar label
(`SUBMIT`, `CASH OUT`, `SELECT`, `PICK n`, `CONTINUE`, `PLAY AGAIN`, `SKIP`,
in the bottom fifth), the band runs from 14 rows above the topmost label to
the bottom of the screen (`frames.buttonBand`), in change detection and in the
frame history. Until then, and after a new crop, the fixed band holds. On the
Dec 15 recordings the labels' tops are at rows 333.5-336, so the band starts at
row 320 (473 crop reads), 321 (554) or 322 (1), never above the Mac's 320: no
more card text falls inside it than on the Mac. The audit's nav-bar test (a
board's frames with 0, 16, 24 and 48 px of bar drawn under the screen, every
changed frame read as the app does) now gives the same changed frames at every
bar height and 0 that differ only by the shine: board 29 (604032) 89 at each,
band from row 321, 316, 313, 306; board 86 (DD965B) 148 at each (it was 148,
148, 168 and 169, with 16 and 17 shine-only, at 24 and 48 px).

## A tap while a read runs

A tap highlights a card or changes a button, which is a changed frame outside
the clock, and under the clock rule above it threw away the read in flight
(whole-app audit 2 S2). On a board (the read found "Line to beat"), a read
also counts when every newer frame differs from the read's frame only outside
the text boxes that read found (one thumbnail pixel of margin, without the
clock and the button band): the text it saw is still on screen, unchanged
(`History.textSame`). A scroll, a new board, a result screen or a dimmed screen
changes that text and still drops the read. After such a read the newest frame
is still read (`cap.clockOnly` is false), so a card dealt into an empty spot is
picked up by the next read.

Checked on the Dec 15 recordings with the first reader audit's live
simulation (every changed frame through this capture code and `app/live.js`,
reads padded to 2.0, 2.5 or 3.5 s), against the hand-checked boards. Saved
reads stand in for OCR in the full runs (the read of the nearest earlier saved
frame, up to about 1 s older); one segment ran the real reader on each exact
frame. Wrong names or line: 0 in every run.

| Run | Boards with badges, clock rule only | With the tap rule |
|---|---|---|
| 604032, 2.0 s | 31/31 | 31/31 (first badge sooner on 15, later on 1) |
| 604032, 2.5 s | 20/31 | 27/31 |
| 604032, 3.5 s | 14/31 | 20/31 |
| DD965B, 2.0 s | 35/35 | 35/35 (sooner on 20, median 1.9 s) |
| DD965B, 2.5 s | 32/35 | 30/35, 34/35 on a re-run (timing races) |
| DD965B, 3.5 s | 19/35 | 24/35 |
| DD965B boards 57-70, real reads, 2.5 s | 11/14 | 12/14 (sooner on 9, median 2.4 s; the R6 board at 12.7 s, was 15.1 s) |

A 64-frame history instead of 16 changed nothing at 3.5 s (20/31, 24/35):
the frames a slow read misses change its text anyway.

## Positions on a crop (thresholds)

The Mac reads the Chalkboard window with its title bar (64 of 1,090 rows on
the recordings); Windows reads the phone screen alone, so every y moves by
about 6%. Rules re-checked on title-bar-free crops of the recordings:

- **Buttons band** (rows 320..<360 of 360 skipped by the change check): the
  SUBMIT shine fills rows 327..<352 with the title bar and 325..<351 on the
  crop. Still inside: **unchanged** until a read finds the buttons (see
  "Button band from the read" above).
- **Clock** (`x >= 0.68`, `maxY <= 0.18`): on crops the corner covers a little
  more of the header (to the top of the scoreboard row), which holds no
  `m:ss` text: **unchanged**, same answers on all frames.
- `tipSpot` belongs to the overlay thread.

## Replay

`replay(folderOrVideo, callbacks, opts)` plays PNG frames (name order) or a
video (ffmpeg at `opts.fps`, default 24) through `pipeline.js`, the same steps
as the live page (the thumbnail is sampled bilinearly, as the page's canvas
does with `imageSmoothingQuality = 'low'`). `opts.pace(event)` lets a test wait
for each read; `opts.windowRect`/`clientRect` or `opts.content` set the crop.

## Tests

- `node --test "test/**/*.test.js"` (plain Node, Linux): rules, LiveBoard,
  change check, clock history, crop, pipeline, capture main-side glue with a
  fake Electron, replay, PNG, model zip; the OCR worker test runs when
  `reader/models` exists.
- End to end on the cloud test desktop (`test/e2e/desktop.sh`):
  `DISPLAY=:91 LENS_NATIVE=x11 OCR=1 npx electron --no-sandbox --disable-gpu test/reader/e2e/capture-run.cjs`
  shares the "Pixel 8" window, reads changed frames, sets the clock mask and
  prints a summary.

## To check on a Windows PC (not testable in the cloud)

- Chromium's window capture (Windows Graphics Capture) should give the window's
  visible frame, the same box as `windowRect` (DWM bounds). If an old Windows
  falls back to the GDI capturer, the frame may include invisible borders and
  the client-area mapping is off by a few pixels.
- Whether the mouse pointer shows in the captured frames (`cursor: 'never'` is
  asked for; Chromium may ignore it). A pointer resting on the mirror does not
  matter; moving it over the cards can trigger extra reads.
- Speed of a read on a friend's PC (about 1 s on 4 cloud cores).
- A minimized mirror window sends no frames: the live loop's 15 s watchdog
  reports a stale stream, as on the Mac.
