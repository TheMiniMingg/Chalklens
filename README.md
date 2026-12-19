# Chalkboard • NBA scoring history

Study points, minutes and matchups across five-season windows from 2000–01 through 2024–25. The Players summary covers 4,198 player eras and 2,482 players, including three playoff-only eras with no regular-season measures. The tracked roster contains 90,868 appearances in 30,557 games, covering 196 players across 260 player-era pairs. The last NBA season in the snapshot ended in 2025.

Read the [playtest review](reports/Chalkboard_playtest_2026-12-15_review.md) or run `python3 review_playtest.py` after rebuilding the database. The [December 15 playtest](reports/Chalkboard_playtest_2026-12-15_combined.csv) covers 67 rounds and 96 selections. See the [capture notes](inputs/sessions/playtest-20261215-notes.md) for missing fields, evidence and duplicate handling. Original recordings stay local.

| Evidence | Player-era pairs |
| --- | ---: |
| Observed card with a known era | 230 |
| Revealed game without an era-specific board record | 28 |
| Requested example only | 2 |

Only these combinations have game logs in the tracked database. Use the **Roster** filter to see just the cards observed in the app. Neither a repeated card nor a matching scoring average identifies a game.

## Mac apps

Build from the repository root with Xcode command line tools and Python 3.9 or newer. The apps work independently.

| Tool | Build | Open | macOS |
| --- | --- | --- | --- |
| [Chalk Lens](overlay/README.md) | `./overlay/build.sh` | `open build/ChalkLens.app` | 14+ |
| Chalk Recorder | `./recorder/build.sh` | `open build/ChalkRecorder.app` | 15.2+ |

