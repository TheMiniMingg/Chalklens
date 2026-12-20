# Overlay (Windows)

The badges and the cash-out tip drawn on the phone mirror window. A port of what Mac
Lens 1.14.4 draws on Chalkboard (`overlay/Overlay.swift` BadgeLayout, BadgeView,
the Overlay class; `overlay/SessionRuns.swift` GameScreens.tipSpot; branch
`lens-1.14.4-capture` at **03cbdc3**, the final tip placement, and **fada535**,
build 30: the quiet tip and the tip's size order). The API is in
`../CONTRACTS.md` ("Overlay"). It records nothing and writes nothing to disk.

| File | Runs in | What |
|---|---|---|
| `index.js` | Electron main | the window: follows the mirror, shows/hides, sends scenes |
| `present.js` | main | what each badge says and how it is coloured (uses `shared/mark.js`) |
| `tipspot.js` | main | `tipSpotOf(boxes)`: where the tip goes (GameScreens.tipSpot) |
| `layout.js` | both | badge, tip and hint geometry (BadgeLayout, tipLayout) |
| `draw.js` | renderer | canvas drawing (BadgeView.draw, drawTip, the blink) |
| `renderer/` | renderer | `overlay.html` (CSP: own scripts only), sandboxed `preload.js`, `overlay.js` |

## What it draws (same as the Mac)

- One badge per card, right-aligned at `mark.right`, centred between the name and the
  first hint row (`top`/`bottom`), 10-18 pt from the years' text height, shrinking by
  0.5 pt to 9 pt to fit; never over text.
- Words: Typical in whole % when the round has it; else H to a tenth; `over/n` under
  5 games or all/none; `0 games`, `No log`, `No data`, `Hints?`, `Name?`, `Invalid`.
- ★ on the top card (`shared/mark.js` best/outline): yellow `#ffd60a` fill, dark text.
  A less-sure ★ gets the 2 pt orange ring. Close calls (◆) get the teal ring and fill.
  Few games: orange text. No rate: grey text. `emphasize(false)` turns ★/◆ off.
- The panel's click (`flash(card)`): a white 3 pt ring blinks 3 times, 0.22 s steps.
- The cash-out tip (R2-R8) over "Next payout" right of the line to beat: as big as fits,
  title up to 20 pt with the detail under it, else the title alone or on two lines,
  whichever fits the bigger title (Mac build 30, fada535); always hides the whole label
  and multiplier and nothing else (not the pick slot). It needs marks on the tip's line;
  another line or `clear()` takes it down. Without a spot it goes on the top edge in one
  13 pt line. A quiet tip (`quiet: true`, "Under the need") is drawn the same in the
  soft colours: title `#e9dccb`, detail `#b8ad9f` (Mac tipSoft/tipDim), not amber.

## Where Windows differs from the Mac, and why

1. **No SOLVED tag.** There is no ladder book on Windows.
2. **No hint pill on the game.** The Mac sets `view.hint = nil` in live mode; `hint()`
   text is kept in `status().hint` for the panel. `create({drawHints: true})` draws it.
3. **Shown while the mirror or a Lens window is in front** (Mac: while Chalkboard is
   in front). Clicking the panel keeps the badges up; any other app hides them. Where a
   Lens window above the mirror (in front, or pinned on top) covers the phone screen,
   that part of the overlay is cleared, so badges and the tip never sit on the panel
   (audit S1). A mirror that is itself always on top while the panel is in front would
   still show its badges under the cut; Lens cannot see that order.
4. **Placed on the phone screen inside the mirror window**: `content` (the crop of the
   captured frame) is mapped onto `native.dipRect(hwnd)`. This assumes the captured
   frame is the window's DWM extended frame bounds, like `native.windowRect` (the lead
   confirmed the reader captures the whole window). Tracking polls every 50 ms (the Mac
   follows window events and a timer), and each poll also compares the overlay's real
   bounds: a resize by Windows itself (a monitor with another scale) is put back, up to
   5 tries per placement (audit S2).
5. **Lifted on top each time the mirror comes to the front**, for mirror apps that are
   themselves always on top (scrcpy `--always-on-top`); never for Lens's own windows.
6. **A blank frame is on screen before the window hides**, so showing it again never
   flashes old badges (main waits for the renderer's two-frame ack, 150 ms at most).
7. **Fonts.** Segoe UI (Variable Text on Windows 11); the tests use Inter. The line box
   is capped at 1.16 em, as San Francisco's, so badges are as tall as on the Mac
   (Segoe UI's own is 1.33 em). Segoe UI has no condensed width, so the condensed tries
   measure at normal width; on 12,780 badges with real fonts none needed them.
8. **Colours** are the Mac's dark-appearance system colours; teal is the panel's
   `--near #64d2e0` so the panel and the game match.
9. **Tip margin.** The Mac keeps 4 pt beside and 3 pt above and below the payout.
   The spot's margins are fractions of the frame, and our frames are cropped under the
   window title, so in very small windows that margin alone can be taller than the
   spot. Only then does Windows try 3/2, then 2/1 pt before the top edge. With real
   fonts that happened only at 200 pt wide (16 of 44 cropped Mac boards; 38 + 504 of
   1,210 PaddleOCR boards whole + cropped); at 288 pt and up the box is the Mac's.
10. **Kept out of screen captures** (`setContentProtection`, Windows 10 2004+): Lens
    never reads its own badges, and a friend's screen recording shows no badges.

## Checks

`npm test` runs `test/overlay/*.test.js` (no Electron needed):

- `tipspot.test.js`: the Mac GameScreensCheck cases, `screen-frames.json` expectations to
  3 decimals, and every board cropped under the window title.
- `present.test.js`: badge words, Typical rounding, colours and rings on the Mac
  `rank-cases.json` boards and 4,000 random boards; tip/line/hint rules.
- `layout.test.js`: badge and tip layout preconditions from BadgeRender.swift.
- `clear.test.js`: BadgeRender's clearOfCard and cashTips on the 11 recorded frames
  (`mac/badge-cases.json`) with the Mac model's marks (`fixtures/badge-marks.json`,
  made by `tools/mac-marks.cjs`), whole and cropped, 5 sizes, with and without Typical.
- `window.test.js`: following, DPI, show/hide states, blank-before-hide, lifting,
  Lens-window cut-outs, system resizes put back, tip lifecycle, stop, on
  `app/native.js` `createFake()`.

Real fonts and the real window (cloud, not part of `npm test`):

- Render check (Chromium, Inter): 605 PaddleOCR-read boards from the Dec 15
  recordings scored by the Mac model plus the 11 Mac frames, whole and cropped, at
  200/288/320/390/576 pt: 0 badges or tips over text, 0 tips over the pick slot.
  Scripts, report and pictures: project files `windows-lens/overlay/`.
- `npx electron test/overlay/smoke/main.cjs [out.png]`: opens the overlay over a
  stand-in mirror, draws a board and a tip, checks focus, pixels, the cut under a
  pinned Lens window, hiding, following and stop. On Linux it needs a display (`xvfb-run`); on Windows it uses the real
  window functions.
