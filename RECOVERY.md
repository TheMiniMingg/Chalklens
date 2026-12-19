> These are inherited [build 17 notes](../ChalkLens-1.12.1/RECOVERY.md). See [build 19](CANDIDATE.md) for current artifacts and tests. Each isolated build has its own local store.

# Chalk Lens 1.12.1 · Build 17

[Recovery controls and storage limits](HISTORY.md) · [Local package](build/ChalkLens.app) · [Restored History](checks/recovery-restored.png)

## Incident on 17 December 2026

The system logs for build 16 (PID 26371) show WebKit treating the main window as invisible at 21:28:54 UTC. WebKit began suspension 240 seconds later, froze the layer tree, and reported a failure to mark all layers volatile at 21:32:58. AppKit processed Quit at 21:33:08. The next launch produced visually nonempty content. No matching app or WebContent crash was recorded before Quit. Visibility flags cannot establish what was on the display. The logs do not identify the cause of the blank window.

A disposable native window loaded build 16's signed HTML on S35 H01 R1. After the window was hidden for at least 252 seconds, the same timeout and layer warning appeared. The page survived, the same ten cards were present, and the WebKit snapshots were byte-identical. The blank display did not recur. [Before](checks/soak-before.png) · [After](checks/soak-after.png) · [Run](checks/soak.log) · [Test](overlay/IdleCheck.swift)

Two earlier checks ([one](checks/idle.log), [two](checks/resume.log)) exited normally but reported a hidden document even at the endpoints. They provided no evidence of a visible resume. The test with a running AppKit event loop above reported visible at both endpoints. A WebKit snapshot measures its own rendering and cannot rule out a display compositor problem.

## Recovery attempts

- **Attempt 1 failed**, exit 1. No recovery scenario ran. The first page did not load within the test's 15-second budget. [Output](checks/attempt-01/recovery.log) · [Preserved files](checks/attempt-01/) · [SHA-256](checks/attempt-01.sha256)
- [WebKit logged Ignore](checks/attempt-01-navigation.log) for the main frame. The relative file URL used by this test had a base URL and failed the exact comparison with an absolute request. [Foundation comparison](checks/url-check.log) shows matching paths and unequal URLs. The app already uses an absolute bundle resource URL. Its navigation restriction remains in place.
- **Attempt 2 completed**, exit 0. The [test change](checks/attempt-02/harness.diff) uses the same bundle lookup as the launcher and checks that the URL is absolute. The [hashes](checks/attempt-02.sha256) show unchanged app executable, bundled page, launcher and controller. [Completed scenarios](checks/attempt-02/recovery.log) used the production Lens controller compiled into a test executable with a disposable WebKit store and a disabled capture preflight. This skips normal application launch, saved frame settings and reader warmup.
- A [separate negative control](overlay/LoadTimeoutCheck.swift) supplied the rejected URL again. It reached the [native error view after 30.2 seconds](checks/blocked-load.log), exit 0. The first attempt had ended before this deadline. This also checked a simulated navigation failure after commit.

| Scenario | Observed result |
|---|---|
| Show healthy window | Original web view, marker and editable card retained |
| Empty document on focus | Removing the test document's body contents prompted for recovery. Cancel kept the view without an immediate repeat prompt |
| Window menu reload | Confirmation replaced the blank view, returned to S35 H02 R1 with ten cards, and kept one local snapshot |
| Simulated WebKit termination | Restored the selected local board once. The open sheet and score rows stayed closed |
| Stale notifications and repeated termination | Old callbacks had no effect. The second simulated exit reached native retry. Clicking retry reopened the saved board |
| Simulated provisional failure | Native fallback reached. Retry returned to Home after leaving History |

The tests injected a blank DOM and called delegate methods. They never killed a renderer. A genuine hang or a blank compositor with intact HTML may require the manual menu. Capture, live play and interruption of an actual import were outside these tests.

## Long idle and actual package checks

The [build 17 controller test](overlay/RecoveryCheck.swift) used a 252-second minimum sleep, then waited one second for presentation. PID 29279 was asleep during the interval. The [run](checks/idle17.log) went from 21:46:00 through 21:50:29 UTC, 269 seconds including scheduling and the final check, and [exited 0](checks/idle17.status). The minimum is not a deadline. There was no interruption or sustained hang. [WebKit logged](checks/idle17-visibility.log) the 240-second timeout, the same volatile-layer error, and then an unfreeze and visible transition with the same WebContent PID. The test required a visible document at both endpoints, the original JavaScript marker and view, ten S35 H02 cards, one local test record, no prompt and identical snapshots. [Before](checks/recovery-before.png) · [After](checks/recovery-after.png) · [Hashes](checks/verified.sha256) · [Build 16 comparison logs](checks/visibility.log). System log files show local Pacific time, eight hours behind UTC.

I separately launched the signed build 17 app from this workspace, confirmed its file URL and version, and used the native compact window. Cancel preserved S35 H02 R1. Option-Command-R followed by Reload restored that board and its ten players. Kenyon Martin's reconstruction on S35 H01 R1 showed the approximate mean and original card value. A second reload returned to H01 R1 with the player sheet closed. Window → Show Lens Window returned the minimized window to the same board. I quit only build 17. This direct package check exercised the menus on a responsive page. The forced empty document, process callbacks and long idle used the test executable.