**Chalk Lens** displays the share of matching historical games above the line. Open [Launch-Chalk-Lens.command](Launch-Chalk-Lens.command) from this checkout. Look for **Lens 1.14.1** (build 25). The runs button shows your win rate, wins or cash-outs and losses, kept across launches, with a reset in its sheet. The [ladder book](overlay/README.md#ladder-book) remembers every board you have seen and flags the ones you have already solved. See [the candidate notes](CANDIDATE.md) for highlights, ladder scenarios and native checks. This workspace copy has its own bundle identifier. See [Evaluation history](HISTORY.md) to revisit previous players, inspect the calculation or show matched game rows. [Matched shooting](overlay/SHOOTING.md) explains the experimental comparison and its validation. Use **Capture area** for one snapshot, **Live overlay** to follow visible cards or **Database** to browse tracked games. The [Lens guide](overlay/README.md) explains how to verify a revealed game and why even a perfect historical record can miss.

**Chalk Recorder** saves a silent video of the selected window for later review. Choose the Chalkboard window and wait for the timer. Click **Stop & save** or let the 30-minute limit end the session. Start a new session to continue. The recorder does not add rounds to the database automatically.

Keep the recorder under `build/` so it saves to the ignored `recordings/` directory. This workspace includes the pinned league archive for offline builds. The recorder build also produces `build/index-review`. Run `build/index-review recordings/<filename>.mp4 0.5 --ocr` with a finalized video filename to extract changed frames, timestamps and any recognized text beside the video. Omit `--ocr` for frames and timestamps only. An existing review directory stays intact. Use `--output path/to/new-folder` for a fresh review. If AVFoundation cannot decode a silent movie, add `--ffmpeg /absolute/path/to/ffmpeg` to use a local FFmpeg executable. A visual index can still be created if Vision is unavailable. Check for the OCR warning before relying on the JSON files.

### Verify a checkout

Run `npm test` from a full checkout with Node 24+ and Python 3.9+. This rebuilds the offline database and Lens export, verifies the saved reports and any local playtest recordings, and runs the model checks. It does not download data. On macOS 15.2+, run `npm run test:mac` to compile both apps, verify signatures and test the sample pages and index command.

For live integration tests, open `build/ChalkLensSelfTest.app` and press **Run check**. Then open `build/ChalkRecorderSelfTest.app`. Each test captures only its own window. Recorder writes a short test video and review index under `build/recorder-test/`. Results appear in the titles and in `$TMPDIR/lens-auto-check.log` and `build/recorder-check.log`. See the [Lens guide](overlay/README.md) for current checks and the [earlier audit](AUDIT.md) for the 1.5 baseline.

## Start here

From a checkout, run these commands with Python 3.9 or newer. No API key or third-party Python packages are required.

```sh
python3 research.py
python3 -m unittest -v
open build/Chalkboard.html
```

The HTML file works offline in current browsers and can be copied independently. After choosing **Show database and scores**, the first view shows Damian Lillard in 2015–20. Choose Players for all era summaries. Search for a name, choose a period and set any points line. Select a season, opponent, sample or combination of grades to narrow the game log. The page shows the defense and minutes hints that Lens uses for H, with NBA.com ratings for 2020–25 and true playing time for 2000–05. The database and the CSV files keep the stored labels. The group table splits the filtered games by any hint, all three hints, opponent or season. Select a column to sort. Export saves the selected games, line and outcomes.

The [tracked roster](reports/scorers.csv) includes the evidence level and raw regular-season PPG. The [candidate index](reports/candidates.csv) is a separate reference with no game logs. It lists other eras within 12.5–37.5 PPG in either the full regular-season sample or a six-minute sensitivity test. It does not establish eligibility and may include small samples. Its rows never enter the database automatically.

To add a player, include only the relevant NBA ID, name, era start and evidence in [roster.json](inputs/roster.json). Record the card separately in inputs/cards.csv if directly observed. After changing the roster, use `npm run refresh` to regenerate the tracked appearances and matching shooting supplement together. No public complete Rewind roster was available.

## How often did Shai beat 17.5?

In the 2020–25 regular seasons, Shai scored at least 18 in 283 of 310 appearances (91.3%). He averaged 29.27 with sample standard deviation 8.08. Removing the documented January 28, 2022 injury exit gives 283 of 309 (91.6%). The much smaller group on court at the last recorded action had 161 of 170 (94.7%). Selecting only closers changes the sample.

| Minutes | Above 17.5 | Rate |
| --- | ---: | ---: |
| Low, under 29 | 21 / 31 | 67.7% |
| Med, 29 to under 35 | 107 / 119 | 89.9% |
| High, 35 or more | 155 / 160 | 96.9% |

See [Shai by all three grades](reports/shai_2020_2025.csv). A line is cleared only when points exceed it. Equal outcomes are pushes. The denominator includes pushes. Frequencies describe past games, not probabilities for an unknown draw. Actual minutes and pace are known after play. Full-season opponent ratings also use later games.

## Query tracked players

```sh
python3 query.py --player 1628983 --era 2020 --line 17.5 --split minutes
python3 query.py --player 'Kobe Bryant' --player 'Michael Finley' --era 2000 --line 22.5 --split opponent
python3 query.py --player 'Shai Gilgeous-Alexander' --era 2020 --pace Med --defense Weak --minutes High --sample research
python3 query.py --era 2020 --line 19.5 --split hints > build/tracked_players.csv
```

Use the first year of the era. RS is the default. PO separates playoffs. Play-ins, exhibitions, the standalone Cup final and DNPs are outside these samples. SQLite stores game IDs as text to retain leading zeros. The key is player ID and game ID. A traded player's history follows the player.

## Samples and quality controls

- **games** retains recorded appearances, including scoreless games. Blank minutes are excluded. Explicit zero-clock records are flagged. Many older boxes, especially 2003–05, have rounded minutes.
- **research** removes zero-clock rows and sourced injury or other exits. Unverified appearances can still contain exits. The [review file](inputs/reviews.csv) is a partial, auditable list. Add a date, player ID, evidence and status of injury_exit, other_exit or confirmed_complete to correct a classification.
- **finishers** keeps reviewed completions and validated final recorded lineups after removing known exits. A normal substitution can exclude a healthy player. Reconstructed lineups may be imperfect. A short game alone never establishes injury.
- **six_minute** tests a 360-second floor on regular-season appearances independent of exit reviews. [Ten observed cards](reports/card_audit.csv) matched to one decimal on this sample and eight matched all appearances. This is an in-sample fit. Nearby cutoffs also work. On the second board nine of ten matched that cutoff. Kentavious Caldwell-Pope (2015–20) displayed 12.6 versus 12.54 raw and 12.67 after filtering. On board 3, the cutoff matched seven of ten, compared with six of ten for all appearances. The cutoff missed Mike Bibby, Joel Embiid and DeMarcus Cousins. The full sample remains the default for the explorer. Brandon Jennings was promoted to observed on board 3. The [earlier examples](inputs/earlier_cards.csv) lack independently legible averages and are excluded from that comparison.

## Grading and sources

[Chalkboard's published guide](https://helps.chalkboard.io/en/articles/18322281-rewind-reading-the-card) supplies [the five sets of thresholds](inputs/nba_bands.csv). A threshold belongs to the higher numeric band. The app's middle defense label Med maps to Avg. Each historical game gets all three labels, including games never seen on a board.

- Pace averages the two [estimated possession counts](https://sportsdata.io/help/basketball-formula-reference-guide) using FGA + 0.44 × FTA − offensive rebounds + turnovers, then scales by 48 / game minutes including overtime. Different possession definitions may shift a game across a threshold.
- Defense uses the opponent’s regular-season points allowed per 100 estimated possessions, including for playoff matchups. Lower is stronger. The database retains the source rating for comparison. Run `python3 hint_audit.py` after building to reproduce the [season ratings](inputs/season_defense.json) from the full archive and check agreement with revealed cards. Lens itself swaps in NBA.com’s ratings for 2020–25 when it loads. See [its method](overlay/SHOOTING.md#official-defense-and-true-minutes).
- Minutes use the reported individual clock. The source may round values. Lens corrects the whole-minute games of 2000–05 when it loads. Scores are never inferred from hint labels.

[SportsDataverse hoopR NBA Stats](https://github.com/sportsdataverse/hoopR-nba-stats-data) supplies schedules, player and team boxes, team advanced season data and lineups. See the [season audit](reports/audit.csv) and [source hashes](inputs/sources.json). The import checks player totals against both team scores and schedules. Three unscored schedule entries have no usable game, including the [canceled Boston–Indiana game](https://pr.nba.com/pacers-celtics-game-canceled/). The current snapshot stores only the tracked player lines and their game context. League-wide source files are processed transiently unless KEEP_CACHE is set. To reproduce them, use Node 24+, npm install and npm run refresh. The importer checks each source file against its Git blob ID.

## Studying coverage

[Coverage](reports/coverage.csv) shows games and occupied grade combinations. A player and era have at most 27 combinations. The same era average can describe many distinct games. The app's [published board constraints](https://helps.chalkboard.io/en/articles/18546817-chalkboard-rewind-official-rules-rewind-contest-rules) make unrestricted uniform sampling a poor default assumption.

For previously revealed results, append one row per observation to inputs/reveals.csv. Use a unique observation ID, run ID, round, player ID, era start, displayed fields, points, date if known, opponent abbreviation if known and a source reference. Use ISO dates. Rerun research.py. A date and player identify the game, then points and opponent are checked. Unknown dates stay unresolved. The same point total twice does not prove a repeated game. The checks flag differences in grade assignment. Coverage counts one occurrence per observation, separating unique games, repeats and games observed once or twice.

A verified appearance below six minutes would contradict a strict six-minute sampling rule. Compare held-out runs across eras and rounds. Repeated games could also reflect unequal selection weights. Without a documented sampling rule, missing games cannot prove a restricted pool. No game reveals are assumed from unrevealed cards. The historical analysis runs offline.

## Local outputs

- build/nba.sqlite includes only tracked players and the sample views.
- build/players.csv reports per-player sample counts, PPG, median, sample and population standard deviations, range and line counts.
- build/combinations.csv includes all 27 combinations for each tracked era across all regular-season appearances. Empty cells have no estimated rate.
- build/watchlist.csv includes game logs for the tracked roster.
- build/reveal_checks.csv tracks submitted observations. The other CSVs mirror the reports directory.
