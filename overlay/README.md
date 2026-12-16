# Chalk Lens 1.9.1

Open [Launch-Chalk-Lens.command](../Launch-Chalk-Lens.command) from the main checkout. If an earlier version is running, quit it between rounds and reopen. Check the version in the launcher. **Preview** uses sample text and positions, so it works before Vision is ready and cannot verify screen access.

## Read a board

- **Capture area** (⌘R) reads one rectangle. Include the line, names, years and three hints. Escape cancels. If you see **Area shortcut**, press ⌃⇧⌘4, drag around the cards, then choose **Paste**. For more of the same board, scroll and capture overlapping rows. Choose **New board** between rounds.
- **Live overlay** follows the native Chalkboard window. Keep it in front and pause after scrolling. On macOS 15.2 or later, **Choose window** lets you share one window for the session. Use **◼ Lens** in the menu bar to stop. Lens processes images locally. It removes the temporary area selection after reading it and does not record audio or keep live frames.
- **Open board** lets you add or edit cards and import screenshots with ⌘O. **Details** exposes the sample and sorting controls. **Database** (⌘D) opens the tracked game explorer.

**Live and Preview use all regular-season appearances.** Finishers and other sample filters apply only while reviewing a board. **Stop & review cards** opens the live sample so the counts agree.

Lens combines up to ten players across scrolls only while it can read the same round number and line. A missing round limits the list to the current frame. A changed round, conflicting round labels or a results screen clears the previous list. If a new run has the same round number and line and you skipped the results screen, press **Reset** to reread the board.

Keep the points line and each named hint visible. Lens rejects payout text, broken numbers, duplicate labels and missing hints. A conflicting line pauses scoring. **Last read** marks a paused list, and review stays disabled until a usable frame arrives. Use **Reset** if the first read was wrong. A clearly formatted OCR error can still look like a valid line or hint.

Lens accepts a clipped name only when the first name and a sufficiently long prefix identify one player in that era. Check unresolved names manually. A dash can also mean missing hints, unavailable history or zero matching games. It never means a 0% rate.

## Read a historical rate

By default, each regular-season appearance with recorded minutes counts once. The 2005–10 era spans 2005–06 through 2009–10. Points must exceed the line. Ties stay in the denominator. The displayed rate uses only games matching the player, era and all three reconstructed hints. PPG is a cross-check. Orange flags fewer than ten matches or a record of all or no clears. The eligible games and draw weights are unknown.

Click a player to see how each filter changes the count. Compare the rate without defense and with minutes alone. **Scoring** shows the point distribution and sample standard deviation, which measures variation in points. After a reveal, open **Check a revealed game** and enter its date to see the score and which filters passed. This lookup leaves the sample unchanged.

**Kobe Bryant, 2005–10, over 15.5.** Of 394 regular-season games, 115 had medium minutes, 39 also had medium pace and 13 also faced elite defense. All 13 cleared. Without the defense filter, 37 of 39 cleared. The [January 3, 2010 game](https://www.nba.com/game/0020900493/box-score) is in the database. Bryant scored 15 in 32:04. His minutes and the estimated 95.18 pace fit the card. Dallas rated 104.46, above the [elite cutoff of 103.6](https://helps.chalkboard.io/en/articles/18322281-rewind-reading-the-card), so the defense filter excluded this miss.

Across 279 checkable regular-season reveals, minutes agreed on 279, pace on 203 and defense on 255. All three agreed on **184 of 279**. These are retrospective checks of hint labels. They cannot establish the odds for a new draw. Defense uses season points allowed per 100 estimated possessions. The source rating agreed on 205 of 279. Rounding pace to tenths gave the same number of agreements as using full precision.

## Coverage and checks

The native app embeds 260 tracked player-era histories. A full checkout also packages 3,935 additional regular-season player-era histories for on-demand loading from the 25-season archive at Git revision `5d583a5`. Availability in this archive does not establish eligibility in Rewind. Duplicate names within an era can remain unresolved. Shallow builds without the archive and the standalone `build/ChalkLens.html` support the embedded roster only.

From the repository root, use Python 3.9+, Node 24+, Git and the Xcode command line tools. The main app requires macOS 14+. The combined Mac tests require macOS 15.2+.

```sh
npm test
python3 hint_audit.py
npm run test:mac
./Launch-Chalk-Lens.command --check
```

Open `build/ChalkLensSelfTest.app` and click **Run check**. It reads its own window to test recognition, clipped names, conflicting inputs, delayed results, reset, reconnect and stop. Read the title or `$TMPDIR/lens-auto-check.log`. This does not verify a live Chalkboard permission grant.

For a local replay, put a frame in `build/lens-replay-test.png` and expected matched rates in `build/lens-replay-test.matched.json` as integer thousandths (208 means 20.8%). Run `CHALK_LENS_TEST_REPLAY=1 ./overlay/build.sh --check` before opening the self-test. This copies the pair into only the self-test bundle. Rerun `./overlay/build.sh --check` without the flag to remove the bundled copy.

The build preserves an unchanged signed app. A changed build can require a fresh window selection. Set `CHALK_LENS_SIGN_IDENTITY` to use an existing signing identity. The build leaves privacy settings unchanged.
