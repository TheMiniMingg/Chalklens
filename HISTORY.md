> These are inherited [build 17 notes](../ChalkLens-1.12.1/HISTORY.md). See [build 19](CANDIDATE.md) for current artifacts and tests. Each isolated build has its own local store.

# Chalk Lens 1.12.1 · Build 17 · Evaluation history

Use the [local app](build/ChalkLens.app) or [standalone page](build/ChalkLens.html). The two have separate local stores. This workspace version has its own bundle identifier and leaves the 1.11.2 copy alone.

## Recover a blank or missing window on macOS

1. Try **Window → Show Lens Window**. This brings the window back on screen and asks the current page to redraw. A healthy page keeps its edits.
2. If the page is still blank, use **Window → Reload Lens Window…** (⌥⌘R). Choose **Cancel** to keep the current session or **Reload** to rebuild the view. Reload stops an overlay or import. Unsaved edits and session-only evaluations can be lost.
3. The app reopens the selected History source and board when available. It clears search, player details and score reveals. A bookmark lasts only while the app runs. Use **History → Local** for saved boards. Build 17 has its own local store. Build 16's local-only records stay in that copy. Both builds include the same archived readings.

When WebKit reports that the page process exited, Lens makes at most one automatic restart per minute. If the restart fails, a native **Reload Lens Window** button is available even when the page cannot run. A normal hide or minimize never triggers an automatic reload. A visible page with no content can prompt for confirmation. Use the menu if the underlying document is healthy but the screen stays blank.

See the [investigation, test attempts and package comparison](RECOVERY.md).

## Revisit a board

1. Choose **History** from the launcher or beside **Board**. In Live, use **Stop & review cards** first.
2. Choose **Local** for new snapshots or select a reporting source. Search for a player or game label. The arrows and menu switch between matching boards. A hit highlights the player and keeps the rest of that board visible. A partial board contains only the cards available for that reading.
3. Select a player. Use the arrows to move through that round. **Board** returns to your editable cards, line, sample and sort. Browsing an old evaluation leaves them unchanged.
4. **Show calculation and inputs** expands the filters, counts, strict threshold, PPG source, formula and intermediate values. Expand **Matched shooting** for pooled splits and coverage. Missing values stay blank or show a dash. Zero makes, zero attempts and missing box scores have different meanings.
5. **Show games and scores** can spoil the result. It exposes dates, matchups, minutes, pace, opponent defense, points, shooting counts and each attempt mix’s modeled clear probability when available. The opponent and season controls filter the displayed rows. They leave the recorded calculation alone. **Scoring** shows the distribution and timeline. Hide them again or change player to reset the reveal.
6. For a manually logged card with sufficient inputs, **Reconstruct calculation** makes a separate full-era regular-season comparison with this build. Even a perfect numerical match cannot prove how the original display was produced. A missing Est remains missing in the report.

## Read PPG in a compact window

For **S35 → H01 → R1 → Kenyon Martin**, choose **Reconstruct calculation** and expand **Show calculation and inputs**. His 137 medium-minutes games average **≈ 15.79 PPG**, and that is the figure **Used by Est**. The card supplied **15.2 PPG**, which matches his average of 15.17 over all 353 games of 5+ minutes, so the right card was read. Only displayed calculated means are rounded to two decimals. The archive and scoring inputs retain their original precision. The 12 exact matches supply H and the shot model.

The [compact rendering](checks/kenyon-ppg.png), [minimum-size rendering](checks/kenyon-minimum.png) and [filter counts](checks/kenyon-filters.png) show the packaged panel in offscreen WebKit. The [display regression](overlay/check-panel.cjs) checks that Est is the same with and without the printed PPG. The [WebKit checks](overlay/PanelCheck.swift) verify the layout, calculations and reveal controls.

## What is saved

Local autosave is on by default. The checkbox at the bottom of **History** changes it. A committed line, sample, card edit or import can create a new version. Changing sort, switching views, looking at an example, opening scores or entering a date does not. A changed live list creates a version, including partial lists. Identical consecutive reads are skipped. A reset or changed recognized round starts a new group. The app cannot identify separate runs with identical headers if their boundary was missed. Use Reset or New board between runs.

The local store holds versioned records keyed by board and revision. Snapshots include creation time, input card fields, displayed numerical results at full calculation precision, the sample rule, hint cutoffs, count funnel, matches, box scores, point threshold, PPG source, W and its weight, formula version, shooting splits, intermediate values and source hashes where available. H, W and Est are calculated for review even if the experimental column is hidden. Boards saved before 1.14.0 changed the method still open. They keep their recorded numbers and explanation, and are marked **earlier method**. An unmatched live reading keeps its reported values without attaching an inconsistent calculation. The local clock records the save time. There is no proof of when the user saw an outcome.