A brief blank interval is possible while rebuilding WebKit. No history migration runs. The bookmark stores the source filter and board key in memory. Reload never resumes an overlay, restores a spoiler reveal or saves the reconstructed comparison as a prediction.

## Test accounting

- [Offline suite](checks/full-final.log) completed 23 Python and 61 Node tests plus the offline validations. [Bundle suite](checks/bundle-tests.log) completed 14 Node tests. [WebKit and JSCore](checks/webkit.log) covered compact and minimum layouts, calculations, reveal controls, and a separate two-process storage test in a disposable store. [Package verification](checks/verification.log) checked generated and embedded resources, bundle signature, the launcher path and all 25 archive seasons.
- An early build emitted a Swift overload warning for the WebKit readiness check. The final build uses the asynchronous overload with a returned value. [Initial build](checks/build-initial.log) · [Final build](checks/build-final.log)
- At 21:39:44–45 UTC the crash reports identify Playwright (SIGABRT) and chrome-headless-shell (SIGTRAP). Their launching task is unknown. These checks did not invoke those browsers. The [first offline suite](checks/full.log) finished at 21:39:41 UTC. All three build 16 idle processes later exited 0, with the visibility limits above. The failure in attempt 1 occurred later and was explicitly reported by the test.
- Earlier development attempts on the preceding versions also produced diagnostic reports for offscreen-panel-check, storage-check and a metrics probe. Those attempts are excluded from the totals. The complete build 17 checks above were run independently. Actual screen capture, live bets, new outcomes and model accuracy were outside this test.

## Packaged scoring parity

The [per-package SHA-256 manifest and numeric results](checks/packages.json) cover the installed 1.11.2 build 14, the tested 1.12.0 build 16 and this 1.12.1 build 17. All three [signatures verified](checks/signatures.log). The exact model and data also appear inline in each packaged Lens page.

| Identical resource | SHA-256 in all three packages |
|---|---|
| model.cjs | c544eef39148a8cee8bdd49930ea08c7b831dfcfccdb558f973f0ed4d897ff99 |
| overlay-data.json | 80179f94f853d7ba0072993254ed4c2a45fa9c9f278e9cc180ac2bd3bf899c12 |
| history.py | cb90f9d141aba740919bd7da997f0b5b927701dbdb0101854753591675be8c1b |
| history-index.json | 10d536eff63b7966e40ef154d30da71536f16682ff598598c4d7369c18185121 |
| league.zip | eeb2dd30b7cd2d4129b27037dd8d7524d1061a9c85fdd65d807c5267bd926d41 |

The [comparison](overlay/compare-packages.cjs) loads each bundle's own module, data and history helper. It compares the results and matched-row hashes for 30 example cards under six sample filters, two Kenyon Martin PPG cases and one on-demand Grant Long case. All 183 matched exactly, including 154 available estimates and 20 cases without H. It also compared all ten preview marks. The combined result hash was 220a9718b62a6cd20fe57be1ab29b26f68296bfe5620b4f55630e89e574d32ca.

| Common input | H | Est |
|---|---|---|
| Kenyon Martin, 2000–05, Slow / Weak / Med, over 13.5, card 15.2 | 9/12 | 0.7269768970454488 |
| Same inputs with card PPG omitted | 9/12 | 0.7266796012682283 |
| Grant Long, 2000–05, Med / Avg / Med, over 6.5 | 1/3 | Unavailable, missing shooting data |

These are replay calculations. The archived Kenyon reading remains 72.7%. The full-precision 353-game mean remains 15.172804532577903, displayed as ≈ 15.17 PPG. The history fraction and Wilson reference do not establish calibrated draw odds.

The [native JSCore check](overlay/PackageScores.swift) used the same current Swift adapter to independently load each bundle's model and data. All ten complete badge records from five packaged preview inputs matched byte for byte after sorted JSON encoding. [Output and digest](checks/jscore.log). These comparisons do not execute the older native binaries, reproduce OCR from real screens, exhaust every possible combination, or validate prediction quality.

The app executable, metadata and Lens UI differ from both previous versions. The database page differs from 1.11.2 by the explicit spoiler gate, also present in build 16. Build 14 lacks the evaluation archive. The embedded evaluation archive is identical across builds 16 and 17. All preview pairs matched. [Build 16 hashes](checks/preserve16.log) · [Installed hashes](checks/installed.log) · [Original baseline](checks/preservation.log)

## Repeat locally

From this workspace, use the checks in [HISTORY.md](HISTORY.md). The following additional commands use the existing local tools and packages.

```bash
bash overlay/check-recovery.sh
bash overlay/check-recovery.sh --idle
bash overlay/check-recovery.sh --blocked-load
apps=("/Applications/Chalk Lens 1.11.2.app" ../ChalkLens-1.12.0/build/ChalkLens.app build/ChalkLens.app)
node overlay/compare-packages.cjs "${apps[@]}"
swiftc -parse-as-library -module-cache-path build/modules -target "$(uname -m)-apple-macos14.0" \
  overlay/AreaCapture.swift overlay/Reader.swift overlay/ChalkboardWindow.swift overlay/Overlay.swift \
  overlay/Scoring.swift overlay/PackageScores.swift -o build/package-scores
build/package-scores "${apps[@]}"
```
