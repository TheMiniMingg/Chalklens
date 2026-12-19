# Chalk Lens 1.13.5

[Matched shooting, data provenance, formula and holdout results](SHOOTING.md) explains the experimental estimate. The exact historical count remains primary.

Open [Launch-Chalk-Lens.command](../Launch-Chalk-Lens.command) from this workspace. The separate bundle identifier lets older installations retain their own settings. A new permission prompt is possible. Check the version in the launcher. **Preview** uses sample text and positions, so it works before Vision is ready and cannot verify screen access.

## Runs this launch

Choose **Runs** beside History on Home, between Stop overlay and Hide controls in Live, or next to History on the board. The number includes partial runs. A first-round offer waits for evidence of play. A later offer can establish a run in progress. **Offered** records what was visible. Only an explicit result or your correction records Lost or Cashed out. A cash-out amount alone cannot identify the rung. **Partial** marks gaps, incomplete results or a start already in progress.

Open **Runs · Check** after a break or a possible new run. The latest unlinked reading stays outside the count. Choose **Same as Run** when the previous unknown run continued, **Count as new** for a different played run or **Skip and wait for R1** to leave it out. **Edit** corrects any run, including its round and outcome. **Remove…** asks again before renumbering. **Add run** records a missed run. Only enable **Follow this run** to keep updating an unknown entry. These controls only change the log.

The list survives stopping Live, Reset and reloading the Lens window. Quitting Lens clears the list. Saved evaluations use their existing separate History store. Preview, opened images, pastes, area captures and History do not add runs. See [the candidate notes](../CANDIDATE.md) for coverage and limits.

## Era points

Look for **Pts SD** below a current player in the live list or on the board. RS gives the number of regular-season games. The year count shows how many seasons had data in the five-year era. Open an undated player detail and expand **Era points** to see scores. In **Database**, choose **Show database and scores** and then **Players**. Search by name or NBA ID. Choose **Playoffs only** under Source to see the three eras without regular-season data. The game log has a separate unfiltered era summary above its filters.

For a 2015–2020 window the five season ends are 2016 through 2020. High and low are single-game points in the included regular-season rows. The sample SD is √[Σ(points − mean)² / (n − 1)] and requires two games. A lower SD means less variation around that player’s own mean. It does not establish higher scoring, a better pick or an upper or lower bound. These measures have no effect on H or Est. See the [coverage notes](../CANDIDATE.md) for exceptions.

## Compare the offers

★ marks the highest displayed rate and ◆ marks the other players within five percentage points, inclusive. H uses matched history. Switch to Est to compare only experimental estimates. The two bases never substitute for each other.

Read the banked rung on the left of the arrow and the offered board on the right. Choose **Unknown** for a different or unverified payout schedule. Open **Math** for assumptions and exclusions. After confirming ten current and eligible offers, it also shows the cash value, the one-step return under an assumed rate, the difference and the break-even ratio. Incomplete reads withhold that comparison. The one-step comparison covers ladder payouts only. Neither rate is validated draw odds.

After R1 include the pick instruction in a capture. “Make 1 pick” and “Select a player” are supported. A missing instruction requires a rescan. Unclear, conflicting and multi-pick requirements suppress the comparison. Start a new board if a conflicting reading was wrong. An entirely hand-entered board retains the labeled guide assumption.

Header checks apply even to a read without complete cards. A recognized conflicting count or changed payout stays blocked through later reads of that board. Reset and rescan if a restriction was misread. R1 can show two required and one remaining. A remaining count cannot establish a one-pick total.

In Live and regular-season or 6+ minute review of captured offers, **Check PPG** withholds experimental Est from the list, highlights and comparison. Read the printed PPG again or correct it in review. A newly missing PPG does not inherit its previous reading. H is independent of that input. Player details and stored calculations can still show the sample-based estimate with its anchor source. Other sample filters use sample PPG by design.

While no cards are readable, the controls say **Waiting for cards**. Lens keeps checking incoming images and hides results until it can verify them again. Live readings follow sampled pixels. Wait for the page to settle and verify the names before relying on badges. Old badges may remain visible until Lens detects a change. A detected change clears the previous result and requires new confirmation. An identified countdown can continue without clearing the list. Delays, OCR errors, a frozen image, or two boards that look alike can prevent reliable change detection.

Keep some of the source window on a connected display. If it leaves every display, the board and its confirmation clear. Return the source and rescan all ten offers. When using Choose window, start a new share. Merely covering an on-display source can leave capture active.

Check the source for all ten current, eligible offers before confirming. **Reset** between runs, including when the round and line repeat. A frozen source can keep sending images. Live state expires after 15 seconds without usable images. Editable snapshot confirmation lasts up to 30 seconds. See [test evidence and limitations](../CANDIDATE.md).

## Review previous players

Choose **History** from the launcher or the board. Search for a player and choose the previous game and round. Open the player, then **Show calculation and inputs**. **Show games and scores** may expose the hidden game or later scores. Each player starts with rows concealed. Local autosave is on by default and can be disabled in History. Read the [guide to storage, archived readings, reconstruction and uncertainty](../HISTORY.md).

## Read a board

- **Capture area** (⌘R) reads one rectangle. Include the line, names, years and three hints. Escape cancels. If you see **Area shortcut**, press ⌃⇧⌘4, drag around the cards, then choose **Paste**. For more of the same board, scroll and capture overlapping rows. Choose **New board** between rounds.
- **Live overlay** follows the native Chalkboard window. Keep it in front and pause after scrolling. On macOS 15.2 or later, **Choose window** lets you share one window for the session. Use **◼ Lens** in the menu bar to stop. Lens processes images locally. It removes the temporary area selection after reading it and does not record audio or keep live frames.
- **Open board** lets you add or edit cards and import screenshots with ⌘O. **Details** exposes the sample and sorting controls. **Database** (⌘D) opens the tracked game explorer.

