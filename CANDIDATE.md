# Chalk Lens 1.14.3 · build 28

## What is new since 1.14.2 (build 27)

* **The live panel reads best first.** The cards are sorted by the ★'s own rule (Typical in whole percent, then H). The ★ card is large, ◆ cards are medium and the rest take one line each, so all ten fit at the default 356 × 558 window, and at 334 px, on every round, at the new default text size (110%). 1.14.2 showed 2 or 3 of the ten without scrolling, in board order, so the ★ card was often off screen. The new layout changes no number, badge, ★, ◆, odds or need: the same values are only placed and worded differently (only the 2000–05 Minutes fix below moves a few 2000–05 numbers).
* **Less text.** One-line top bar (round, line, a dot that turns green once all ten cards are read, Runs, ⋯). Saving is quiet: a saved board with nothing to answer shows no footer, and the top bar names only what needs you. Stop overlay, Hide controls, Reset board and Record picks… are under ⋯; Record says **Picks logged · edit…** once they are in. The close-call note is one line (**Tie at 67% · tie-breaks unproven**). The need line reads **Holding $27.50 · Play safe needs 60%+**, the tip **Cash-out tip: take the $27.50**, and R1 **Pick 2 · both must clear · different teams**. The payout schedule is called **Game guide**.
* **The answer strip.** What you hold, the chosen mode's need and the best pick as a bar against a tick at the need, amber when the best pick is short. While the need line waits it says why, such as **Reading 7 of 10 cards** or **A PPG is not read yet**.
* **Switches extend the base view**, in the CARDS header, and are remembered: **Needs** (Play safe and Max EV against the best pick, and both needs for every round), **Stats** (everything each 1.14.2 row showed: era, PPG, hints, raw match, over/n, W, Pts SD, games, years), **Est** (starts off, as before; the list says when it turns the game outlines off), **My picks** (**You: 3 picks · 2✓ 1✗**, from the ladder book, asked once per overlay start, switch-on and run end, never per frame) and **Who** (below).
* **Who.** A switch for players you never watched: the teams he played for in this era, minutes a game and points a game season by season, from the card's own games (also on hover). Facts, not advice.
* **Click a card to find it on the game.** Its badge blinks a white ring three times. Display only.
* **Badges on the game are easier to tell apart.** The ★ badge is filled yellow with near-black text and a ★ before the number when it fits. The ◆ badge is tinted teal with a 2 pt teal ring. Every other badge has white text and no ring (orange still means fewer than 10 games or all/none cleared; on the yellow ★ badge it is an orange ring). SOLVED keeps its green tag. The values and which cards are marked are unchanged.
* **Compact list** under ⋯ puts the ★ and ◆ cards on one line too, for small windows. **Board order** moved under ⋯ as well.
* **Text size** from 85% to 140% (default 110%), under ⋯ or with ⌘+, ⌘− and ⌘0, remembered, in the live panel and on the board.
* **Colors match the game window.** The ★ is yellow (#ffd60a) and the ◆ teal (#64d2e0) in the panel too.
* **No cash-out under GAME OVER.** A real cash-out is shown under CASHED OUT. A paid amount read under GAME OVER (Vision misreading the $0) is now read as the $0, so the run is lost, even when two frames in a row agree on the same misread ("$6" twice still counted a cash-out in the 1.14.2 Runs list). With the title unread, a paid amount never counts and the $0 before it does. All eight won still pays under any title, outside CASHED OUT once Lens saw the run reach round 8. The ladder book refused those cash-outs only when the next round was already played (a pick card, See who won or a typed result); the Runs list and the run record now refuse them all.
* **True playing time for 150 more 2000–05 games.** Lens 1.14.0–1.14.2 used the play-by-play time for whole-minute box scores only where it moved the Minutes hint by a minute or less (1,064 games). The game uses exact playing time (275 of 275 revealed games) and Basketball-Reference agreed with the play-by-play on every bigger change checked, so 1.14.3 also swaps in the 149 changes of 61 to 120 seconds and Richard Hamilton's 40:09 on 2005-03-03 (Basketball-Reference): 1,214 games, 292 of them tracked. One 123-second change with no second source, and Zydrunas Ilgauskas's 44:00 on 2004-03-27 (his play-by-play misses a quarter), keep their box score. Nothing stored changes: Lens swaps the seconds in when it loads. No revealed card is among the changed games.
* **Runs › Picks by player** prints a dash instead of "null PPG" for a tie card whose PPG was never read.

# Chalk Lens 1.14.2 · build 27

## What is new since 1.14.1 (build 26)

* **Every board is kept.** History is saved as files on the Mac, one per board, with no size limit. WebKit storage stopped at 5 MB, about 30 boards, and kept the rest for the session only. The boards already saved are copied over at the first launch. A board read again with more cards replaces its partial copy instead of adding one more version.
* **The game's own screens fill in the ladder book.** The pick card (WINNER! or MISSED, points, game date, matchup, box line), See who won (every winner, and the rest marked missed once the whole list is read), and Game Over or Cashed Out (rounds won, payout and the ladder of picks). See the [ladder book guide](overlay/README.md#ladder-book).
* **How each run ended is saved in the book:** lost in round N, or cashed out after N rounds with the payout.
* **A misread payout never turns a loss into a cash-out.** A GAME OVER pays nothing, so a paid amount read once under it (Vision misreading the $0) counts only if a second frame agrees, and the $0 before it counts instead. The book also refuses a cash-out when the next round was already played (a pick card, See who won or a typed result).
* **Both R1 picks from the ladder.** When only one R1 pick card was read, the Game Over ladder fills in the other.
* **Picks by player.** In Runs: every player and 5-year era you picked, hints left out, with times picked, passed and failed, players you passed over who cleared, and how you broke ties at the top badge. `ladder_book.py players` exports it.
* **Close calls are easier to tell apart.** When two or more cards share the ★ and ◆ band, a note above the list says so ("Tie: 2 cards at 67%" or "Close call: 3 cards within 2% of the top"), and each of those cards gets one more line such as **+4.5 over line · 22 games**: the middle of its matching games (the same games as over/n) against the line, and how many games that is. Context only, in one plain style: it has not been shown to pick better, and no badge, mark or odds change. The book keeps it with the odds, and Picks by player counts how often you took the card usually further over the line.
* **Built for 10,000 runs.** The book stays quick at 10,000 runs (two missing indexes added; nothing stored changes). History opens with the newest 1,500 boards and keeps every board on disk. The end-screen log allows 200 MB a day.
* **The odds shown are saved with each board:** Typical, H, W, Est, matched games, the star, the close-call line and the R1 both-clear chance.
* **End-screen log.** Every result and end screen Lens reads goes to a daily log beside the book, to check a missed end screen afterwards.
* **Database window.** It could stay on "Opening local database…". It now opens the packaged page by its real file address, and tries again on the next click after a failure.

# Chalk Lens 1.14.0 · build 24 · private local QA candidate

[App](build/ChalkLens.app) · [Lens guide](overlay/README.md) · [Ladder book guide](overlay/README.md#ladder-book)

[ZIP of build 24](build/ChalkLens-1.14.0-24.zip). No pin or hash list has been made for it yet. Those in `checks/` belong to build 23.

## What is new since build 23

* **Ladder book.** Lens saves each complete board and its picks, and flags a board that comes back as SOLVED, Near match or Conflict. See below.
* **Steadier live list.** A card that cannot be read keeps its last reading and gets one small “rescanning” tag. The other cards keep their rates.
* **Badges stay clear of the card.** Each badge is now one line in the gap between the player’s name and the Pace row, and SOLVED is on that line too. On 567 recorded frames with 1,146 badges, at window widths from 200 to 576 points, no badge touches a name, a hint or any other text that was read.
* **Every round stays in its run.** While R1 is revealed, the Round 1 header can stay up with no cards, and that used to end the run. Now only a frame with cards can. After Lens is closed in the middle of a run, it offers to continue that run or asks for its last result. On the two recordings, 37 of 37 passed rounds are now marked passed, against 32 before. With Lens closed after every board and a yes each time, it is also 37 of 37, against none before. The [replay](checks/replay/runs.cjs) sends the real frames with stand-ins for the lower eight cards.
* **Less flicker.** The moving shine on the button bar no longer hides the badges. Replayed over two recordings, badge hides on boards fell from 126 to 88 and from 102 to 75, and the count stays the same if the bar sits up to 6 rows higher or lower.

* **Better odds.** Only games of 5+ minutes count, as in the card averages. 2020–25 uses NBA.com’s own defense ratings, and 2000–05 uses true playing times. See [the method](overlay/SHOOTING.md#calculation).
* **W next to H.** W counts near misses on the pace and defense hints by how likely they are to have matched. H stays the main figure.
* **Player figures.** Mean, high, low and SD now cover games of 5+ minutes, with all games below. Players with few games are marked **Small sample**.
* **★ and ◆ need 5 matched games.** A card with fewer keeps its rate but is not ranked, so a 1-game 100% can no longer lead the board.
* **Typical this round.** Under H, each card shows H adjusted to what is typical for such a card in this round. It is only to read: H still decides the order and every mark. See [how it works and how it scored](overlay/README.md#typical-this-round).
* **Cash-out tip.** The live panel can suggest taking the cash once all ten cards are read and the best of these chances falls well short. Choose **Play safe** or **Max EV**. It never appears on the game window. See [how each one judges a board](overlay/README.md#cash-out-tip).
* **Database labels.** The Database window now shows the same defense and minutes hints as H: NBA.com ratings for 2020–25 and true playing time for 2000–05. 4,295 and 257 games had shown another label. A game log filtered by a card's hints has the same count as its H. The stored data is unchanged.
* **Earlier saved boards** open as they were recorded and are labeled **earlier method**.

## Ladder book

* Scroll through all ten cards, from the top, to save a board. Press **Record** to log your picks.
* **SOLVED** means that this exact board was solved in an earlier run. **Near match** means that something, such as the card order, is not confirmed, so check it yourself. **Conflict** means that the same card has both cleared and missed on this board, so no answer is shown.
* The book is at `~/Library/Application Support/Chalk Lens/ladder-book.sqlite`, outside the project folder.

The [Lens guide](overlay/README.md#ladder-book) has the full steps, including what to do when Lens loses track of a run.

# Earlier notes · 1.13.5 · build 23

Everything from here on describes build 23.

[App](build/ChalkLens.app) · [Private ZIP](build/ChalkLens-1.13.5-23.zip) · [Pin](checks/pin.sha256) · [Per-file hashes](checks/artifacts.sha256) · [Exact patch](checks/source.patch) · [Changed files](checks/changed.tsv) · [Bundle diff](checks/bundle-diff.json)

Build 22 was observed flickering on stationary boards and on a screen without offers. The supplied screenshot shows a dark Lens window with only “Reading Chalkboard…” in the middle. No synchronized capture or OCR trace establishes which pixels, frames or source events triggered those changes. Physical confirmation is pending. Neither the desktop nor a live source was used here.

## Findings and changes

1. Build 22 used an opaque native view over the entire visible WebKit panel, with that exact label. Every frame invalidation advanced the clear generation and requested a new acknowledgement, regardless of whether there was anything to hide. The previous acknowledgement could no longer uncover the view. The status also alternated while reading, and an empty or superseded result could display a floating hint over the source. Capture requests up to 24 frames per second. Unchanged usable frames usually skip recognition.
2. Build 23 keeps the controls visible. A published set of marks arms one protective clear. The first detected change hides the native badges and shields the results region until WebKit clears the old rows, confirmation and comparison. Repeated changes while already clear do not rearm the shield. The live controls say “Connected · Waiting for cards” on ordinary empty input. Repeated empty callbacks without a recognized round leave that idle view alone. Result, warning, source loss and interruption handling continue. Superseded reads cannot present a hint. Native Runs still receives accepted observations.
3. Build 22 applied the recognized countdown region only after scoring. If a tick arrived during that work, the earlier result and its mask were already stale. Build 23 sets a validated clock immediately after recognition, before scoring. On a board with marks but no recognized clock, a single bounded background task can magnify the top-right crop of that same frame. Its entire OCR output must be one valid, isolated timer passing the original shape, position and overlap checks. The crop supplies no card, term, pick count, round or Runs evidence. Late results fail connection, revision or frame checks. No generic corner exemption, grace period or reuse of badge positions was added.
4. The live list, compact and expanded board, and undated player detail show **Pts SD** directly with regular-season game count and seasons represented. For example, Damian Lillard 2015–20 shows 9.12 for 369 games in 5/5 seasons. The click-through H badges remain compact. High, low and the formula remain in **Era points** and **Database → Show database and scores → Players**. The SD label is withheld on prior or invalid live reads and on dated details. An unavailable sample does not become zero. A lower sample SD means scores varied less around the player's own mean. It does not imply a higher scorer or a better pick. SD supplies no prediction or hard bound and has no effect on H, Est or the comparison.

## Reproduction and offline checks

* [Build 22](checks/build22.log) and [build 23](checks/candidate.log) used the actual frame comparator with [generated pixels and supplied boxes](checks/FrameProbe.swift). A moving bar on an otherwise empty screen produced 120 change callbacks in 120 frames. A further 120 identical buffers produced zero. Build 22 unconditionally requests the native clear on such callbacks. Build 23 issued zero shield requests during those 120 changes with no marks. After marks, 60 changes requested one clear, and publishing again rearmed immediate scroll clearing. This measures callback logic, not window paints. [Wiring and package checks](checks/verify.log) inspect the production connection separately.
* With synthetic red 4:56 through 4:47 and a delayed scoring response, nine ticks invalidated the late clock setup. Early validated boxes and validated remapped crop boxes each suppressed all nine. A simultaneous adjacent change cleared in all cases. Cases include split, malformed, mixed, overlapping, duplicate and out-of-bounds text, edited pixels, placeholder, resize, late tokens and replacing 83.3% and 85.0% at the same anchors. This exercises timing order and supplied OCR geometry, without running Vision.
* [Comparison and scroll](checks/scroll.log) replay build 21 and candidate R1 and R2 terms through packaged scripts, R4 lines 22.5 and 11.5, staged rescans, wrong generations, stale math, line and round changes and results. Both Math controls retain the ten-current-offer confirmation requirement and block ambiguous counts, incomplete reads or changed terms. Tests include H counts, Est, cash and climb cases, ties, unrounded R3 and nine gates per control. The one-step gross comparison uses hypothetical rates. Neither H nor Est establishes calibrated odds. No game action is performed.
* [Runs, prompt grammar, bounds and journal](checks/offline.log) passed 159 Swift assertions, 151 prompts, 22 focused whole and split R1 cases, retry conflicts, window bounds and five Node tests. [Panel, explorer, journal and ladder](checks/panel.log) passed 31 Node tests. [Packaged scripts](checks/points-ui.log) ran in a synthetic DOM with isolated storage. Checks include 120 idle callbacks, controls, visible SD markup, incomplete and partial samples, no stale or dated SD, loading, decompression, failure, filters, search and all 42 roster pages. [Four native test targets](checks/stream-compile.log) were typechecked only. The StabilityCheck-only frame injector has a Swift non-Sendable capture warning. The production build compiled without warnings.
* [Recomputation](checks/points.log) verified extrema, sample SD with denominator n − 1, season boundaries and zero for the unchanged bundled data. Across 2,482 IDs and 4,198 eras, 622,782 included regular-season appearances yield 4,135 SDs, including 47 true zeros. Sixty one-game samples and three playoff-only eras have no SD. [Exceptions](checks/exception-check.log) and [the build 22 provenance and scope](../ChalkLens-1.13.4/CANDIDATE.md) still apply. Campbell remains partial at 316 of 317. The Morris playoff dispute is outside the sample. No new downloads, independent feed, duplicate imports or game record changes.

## Package and isolation

The sole base was [1.13.4 build 22](../ChalkLens-1.13.4/CANDIDATE.md), pin SHA-256 60c392f3b3bbc9ec5cc4b156adf01dbece8240ef54ad455abde7dea52a488f4b. [All 334 entries and signature verified](checks/base-after.log). [Patch replay](checks/diff.log) reproduced 26 modified files and one new typecheck script. Another 242 source, inputs and test files are unchanged. The 20-file app differs only in Info.plist, the executable, ChalkLens.html and the resource seal. [Strict verification](checks/verify.log) passed for the app and byte-identical ZIP extraction. [Build log](checks/build.log) includes SDK, signature and resource parity.

| Private artifact | SHA-256 |
| --- | --- |
| ZIP | 1cdfa036c9aafb0bc3a820fee7bec31fec96497b4ce46f4e9f52486b5cd31a30 |
| Signed executable | cb66ea656c51f0e72c0a0b15c433496d9fff02997272fbfc9737182888296a11 |
| ChalkLens.html | f0b3cb941703a102af61348b30ecc0d7b8aca39bce0838f5c751d712b8039dc0 |
| Source patch | 680374e5a414f4cdfb78148e5cc488450725a03d771cead0ba83fbc5db2594fd |

The ad hoc signature has CDHash 11c1c35b3c9a18339ff8ca6b46ef6d57ffda9c5e, no Team ID or notarization. Apple silicon only, macOS 14 minimum, picker 15.2+, on-demand history requires /usr/bin/python3. The separate identifier design.minime.chalklens.workspace1135 uses separate default WebKit storage. Existing local History may not appear. No migration, installation, permission changes, existing store access or rollback changes. Embedded evaluation bytes, source verification, scoring, History journal and temporary launch-only Runs logic match the base. Keep this package private. A [separate clean derivative](../ChalkLens-1.13.5-share/DISTRIBUTION.md) is for local distribution review only.

From this directory verify with `shasum -a 256 --quiet -c checks/pin.sha256` and `codesign --verify --deep --strict --verbose=2 build/ChalkLens.app`. Use a disposable sibling to reproduce tests. Run the offline build and exception check before the UI test. The latter reads the exception fixture generated from the staged audit. The frame probe also expects the old build 21 source beside the two newer directories.

## Independent QA still required

Check an idle menu or blank window with motion, stationary Free R1 and R2 including timer ticks and long first lookups, badge stability, true heading changes, adjacent edits, rapid and slow scroll, same-position player replacements, source loss, focus, reconnects and invalidation of open Math. Check Pts SD placement at minimum and default widths, compact ten-card fit, scrolling and accessibility, cold and warm Database time to usable rows, Runs and History isolation. The prior white Database window delay is unmeasured.

If coordinated, the opt-in `--lens-live-trace` writes at most 180 events to local stderr. Compare timing of change, clear, acknowledgement, publication, clock and interruption against the symptoms. Pixel counts are ordered upper-right, rest of header, upper body and lower body. No pixels, raw OCR, names or evaluations are logged by the trace. The [offline trace](checks/trace.log) exercises frame events and cap only. A tick that precedes recognition, unrecognized timer, unrelated bright animation or a real board change can still clear rates. Detection still uses three qualifying changed samples at 216 × 360. Subthreshold changes, edits inside the prior mask, delayed frames and frozen sources remain risks. Badges may briefly be stale before detection or while removal is dispatched. Do not rely on a badge during movement. Physical flicker, alignment, OCR and responsiveness remain unverified.