From 1.14.2 the Mac app keeps History as files instead of WebKit storage, one file per saved board in `~/Library/Application Support/Chalk Lens/History/workspace1140/`, with no size limit. WebKit storage stopped at 5 MB, about 30 boards, and after that kept new boards for the session only. At its first launch 1.14.2 copies the boards already in WebKit storage into that folder and leaves the WebKit copy as it was. Each live board is saved once: a later reading of the same board with more cards replaces the partial one instead of adding another version. The browser copy of the HTML still uses browser storage. History opens with the newest 1,500 boards (about 60 MB) and says how many more are saved; every board stays in that folder. If a file cannot be written, that board stays for the session only and History says so; the copy it was replacing is kept.

Lens uses local WebKit or browser storage. It keeps normalized card fields and historical evidence, including scores that may be spoilers. It does not keep screen images, frame coordinates, a clipboard dump, a revealed target, or a bet in the journal. Storage is specific to the app or browser profile. Copies of the HTML may have different storage. No sync or remote service is involved. If persistence fails, the UI warns and keeps new entries in memory for that session. Unreadable snapshots are skipped and left alone. **Delete snapshot** asks before removing just that local version. The included archive is read-only. A reveal control protects against incidental viewing, not inspection of the underlying local files.

## Archived material

The input is a frozen [projection](history/offers.json) of the local records available when this build was made. The [projection code](overlay/project_offers.py) whitelists offer and card fields and keeps the source paths and SHA-256 digests. Rebuilding the app uses the frozen file. It never opens live playtest logs. Manual reports and log times cannot establish prospective timing. Labels can overlap across sources and do not establish unique games.

| Source | Boards | Player entries | Numeric H counts | Numeric Est | Interpretation |
| --- | ---: | ---: | ---: | ---: | --- |
| S35 | 33 | 330 | 330 | 244 | Simulated H01 through H14, Lens 1.11.2. Includes named rereads and corrections. |
| P01 | 8 | 80 | 80 | 61 | Preliminary mixed-version run. Round one was reread with 1.11.2. |
| Series | 101 | 1,010 | 1,006 | 780 | Earlier H1–H25 and L1–L15 reports. Names may be abbreviated. No card-era or hint reconstruction from results. |
| V11 | 114 | 694 | 324 | 0 | Free reports and other cards marked clean pre-pick. Historical readings are flagged approximate. Includes 56 partial boards. |
| **Total** | **256** | **2,114** | **1,740** | **1,085** | Coverage counts, with no inference about outcomes. |

The history list can derive an H percentage from the reported fraction. Player detail distinguishes that arithmetic from a logged percentage. Non-numeric badges remain non-numeric. The separate 2/2 history-only badge is excluded from numeric H counts. Log order does not establish board position. Missing card inputs, versions, timestamps and original calculation traces remain unknown. An outcome, reveal order, opponent, winning list or later score never resolves an ambiguous identity. A current-model comparison requires an identifiable roster entry, complete hints, era and line. The standalone file has the embedded roster only. The app can request additional histories from the pinned archive. That archive lacks shooting boxes for on-demand players.

## Interpretation

**H** is the strict-over frequency among exact player, era, chosen sample, minutes, pace and defense matches. Each game counts once. A tie remains in the denominator. A missing denominator has no rate. The regular-season sample holds games of 5+ minutes. The primary full-era analysis can include the hidden game and later games. **Check a revealed game** on an active player uses a unique date to restrict the detail calculation to earlier completed seasons and discards card PPG. It excludes the entire target season because defense uses end-of-season information. **Show target score and matchup** is a separate choice. The database has a separate reveal gate.

**W** weighs every same-minutes game by the chance that it printed the card’s pace and defense hints. It is shown next to H and is not ranked.

**Est** is experimental. Its formula is `[n × (H + S) / 2 + 3 × A] / (n + 3)`. S averages strict-over probabilities from each matched game's attempts with independent shots at matched pooled two-point, three-point and free-throw rates. A is `1 / (1 + exp((floor(line) + 0.5 − PPG) × π / (8 × √3)))`. PPG is the mean of the same-minutes games in the sample, never the number printed on the card. Missing boxes, fewer than five games of 5+ minutes, three matches or 30 total field goal attempts suppress Est. See [SHOOTING.md](overlay/SHOOTING.md) for the validation limits.

**Uncertainty** is separate from a clear percentage. The [95% Wilson score interval](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm) gives a conditional binomial reference for H from integer clears and n, with z = 1.95996398454. Its center is `(clears + z²/2)/(n + z²)` and half-width is `z × √(nH(1−H) + z²/4)/(n + z²)`. The historical fraction is known for those rows. The interval describes sampling variation only under a common-rate, independent-game model. Related games, player changes, selection, missing candidates and reconstructed hints can invalidate that model. Approximate V11 readings, missing counts and empty pools have no interval. Changes after omitting a season or changing one result describe sensitivity. The standard deviation describes points. No validated uncertainty interval exists here for Est or for the hidden draw. No claim of calibration or improved prediction is made.

## Verification

Run `npm test` in this workspace for offline checks. Run `./overlay/build.sh` for a workspace bundle, then `node overlay/check-parity.cjs --app`, `python3 overlay/verify-archive.py` and `bash overlay/check-webkit.sh`. The WebKit checks use local offscreen views and a disposable store for the two-process persistence test. No live account or screen capture is required.