**Live and Preview use all regular-season appearances.** Finishers and other sample filters apply only while reviewing a board. **Stop & review cards** opens the live sample so the counts agree.

Lens combines up to ten players across scrolls only while it can read the same round number and line. A missing round limits the list to the current frame. A changed round, conflicting round labels or a results screen clears the previous list. If a new run has the same round number and line and you skipped the results screen, press **Reset** to reread the board.

Keep the points line and each named hint visible. Lens rejects payout text, broken numbers, duplicate labels and missing hints. A conflicting line pauses scoring. **Last read** marks a paused list, and review stays disabled until a usable frame arrives. Use **Reset** if the first read was wrong. A clearly formatted OCR error can still look like a valid line or hint.

Lens accepts a clipped name only when the first name and a sufficiently long prefix identify one player in that era. Check unresolved names manually. A dash can also mean missing hints, unavailable history or zero matching games. It never means a 0% rate.

## Read a historical rate

**H** marks history on the native badges. A narrow badge replaces the percentage with a labeled fraction. In the smallest layout the clears appear above the total beside H. Below 32 points of available width or when the badge would run outside the view, check the live list. A dash means unavailable.

The board and live list summarize only rated histories. The median weights each rated card equally. A real zero with one or more past games counts. A missing rate never enters that median or ranks above a rated card. The summary describes cards already read. The ten-card count indicates how much of the board has been seen. Rates from one board share a line and can be dependent.

**Est** is optional. In Live, select **Compare experimental Est** to compare. The count beside the checkbox shows how many recognized cards have an estimate. In review, choose **Est** under Sort or open **Show calculation and inputs** on a player. A separate Est warning concerns shot counts. The orange historical badge now depends only on historical match count and extremes.

The detail view shows how far one changed result moves the history and the range after omitting each represented season in turn. These describe sensitivity to the observed sample. Even a narrow range can be biased by missing candidates and reconstructed hints. A dated review requires a unique appearance and omits its entire season and later seasons. The database keeps unknown results blank even if a player is absent from a winners list.


By default, each regular-season appearance with recorded minutes counts once. The 2005–10 era spans 2005–06 through 2009–10. Points must exceed the line. Ties stay in the denominator. The displayed rate uses only games matching the player, era and all three reconstructed hints. The separate experimental estimate combines PPG with matched shooting and clears. Orange flags fewer than ten matches or a record of all or no clears. The eligible games and draw weights are unknown.

Click a player to see how each filter changes the count. Compare the rate without defense and with minutes alone. **Scoring** shows the point distribution and sample standard deviation, which measures variation in points. After a reveal, open **Check a revealed game** and enter its date, then choose **Show target score and matchup** to see the score and which filters passed. The detail view switches to earlier completed seasons only. The board remains unchanged.

**Kobe Bryant, 2005–10, over 15.5.** Of 394 regular-season games, 115 had medium minutes, 39 also had medium pace and 13 also faced elite defense. All 13 cleared. Without the defense filter, 37 of 39 cleared. The [January 3, 2010 game](https://www.nba.com/game/0020900493/box-score) is in the database. Bryant scored 15 in 32:04. His minutes and the estimated 95.18 pace fit the card. Dallas rated 104.46, above the [elite cutoff of 103.6](https://helps.chalkboard.io/en/articles/18322281-rewind-reading-the-card), so the defense filter excluded this miss.

Across 279 checkable regular-season reveals, minutes agreed on 279, pace on 203 and defense on 255. All three agreed on **184 of 279**. These are retrospective checks of hint labels. They cannot establish the odds for a new draw. Defense uses season points allowed per 100 estimated possessions. The source rating agreed on 205 of 279. Rounding pace to tenths gave the same number of agreements as using full precision.

## Coverage and checks

The native app embeds 260 tracked player-era histories. This workspace also packages 3,935 additional regular-season player-era histories for on-demand loading from the 25-season archive at Git revision `5d583a5`. Availability in this archive does not establish eligibility in Rewind. Duplicate names within an era can remain unresolved. The standalone `build/ChalkLens.html` supports the embedded roster only.

From the repository root, use Python 3.9+, Node 24+, Git and the Xcode command line tools. The main app requires macOS 14+. The combined Mac tests require macOS 15.2+.

```sh
npm test
python3 hint_audit.py
npm run test:mac
./Launch-Chalk-Lens.command --check
node overlay/check-parity.cjs --app
python3 overlay/verify-archive.py
node overlay/validate-dated.cjs --app --rows
node overlay/validate-shooting.cjs --app
node overlay/validate-removal.cjs --app
bash overlay/check-badges.sh
bash overlay/check-webkit.sh
```

Open `build/ChalkLensSelfTest.app` and click **Run check**. It reads its own window to test recognition, clipped names, conflicting inputs, delayed results, reset, reconnect and stop. Read the title or `$TMPDIR/lens-auto-check.log`. This does not verify a live Chalkboard permission grant.

For a local replay, put a frame in `build/lens-replay-test.png` and expected matched rates in `build/lens-replay-test.matched.json` as integer thousandths (208 means 20.8%). Run `CHALK_LENS_TEST_REPLAY=1 ./overlay/build.sh --check` before opening the self-test. This copies the pair into only the self-test bundle. Rerun `./overlay/build.sh --check` without the flag to remove the bundled copy.

The build preserves an unchanged signed app. A changed build can require a fresh window selection. Set `CHALK_LENS_SIGN_IDENTITY` to use an existing signing identity. The build leaves privacy settings unchanged.
