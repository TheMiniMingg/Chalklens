# Chalk Lens

Open `build/ChalkLens.app` on the Mac. Look for **Lens 1.5**. **Preview** scores five pairs of sample cards using the text and positions generated with each page. It exercises the parser, scorer and badges without waiting for Vision or sharing a window. Use **Next** and **Previous** or the arrow keys to change pages. Close the sample with ⌘W to return.

## Show percentages

1. Open the native **Chalkboard** app. Lens starts Vision with a bundled image. **OCR starting** can last over a minute on first use. Wait for **OCR ready** before timed play. Click **Show overlay** for automatic capture. On macOS 15.2 or newer you can also click **Choose window** directly and select Chalkboard in the macOS picker. On earlier versions, allow Lens under **System Settings → Privacy & Security → Screen & System Audio Recording** and reopen it if prompted.
2. Keep Chalkboard in front with the line, player name, years, pace, defense and minutes visible together. Pause after scrolling so Lens can read the new cards.
3. Reopen Lens to check its connection. **Hide controls** leaves the overlay running. Click **Stop overlay** or **◼ Lens** in the menu bar to stop. In automatic mode **◼ Lens · Waiting** means Lens will reconnect when the window returns. If a picker session ends, click **Show overlay** again to reconnect.

Lens identifies the native app by its bundle ID `com.taild`. Automatic mode uses its largest visible main window. Picker mode uses only the window you share. Names in other window titles cannot trigger capture. The labels hide when another app comes to the front. The overlay lets clicks pass through and processes frames locally without saving images or capturing audio. If the line is missing or ambiguous, Lens clears the percentages. **Waiting for line and cards** means the window is connected but the card details are incomplete. **No text detected** means Lens could not read any text in the frame. **Waiting for steady cards** means the board changed during a read. Lens ignores minor background animation and clears old percentages when the board changes. A dash means it could not produce an estimate for that card.

**Results · waiting for next board** means Lens found the results or payout screen. Estimates return when the line and complete cards are visible. The controls hide automatically after the first usable estimate. If a connection stalls, stop it and use **Choose window**. If the launcher reports **OCR check failed**, try manual entry under **Open board**. The recognition test and macOS screen access are independent.

## Review a full board

**Open board** shows up to ten players in board order. **Scan window** automatically finds the same app for a single snapshot. You can also paste with ⌘V, open screenshots from one round with ⌘O or add a player manually. If recognition is starting, the first screenshot waits in memory. Click **Cancel** to discard the import. Overlapping cards merge. Start **New board** between rounds, even when the line stays the same.

Click a name to verify the reading, edit the card or inspect matching games. **Details** exposes the sample and sort controls. An amber dot flags fewer than ten exact matches.

## Interpret the number

The percentage estimates how often the player scored strictly above the line. A tie counts as a non-clear. The default sample includes regular-season appearances with recorded playing time and excludes known early exits. The five seasons use season-ending years, so 2020–25 spans 2020–21 through 2024–25.

Lens holds the player, era and minutes band fixed. Each step away from the displayed pace or opponent defense grade multiplies a game's weight by ⅔. The estimate requires an exact match and at least one game with a different grade. The game log shows the unweighted counts for exact matches. Chalkboard's eligible game pool and draw weights are unknown, so these historical estimates can differ from the actual draw probabilities.

## Build and check

Run from the repository root with Python 3, Git, the Swift compiler and a recent Mac SDK. The app targets macOS 14 or newer. The JavaScript tests use Node 24 with built-in SQLite.

```sh
overlay/build.sh
node --test overlay/check.cjs
python3 -m unittest -v overlay.test_history
node overlay/validate.cjs
```

Use the main checkout’s `build/ChalkLens.app` (bundle ID `design.minime.chalklens`). The older panel build uses `design.minime.chalklens.panel`, which macOS treats as a separate app. Both may appear under the same display name. Verify the connection in Lens itself. A Settings switch alone does not confirm that frames are arriving.

The build script leaves a valid, unchanged app in place. The default local signature is tied to a specific build, so a changed build may need a new window selection. To use an existing signing identity across builds, set `CHALK_LENS_SIGN_IDENTITY` to its name or certificate hash before building. The script does not create certificates or change privacy settings.

Keep the app in the checkout's `build` directory. For indexed players outside the bundled roster, Lens reads the requested seasons from the local Git archive at `5d583a5` and checks regular-season totals before using them. A shallow checkout may lack that archive. The standalone `build/ChalkLens.html` supports manual entry and the bundled roster only.

For a native integration check on macOS 14.4 or newer, run `overlay/build.sh --check` and launch `build/ChalkLensSelfTest.app` and click **Run check**. It reads only its own sample window. It checks one-shot scans, live label alignment, window replacement, focus changes, empty screens and stopping. On macOS 15.2 or newer it also tests the selected-window stream with a continuously animated highlight. For a local replay, supply `build/lens-replay-test.png` and a matching `build/lens-replay-test.json` containing the expected rates in thousandths, such as `[137,280]` for 13.7% and 28.0%. These files stay outside the app and Git. The test uses its own window and cannot confirm the macOS grant for Chalkboard. Read the result in the window title or `build/lens-auto-check.log`.

The validation script compares historical estimates on held-out games and seasons. It does not measure calibration on actual Rewind draws.
