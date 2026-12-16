# Chalkboard audit · Lens 1.5 · December 15, 2026

This report documents the earlier build. See the [Lens 1.9 guide](overlay/README.md) for the current controls, scoring method and reveal checks.

The audit covered the main checkout, both Mac apps, local video review, the research database, the explorer, historical estimates and the saved playtest. The two repeatable test commands passed 35 tests. Native window tests and replays ran separately. The updated Lens still needs a check on a fresh, live Chalkboard card screen.

## Getting the overlay working

1. Quit any older Lens when you are done with it. From the main Chalkboard checkout, run `open build/ChalkLens.app`. Check for **Lens 1.5**. The separate ChalkLensUI checkout has an older panel with a different bundle ID. macOS can show both as Chalk Lens.
2. Wait for **OCR ready** before starting a timed round. On this Mac the first text recognition took about 65 seconds. An earlier screenshot import timed out at 12 seconds. Lens now starts recognition in the background and queues the first import. **Preview** works during startup and uses sample text, so it cannot confirm screen access.
3. Click **Show overlay** with Chalkboard visible. On macOS 15.2 or newer, **Choose window** also lets you select Chalkboard directly. A changed local build may require a new selection. Rebuilding unchanged code now keeps a valid signed app in place.
4. Keep the line, player, years and three hints visible together. On a payout screen, **Results · waiting for next board** is expected. For other messages, see the [Lens guide](overlay/README.md).

Recording is separate. Chalk Recorder 1.1 saves silent video only. Wait for its timer, then use **Stop & save**. A recording ends after 30 minutes. Start a new session to continue. Reviewing the footage and logging new rounds are separate steps. Lens discards its frames.

## What passed

| Check | Observed result |
| --- | --- |
| Screenshot import | A screenshot that had timed out loaded after warmup. Lens read 22.5 and displayed 13.7% for Chris Paul and 28.0% for OG Anunoby. |
| Native Lens stream | The test captured its own window through ScreenCaptureKit and read it with Vision. All ten sample rates matched. Focus changes, label alignment, reconnection, blank screens, stopping and an animated replay passed. |
| Saved playtest replay | Across 73 sampled frames, all 59 board lines matched. The 124 complete cards matched player, era and all three hints. Two partial cards were left unscored. All 14 results frames had zero badges. This sample does not measure every possible screen layout. |
| Recording and indexing | The native test finalized a silent MP4 and indexed two distinct frames with recognized text. A separate local movie failed native decoding. The optional FFmpeg path extracted nine distinct frames at 15-second intervals. The shell could not run Vision on that movie and reported a visual-only index. |
| Database and reports | Rebuilt 90,868 appearances across 30,557 games, 196 players and 260 player-era pairs. Every exported Lens game matched SQLite. Saved report comparisons passed. The offline roster refresh reproduced the compressed snapshot byte for byte. |
| Explorer | Checked embedded row counts and regular-season averages for all 260 pairs. A separate test with simulated controls exercised search, filters, sorting, pushes, invalid lines and CSV export. |
| Evidence | Both original recordings matched their saved hashes. The review contains 420 rows, 67 rounds and 96 picks. The screen showed individual scores for 94 picks. Two remain unknown. |
| Mac builds | Both apps and their self-tests passed signature and property-list verification. Repeat builds preserved both production app binaries. |

## Remaining limits

- The live Chalkboard window was on a results screen. No new round was started, no selections were made and no privacy settings were changed. The native tests used their own windows. The updated app's access to a new live board remains unverified.
- The npm registry was unreachable, so a fresh online import could not run. The browser blocked opening the local HTML file, so visual layout and actual browser downloads remain unverified.
- Of 250 game reveals with all three hints available, reconstructed minutes agreed 250 times, pace 181 times and defense 185 times. Lens percentages describe historical samples. Chalkboard's eligible game pool and draw weights are unknown. Correctly reading a card does not establish the accuracy of its estimated probability.

## Repeat the checks

Use a full Git checkout with Node 24+, Python 3.9+ and, for the Mac checks, macOS 15.2+ with Swift and the Mac SDK.

```sh
npm test
npm run test:mac
```

The first command rebuilds local outputs, runs 15 Python and 17 JavaScript tests, checks the playtest review and compares estimates on held-out games and seasons. The recording hash test skips if both local recordings are absent. The second builds and verifies both apps and runs three additional tests.

For the native integration checks, open `build/ChalkLensSelfTest.app`, press **Run check** and wait for the result. Then open `build/ChalkRecorderSelfTest.app`. Results appear in `build/lens-auto-check.log` and `build/recorder-check.log`. The recording test writes its own video under `build/recorder-test/`. The replay of 73 saved frames and the simulated explorer controls were separate audit checks.
