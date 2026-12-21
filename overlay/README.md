# Chalk Lens 1.14.5

Build 31.

[Matched shooting, data provenance, formula and holdout results](SHOOTING.md) explains the experimental estimate. The exact historical count remains primary.

Open [Launch-Chalk-Lens.command](../Launch-Chalk-Lens.command) from this workspace. The separate bundle identifier lets older installations retain their own settings. A new permission prompt is possible. Check the version in the launcher. **Preview** uses sample text and positions, so it works before Vision is ready and cannot verify screen access.

## Short boards, round labels and edge estimates (1.14.5)

**A board read in part is still saved.** On Dec 20 the ladder book left out 16 of 574 rounds, all boards that never had all ten cards read at once: a frame that read the line wrong (18.5 as 10.5) cleared every card read so far, so the board started over. Now a frame whose line differs from the board's is set aside (**Line misread · board kept**, no badges on that frame) and the cards stay. A misread keeps the board's players, so a frame with this board's players stays set aside however long it lasts (unless the board's own line was read on fewer frames: its first frame was the misread one); a frame with other players than the ten a board can hold is the next board at once; anything else needs the same other line on 3 frames in a row on the game (2 in the panel). A board that still ends its round with some cards unread (a pick card, See who won, ROUND N CLEARED, Game Over or the next round's board) is saved **partial**: the cards read so far, the round's result and your pick, by name if its card was never read. A partial board never counts as SOLVED, a near match, an answer or a seed, and Picks by player leaves it out; Odds counts its result. If the whole board is read later in the same round it replaces the partial one; if more of it is read after a result screen, the cards are saved together as one board of the same run, and the whole board read then replaces the partial one in that run; a pick kept by name then becomes a pick of its card, with the game's result, and counts in Picks by player. A partial board never replaces a whole one, and a stray card read beside a board already saved whole is that board again. The runs export has **partial** and **unplaced** (pick names whose card was not read) columns. Replaying Dec 20's End screens log (11,063 frames, 207 games) through Lens's own reader, board and ladder book code: 1.14.4 kept 543 of 574 rounds and split one game, 1.14.5 keeps all 574 in 207 runs, 27 of them partial, and every round's result agrees with the audit (573 of 573 decided).

**"Make 1 pick" is never R1.** On Dec 20 at 1:53 PM the game showed **ROUND 0 CLEARED · 0X** and then **Round 1 for 1.25x · Make 1 pick** on what was the R2 board, and the book started a new run there. Round 1 always needs two picks, so a one-pick board under Round 1 now continues the open run and never starts one: as its current round when it is that round's board read again (R1 too), and as its next round only when the game showed that round passed (a WINNER card for every pick, as at 1:53 PM, or ROUND N CLEARED, including the game's own ROUND 0 CLEARED that came before that board). Without that proof, for example after a game whose end screen Lens missed, it is not saved, and the open run is left as it was, so the game's GAME OVER still settles it. The game did the same later in a ladder once (Dec 19, 6:25 PM): its cleared screen said **Round 6** at the top but **ROUND 5 CLEARED · Current payout 10X**, and the next board, really Round 7, said **Round 6 for 20x**. A cleared screen whose banner is one round behind the round at the top now counts as that round passed, and a new board under that round (none of its players on the round's board) is saved as the next round. The panel still shows the round the game shows.

**Math sheet need in one decimal** when a card just over the need would read under the rounded-up header (a 63.0% card under a 64%+ need): the header then shows the chosen mode's need to one decimal (still rounded up, as on the strip), and so does the Board view's need line above it, so every card reads the right way against it. A card at or over that need shows its tenth rounded down but never under the need (63.49% shows 63.4%, not 63.5%, under a 63% badge).

**Minutes: 67 more 2000–05 player games on true time** (the 1.14.3 minutes audit's follow-up list, 59 NBA games): 1,282 player games now use play-by-play minutes instead of the box score's whole minutes, each one moving the game's Minutes band. A few 2000–05 cards move: on the 746 boards of the Dec 19–20 night, 33 of 7,460 cards' H (up to 4.7 points) and 268 cards' Typical (45 in whole percent, up to 2.4 points), and no ★ or ◆.

**Edge estimates** (under **⋯**, off at first; shown under the cards so it never moves the strip or the list) says what the test runs say about profit, for anyone deciding how to play. It leads with what to do: take the ★ (on R1 the top two) and cash out after R4 (5.5x). That rule, the one the night test picked, gave back 108–114% per $1 on the night of Dec 19–20 (254 games), 86% on Dec 20 by day (207 games, the only check since) and 98–101% on both (461 games, 95% range 79–121%): about break-even, not proven, and about 4 runs in 5 lose the entry. It also gives each test's edge chance (the chance the true return is over 100%), the pass rate the rule needs and what the picks cleared, how high the ★'s badge runs, what $5 a run comes to, the losing streaks to expect, what an average card gives back, bet size (Kelly) and the free-play and rules caveats. Once your ladder book has 30 decided rounds at each of R1–R4 it adds the same rule at your own rates. Back per $1 is worked out from the counts in the app; the ranges and chances come from `edge_numbers.py` (in the 1.14.5 build notes) and the audits it cites. Display only: no number, badge, ★, need or tip changes.

## Win rate and runs

The runs button sits beside History on Home, in the top bar in Live, and next to History on the board. Once a run has a result it shows your win rate and record, such as **WR 40% · 2W 3L**: runs won or cashed out, and runs lost. Before the first result it shows **Runs 0**. **Check** takes the place of the counts when a reading needs you, and the counts drop out in the narrowest window. Open it for the full record: the win rate, how many runs you won or cashed out, how many you lost, and since when.

The record keeps every launch. Lens saves the counts, and nothing else, in `~/Library/Application Support/Chalk Lens/run-record.json`, beside the ladder book, so every Lens build on this Mac adds to the same record. A run that is still open, or whose result is Unknown, counts for neither side. A cash-out at any rung and a run with all eight rounds won both count as won.

**Reset record…** asks once more, then starts the record again at 0 won and 0 lost. The runs this launch stay in the list, marked **Before reset**, and no longer count. A run that is still going when you reset counts once it ends.

Lens reads the result from the game's own end screen, **Game Over** or **Cashed Out**: **Rounds won** (such as 2 OF 8) and **Payout**. **Game Over** is a loss in the round after the last one won, whatever payout is read: it pays nothing, so a paid amount under it is Vision misreading the $0. **Cashed Out** with a payout is a cash-out at the last round won, and all 8 rounds won is **Won all 8** under any title. The payout can count up on screen, so a $0 that turns into a payout on the same Cashed Out summary becomes a cash-out. Every Game Over in the Dec 15 recordings was a $0 loss. A cash-out shows **Cashed Out** with the payout right away (checked on one screenshot, not yet on a recording), so check your first cash-out in the list and use **Edit** if it is wrong.

## Runs this launch

The number of runs in the list includes partial runs. A first-round offer waits for evidence of play. A later offer can establish a run in progress. **Offered** records what was visible. Only the Game Over summary, a **MISSED** pick card, another explicit result or your correction records Lost or Cashed out. The Game Over can be too brief to read (after the 1.14.2 install, 48 of 56 losses went from the pick card to the next R1 board with no Game Over read), so a MISSED or JUST MISSED card for the open round is a loss in that round once the run is surely over: at its Game Over (which also fills in rounds won), at See who won for R1, at the next R1 board for a later round, at an R2 board after an R1 miss, or when Live breaks or Lens quits. The same card read again, the other R1 card and the R1 board seen again add nothing. A Game Over counts once two frames in a row agree, so one misread frame between others changes nothing. Lens reads a still screen only once, so the latest reading also counts after about a second with no new one, when you leave the screen, or when you quit Lens. A GAME OVER pays nothing, and Vision can misread its $0 (as $8, $6 and so on), so a paid amount under GAME OVER is read as the $0, however many frames agree. With the title unread, a paid amount never counts and the $0 read before it does. Under CASHED OUT the payout counts at once. All 8 rounds won counts under any title, but outside CASHED OUT only once Lens saw the run reach round 8 (Vision can read 3 OF 8 as 8 OF 8). A cash-out amount alone cannot identify the rung. **Partial** marks gaps, incomplete results or a start already in progress.

Open the runs button when it says **Check**, after a break or a possible new run. The latest unlinked reading stays outside the count. Choose **Same as Run** when the previous unknown run continued, **Count as new** for a different played run or **Skip and wait for R1** to leave it out; an open run before it stays out of the count too. **Edit** corrects any run, including its round and outcome. **Remove…** asks again before renumbering. **Add run** records a missed run. Only enable **Follow this run** to keep updating an unknown entry. These controls only change the log.

The list survives stopping Live, Reset and reloading the Lens window. Quitting Lens clears the list, but not the win rate. Saved evaluations use their existing separate History store. Preview, opened images, pastes, area captures and History do not add runs. See [the candidate notes](../CANDIDATE.md) for coverage and limits.

## Capture, real odds and the tip on the game (1.14.4)

**Result screens that animate are read.** Lens drops a reading that a newer frame replaced while Vision read it. The WINNER card, ROUND N CLEARED and the end screens animate, so on Dec 19 every reading of them was replaced: no WINNER card was read and Game Over was read on 41 of 254 games. Lens now passes a replaced reading on when it is a result screen (never a board, a badge or a status), to the Runs list and the ladder book only. Pick cards whose sentence wraps onto two lines, or that show no sentence, are read too. ROUND N CLEARED tells the ladder book every pick so far cleared.

**How many cleared.** A pick card that says **No other players cleared** marks every other card of the board missed. On a miss, **+N** beside **See who won** means N+3 cleared: the ladder book keeps the count even when See who won is not opened, and a list of that many marks the rest missed.

**Free play.** A free-play CASHED OUT shows the multiplier as its payout (1.25X, 2X …) and a full win shows 100X WINNER. They count now, as a cash-out at the rung whose multiplier it is, or as all eight won. A multiplier that is not the rung's, or one under GAME OVER, never counts. The ladder book marks free-play runs (the free_play column of the runs export).

**Runs stay whole.** A lost reply for the live round ends the run in the ladder book, and a board two or three rounds on, within 30 seconds a round, continues the open run rather than starting another (a round's board can go unread).

**Odds** (your real odds; a switch in the CARDS header, off at first) shows, from your ladder book, how often each round's board was cleared, the chance of reaching it and from how many games, counting every decided round since the book first saved a run's end. A round with fewer than 30 decided boards says **not enough yet**. Each rate and reach carries its 95% range (±, the Wilson interval for a round, the delta method for reach): at 254 games R1–R4 are good to about ±5, 7, 8 and 10 points, at 1,000 games about ±2.5, 3.3, 4.2 and 5.2. Display only: no badge, ★, need or tip changes.

**The cash-out tip shows on the game too**, next to the line to beat: **Cash out $27.50**, as big as the spot allows (up to 20 pt), and, when it fits, **Best 54% · needs 60%+**. The panel's tip is bigger too. It fires on the same rules as in the panel (all ten cards read and steady, cashing beats going on in the chosen mode) and comes down with any other frame. It sits over **Next payout**, right of the line's number, and hides that label and its multiplier ("Round 2 for 2x" above still shows it). It covers no card, hint, the line or the pick slot under "Make 1 pick". In a window too narrow for both lines it shows the title alone, then "Cash out" over the amount; without a readable header, on the top edge.

## Live panel (1.14.3)

The live panel reads best first and says only what you need. A one-line top bar holds the round (**R5**), the line (**Line 25.5**, or **7 / 10 seen · Line 25.5** while cards are still being read), a dot that turns green once all ten cards are read and current, **Runs** and **⋯**. Saving is quiet: a new board that is saved with nothing to answer shows no footer, and the top bar names only what needs you (a scroll, an unread PPG, a board that differs from the one you recorded). **⋯ › Record picks…** says **Picks logged · edit…** once the picks are in.

The strip under the top bar shows what you hold and the chosen mode's need (**Holding $27.50 · Play safe needs 60%+**) and the best pick as a bar against a tick at the need, amber when the best pick is short. When the best pick is 5 points or more under the need in R2–R4, or under it at all from R5, it becomes the cash-out tip: **Cash-out tip: take the $27.50**, with **Play safe needs 60%+ · best 53% · 5.5x** under it. In R2–R4 under the need by less, the line adds **Under the need: no tip doesn’t mean go on** and the game shows **Under the need** with the best and the need in the tip's place, in a grey box; from R5, above the need, the line says the top badge runs 6–9 points high there (Dec 19–20), so no tip doesn’t mean go on (1.14.4). On R1, where nothing is paid yet, it says **Pick 2 · both must clear · different teams** and **Top two both clear ≈ 82%**. While the need line waits it says why, such as **Reading 7 of 10 cards** or **A PPG is not read yet**.

The cards are sorted by the same rule as the ★: Typical in whole percent, then H. The ★ card is large, ◆ cards are medium, and the rest take one line each so all ten fit at the default size (110%) at 334 and 356 px. A card that cannot be ranked goes last, in board order. The numbers, the badges, the ★ and the ◆ are the same as in 1.14.2; only the order, the layout and the wording change. On a close call one line says so (**Tie at 67% · tie-breaks unproven**, **Tie at 88% (+2 within 2%)** or **3 within 2% of the top**) and the marked cards show the tie-break line (**+4.5 over line · 22 games**).

The switches sit in the CARDS header above the list, add to the base view and are remembered between launches:

- **Needs**: Play safe and Max EV against the best pick (**best is 4 above**), and a table with both needs for every round. **Math and limits** opens the full explanation.
- **Stats**: era, PPG, hints, raw match rate, over/n, W, Pts SD, games and years under each card, as in 1.14.2.
- **Est**: the experimental estimate, as before. It moves the ★ to Est, turns the game outlines off (the list says so) and starts off with every overlay.
- **My picks**: how often you picked each player in this era and how those picks did, such as **You: 3 picks · 2✓ 1✗**, from the ladder book (picks saved from Lens 1.14.2 on). Lens asks the book when the switch is turned on, when the overlay starts and after a results screen (at most once a minute), never on every frame.
- **Who**: for a player you don't know, the teams he played for in this era (a team he left and rejoined shows both stretches, such as **PHI 2005–07 & 2009–10**), his minutes a game and his points a game season by season, from the card's own regular-season games of 5+ minutes. The same line shows when you hover over a card. Facts only: it changes no number and is not advice.

**⋯** holds Stop overlay, Hide controls, Reset board, Record picks…, Review cards (stops live), the payout schedule (**Game guide** or Unknown), text size, **Board order** (the cards in the game's order instead of best first), **Compact list** (the ★ and ◆ cards on one line too, for small windows; both remembered) and How it works.

**Click a card** in the live panel, or press Enter on it, and its badge blinks a white ring three times on the game window, so you can find it there. It works for a card read on this frame whose badge is on screen, and changes nothing else. Text size runs from 85% to 140% (default 110%) and is remembered; ⌘+ and ⌘− change it and ⌘0 resets it, in the live panel and on the board. Colors match the game window: the ★ is yellow and the ◆ teal.

**Badges on the game (1.14.3).** The ★ badge is filled yellow with near-black text and a ★ before the number when it fits (without room the fill alone shows it). The ◆ badge is tinted teal with a 2 pt teal ring and white text. Every other badge has white text and no ring; orange text still means fewer than 10 games or all/none cleared, and the yellow ★ badge says it with a 2 pt orange ring instead. SOLVED keeps its green tag, and with no room for it the whole badge turns green, ★ or not. The values and which cards are marked are unchanged.

## Era points

Look for **Pts SD** below a current player on the board, or in the live list with **Stats** on. It covers regular-season games of 5+ minutes, the games the cards average, and “g” gives their number. The year count shows how many seasons had data in the five-year era. Open an undated player detail and expand **Era points** to see the mean, high, low and SD of those games. The line below them repeats the figures for all games, which must match the stored table.

Players with fewer than 20 such games are marked **Small sample** in orange. Under 5, Est and W show a dash and H shows only its fraction. Under 2 there is no SD. The card always stays in the list. Among the 3,935 on-demand player eras 962 have fewer than 20 and 448 fewer than 5. None of the 260 tracked ones do. In **Database**, choose **Show database and scores** and then **Players**. Search by name or NBA ID. Choose **Playoffs only** under Source to see the three eras without regular-season data. The game log has a separate unfiltered era summary above its filters.

For a 2015–2020 window the five season ends are 2016 through 2020. High and low are single-game points in the included regular-season rows. The sample SD is √[Σ(points − mean)² / (n − 1)] and requires two games. A lower SD means less variation around that player’s own mean. It does not establish higher scoring, a better pick or an upper or lower bound. These measures have no effect on H, W or Est. See the [coverage notes](../CANDIDATE.md) for exceptions.

## Compare the offers

★ marks the highest **Typical this round** in whole percent, the same number as the card's badge, with ties broken by H. ◆ marks the other cards within 2 points of it, inclusive. Without a known round, or with another sample, ★ follows H and ◆ is within five percentage points. A card needs 5 or more matched games to be ranked. With fewer it still shows its rate and orange flag, but it gets no mark. On the game window, a yellow outline is the ★ and a teal one the ◆, by the same rule.

**Close calls (1.14.2).** When two or more cards are in the ★ and ◆ band, a note above the list says so, such as "Tie: 2 cards at 67%" or "Close call: 3 cards within 2 pts of the top", and each card in the band gets one more line in the same plain style, such as **+4.5 over line · 22 games** or **1.5 under line · 9 games**. It takes the games that match all three hints, the same ones as over/n, and gives the middle game's points minus the line, so half of those games scored more. Inside 2 points the cards are near coin flips, and the line is context, not a verdict: in the tie-breaker research (research/tie-breakers/REPORT.md) more room over the line did no better at the same Typical, and it mostly repeats H. The ★ stays on the best Typical, and the line changes no badge, mark or odds. The ladder book keeps it with the odds of every card. Switch to Est to compare only experimental estimates; ★ and ◆ then follow Est. The bases never substitute for each other.

Read the banked rung on the left of the arrow and the offered board on the right. Choose **Unknown** for a different or unverified payout schedule. On a round 2 to 8 board with the guide payouts, the line under the arrow says what you hold and what the chosen mode needs to go on, such as **Holding $6.25 · Play safe needs 61%+**. Lens no longer says "Favors climb" or "Favors cash": on live boards that line compared the top raw H with a one-step break-even and was too sure of itself. Turn on **Needs** in the live panel for both modes against the best pick and the needs of every round, or open **Math and limits** there for both modes' needs, each card's Typical against the need, the one-step break-even as a reference only, and the assumptions. None of these rates is validated draw odds.

After R1 include the pick instruction in a capture. “Make 1 pick” and “Select a player” are supported. A missing instruction requires a rescan. Unclear, conflicting and multi-pick requirements turn the need line and the tip off. Start a new board if a conflicting reading was wrong. An entirely hand-entered board retains the labeled guide assumption.

Header checks apply even to a read without complete cards. A recognized conflicting count or changed payout stays blocked through later reads of that board. Reset and rescan if a restriction was misread. R1 can show two required and one remaining. A remaining count cannot establish a one-pick total.

In Live and regular-season or 6+ minute review of captured offers, **Check PPG** withholds experimental Est from the list and highlights, and the need line and the tip wait for the PPG. It means the PPG is missing or more than 1 point from our average over games of 5+ minutes. A gap of 0.2 to 1 point is only noted, as in “PPG 0.6 off”. Read the printed PPG again or correct it in review. A PPG that one live frame did not show keeps the card’s last good reading on the same board. After a break in the reading, or if two readings conflict, a missing PPG stays missing. The printed PPG only checks the reading. H, W and Typical do not use it.

While no cards are readable, the controls say **Waiting for cards**. Lens keeps checking incoming images and hides results until it can verify them again. Live readings follow sampled pixels. Wait for the page to settle and verify the names before relying on badges. Old badges may remain visible until Lens detects a change. A detected change clears the previous result, and the need line waits for a steady reading again. An identified countdown can continue without clearing the list. Delays, OCR errors, a frozen image, or two boards that look alike can prevent reliable change detection.

When a live card cannot be read, the other cards keep their rates and Lens reads it again on every later frame. A known card with a missing field keeps its last reading and gets a small “rescanning” tag. A card whose name matches nobody is counted in one note in the list title. The tag and note appear after three such frames in a row, or about a second on a still screen, and clear the same way. Lens reads a new frame only when the picture changes, so on a completely still screen scroll a little to try the card again.

Keep some of the source window on a connected display. If it leaves every display, the board clears. Return the source and rescan all ten offers. When using Choose window, start a new share. Merely covering an on-display source can leave capture active.

Check the source for all ten current, eligible offers before relying on the need line or the tip. **Reset** between runs, including when the round and line repeat. A frozen source can keep sending images. Live state expires after 15 seconds without usable images. See [test evidence and limitations](../CANDIDATE.md).

## Ladder book

The ladder book remembers every Rewind board that Lens has read in the live overlay, and tells you when one comes back.

1. **Scroll through all ten cards.** Start at the top of the board and scroll down. The note counts the cards read and changes to **Board saved · picks not logged** when the whole board is in the book. A board that ends its round partly read is saved as **partial** (1.14.5, see above): its result counts, but it is never matched or solved. If the note names a card whose **PPG** is **not read**, scroll back to that card slowly. Without it, this board may only be a near match later.
2. **Press Record for your picks.** Mark your picks, and the result if you know it. After a loss, also mark who would have cleared from the reveal. The note changes to **picks logged**. Lens marks those picks as cleared only once it sees the next round. Until then, or after the last round, choose the result yourself. **Log R1 picks** stays until the round has all its picks.
3. **Read the flag when a board comes back.**
   - **SOLVED** names the players who cleared on this exact board in an earlier run: same round, line, ten players, years, hints, card order and PPG.
   - **Partly solved** means that some, but not enough, of the picks you need are known.
   - **Near match · verify** means that the players and hints match but something else is not confirmed, such as the card order or a PPG. It never names an answer. Scroll from the top to settle it.
   - **Conflict** means that the same card has both cleared and missed on this board, so the board does not decide the hidden game. No answer is shown.

**New board** means that no earlier run showed this board, and **Seen this run** that only this one did. **Best R2** means that the furthest earlier run on this seed passed R2. A round that was lost does not count.

**If Lens loses track of a run.** After a reconnect, or when R1 could only be partly read again, the next board starts a new run and Lens asks **Continue previous run?** Choose **Yes, continue** if it is the same game, and the earlier picks count as cleared once you are past their round. Choose **No, new run** to keep the runs apart. If the same R1 comes back after a bad frame, the Record sheet offers your earlier picks under **Same game?** Lens never fills them in by itself. After a results screen, a loss or a pass, the same R1 is a new game and nothing is offered. Lens also refuses to join two runs whose picks for the same round differ, and says why.

**If you close Lens in the middle of a run.** The next time, Lens looks up the last run in the book. If its last round has no result and it was open in the last 30 minutes, the first board decides what you see. On the next round, or on the same board again, Lens asks **Continue previous run?** as above. On any other board the note says **Last run's R2 result wasn't logged**, and **Log result** opens that round's sheet. Lens never fills in that result or joins two runs without your tap.

**If a saved board was misread.** **Differs from the board you recorded** means that this reading of the round contradicts the one you saved. Check the hints, then choose **Re-record this board** to replace it. The picks move by player. Until that is settled, reaching the next round does not mark the saved board passed. If you have moved on, the note keeps asking: **R1 differs from what you recorded**. **Re-record R1** then replaces the board with the other reading and moves the picks, but says nothing about the result. Use **Confirm R1 result** to mark it passed yourself.

SOLVED stays through up to three frames, or about a second, in which one card has no readable name and every other card still matches. A PPG missing from one of the two readings counts only if the other is within 0.1 of that player's average over games of 5 or more minutes. The game rounds some averages the other way. Two PPGs that were both read must be equal.

**What the game's own screens add (1.14.2).** Lens also reads the game's result screens and saves what they show, so most runs need no Record at all:

- The **pick card** after SUBMIT (WINNER!, MISSED or JUST MISSED): that card is your pick for the round, with the points it scored, the date and matchup of the hidden game and its box line (minutes, FG, 3PT, FT). A missed pick marks the round lost. R1 is passed once both cards cleared.
- **See who won**: every listed player cleared, with points and game date. Once the whole list is read (as many names as "N players cleared"), every other card on the board is marked missed. A name Lens cannot place on the board keeps the others unmarked.
- **Game Over** or **Cashed Out**: rounds won and the payout. The rounds won are marked passed. A $0 loss marks the next round lost. A cash-out leaves the next board unplayed. The ladder on that screen names the pick of every round played, which fills in any round with no pick logged.
- **The odds shown** for each board: Typical, H, W, Est, the matched games, the ★ or ◆, the close-call line (middle matching game minus the line) and the R1 both-clear chance.

A result screen is only saved when it fits the board Lens recorded for that round: the same line, a player on that board and points on the right side of the line. What you type with **Record** is never replaced. A screen that disagrees with it is left out. Names are matched as the game prints them ("Richard Jeffer...", "B. Ingram", "Middleton"), and only when exactly one card fits.

The book is one file that all Lens versions on this Mac share: `~/Library/Application Support/Chalk Lens/ladder-book.sqlite`. It is not part of the project folder and Lens does not back it up. From the project folder, `python3 overlay/ladder_book.py solved` lists the solved boards, `python3 overlay/ladder_book.py export > ladder.csv` writes every card to a spreadsheet file and `python3 overlay/ladder_book.py runs > runs.csv` writes one row per round of every run, with the picks, their results, the odds shown and how the run ended. `python3 overlay/ladder_book.py players > players.csv` writes your picks by player.

**Picks by player.** In **Runs**, **Picks by player** lists every player and 5-year era you picked, hints left out: how many times they were on a board you played, how many times you picked them, and how those picks passed or failed, with the pass rate. It also counts players you passed over who then cleared (from See who won). **Ties at the top badge** counts the boards where two or more cards showed the same top Typical, and how you broke them: the starred card, the higher H, the higher PPG, the card usually further over the line (the close-call line) or the card further left, and how those picks did. It starts with the picks Lens 1.14.2 saves; earlier books have none.

**Size.** About 32 KB a run in the book, about 40 KB a board in History (about 100 KB a run) and about 70 KB a run in the end-screen log, so 10,000 runs take about 2 GB. The book stays quick at that size (tested with 10,000 runs: each call under 0.15 s, Picks by player 1.5 s). History opens with your newest 1,500 boards and keeps every board on disk.

**End-screen log.** Every result and end screen Lens reads, and every board (its header says *Next payout*), is also written, as the text Vision found and what Lens made of it, to `~/Library/Application Support/Chalk Lens/End screens/`, one file a day. Places on screen are written to 3 decimals (about 50 KB a game). A file holds up to 200 MB, about 4,000 games; past that the day goes on in `end-screens-DAY_2.jsonl`, `_3` and so on (a relaunch goes on in the day's last part), so nothing is dropped up to 50 parts, 10 GB a day. No images are kept. It is there to check a missed or misread end screen afterwards.

## Typical this round

Each card's main number is **Typical this round**, in whole percent: H adjusted to what is typical for such a card in this round. The raw match rate H sits under it with one decimal, such as "Raw match 60.0%" over "9/15", so the two never look alike. Two things make a raw H too sure of itself. The game's own pace and defense hints can be a band away from ours, and the game seems to deal cards whose chance sits near a target for each round. So an H of 95% in R4 is often a card that the two sides label differently.

Lens labels every game of the player again 1,000 times, within what the hints leave open. It weighs the shown combination by how likely the game was to deal it and takes the average clear rate. The same card always gives the same number. Without a known round from R1 to R8 the line is left out.

Typical is the number on the card, the badge on the game window, ★, ◆ and the outline. On live round 2 to 4 picks it was honest: 64.6% shown, 64.9% passed, while H and Est ran about 10 points high. On the Dec 19–20 night (254 games) it matched fair R2+ cards (56.3% shown, 55.3% cleared), but the top card ran high: about 1–3 points in R2–R4, 6 at R5 and 9 at R6 (the winner's curse); H about 7. The cash-out tip compares that top badge with the need. Since 1.14.4 every need looks ahead at how often the top pick really passed (before, they assumed the usual best Typical shown, which runs above real passes, so Max EV wanted 5–10 points too little and never fired), and from R5 the tip fires as soon as the top badge is under the need. No tip still doesn’t mean go on: the panel says so under the need line. These rules are refit after the 1,000-run test. On cards from the same board it ranked no better than H, so treat the ★ as the best number, not a proven better pick. Board order, Games and History still use H. The numbers behind it are provisional.

`python3 overlay/score_fair.py` compares H, W, Typical this round and a flat guess on recorded cards that were not chosen by their result: 97 other cards of lost rungs and 106 picks. Lower Brier scores are better.

| 203 cards, 64.5% cleared | H | W | Flat guess | Typical this round |
| --- | --- | --- | --- | --- |
| Average chance given | 64.3% | 64.4% | 64.5% | 65.7% |
| Brier score | 0.2303 | 0.2281 | 0.2289 | 0.2225 |
| The same without the hidden game in the history, where its date is known | 0.2420 | 0.2384 | 0.2289 | 0.2282 |

That is a small sample, and with the hidden game taken out the number is level with a flat guess. In R1 it said 84.2% on average and 77.6% of those 76 cards cleared. That gap can still be chance, but it is one to watch.

To fit the numbers again, train only on cards that were read on the board before the pick. Never use cards from a winners list, or hints that a reveal filled in: those cards are known because they won.

## Cash-out tip

The live panel can suggest taking the cash. It is only a suggestion, and Lens cannot cash out for you. Since 1.14.4 the same tip also shows on the game window, next to the line to beat (see above). No tip does not mean that you should stay in.

The tip compares the highest **Typical this round** on the board, among cards with 5 or more matched games, with the chance you need to go on. Passing a round also wins the choice to go on, so that need counts the rounds above too. Lens remembers which way you want it judged:

- **Play safe** is the default. It minds losing what you hold, as if you had 20 more entries to play with besides.
- **Max EV** goes by the average alone.

| On the board for | Cash now | Play safe wants | and speaks at | Max EV wants | and speaks at |
| --- | --- | --- | --- | --- | --- |
| R2 | 1.25x | 61.9% | 56.9% | 56.4% | 51.4% |
| R3 | 2x | 63.1% | 58.1% | 58.5% | 53.5% |
| R4 | 3.25x | 62.0% | 57.0% | 59.1% | 54.1% |
| R5 | 5.5x | 59.9% | under 59.9% | 55.0% | under 55.0% |
| R6 | 10x | 58.5% | under 58.5% | 50.0% | under 50.0% |
| R7 | 20x | 55.3% | under 55.3% | 40.0% | under 40.0% |
| R8 | 50x | 69.9% | under 69.9% | 50.0% | under 50.0% |

In R2–R4 it speaks only when the best card is at least 5 points short, because that number is no surer than that. Under the need by less, the need line adds **Under the need: no tip doesn’t mean go on**, and the game shows **Under the need** with the best and the need in the tip's place, in a grey box. From R5 it speaks as soon as the best card is under the need (1.14.4): the top badge runs 6–9 points high there (Dec 19–20: R5+ picks 54.2% shown, 46.0% passed), so a badge under the need is already short (both math checks). Above the need from R5 the line says the badge runs high there, so no tip doesn’t mean go on. On an average R5 board cashing after R4 did slightly better (not proven).

Whenever the tip could show, its spot says what the chosen mode needs instead, such as **Holding $6.25 · Play safe needs 62%+**: the "wants" column rounded up to a whole percent. Compare it with the card numbers yourself. The Board view shows the same line under the arrow. When the tip speaks it reads **Cash-out tip: take the $6.25**, with **Play safe needs 62%+ · best 53% · 1.25x** under it. In R1 the spot shows **Pick 2 · both must clear · different teams** and **Top two both clear ≈ NN%**, the chance that the two top cards both clear, from their Typical.

The tip appears once all ten cards have been read with their names, years, hints and PPG, and the reading has held for three frames or about a second. It goes away at once when anything changes. There is no tip in R1, on a **SOLVED** or **Conflict** board, before the ladder book has answered, or when the round, the number of picks or the payouts are unclear. **Near match** names no answer, so the rates decide.

The tip also works with the ladder book off, which is when Lens cannot run it on your Mac. Only the **SOLVED** and **Conflict** check is skipped then. Everything else stays the same.

What a round above is worth depends on how often you pass it. Since 1.14.4 Lens uses how often the top pick really passed each round on the Dec 19–20 night (254 games, the top badge every game): R2 129/200 (64.5%), R3 81/125 (64.8%), R4 51/82 (62.2%), R5 27/51 (52.9%) and R6 to R8 together 13/36 (36.1%). Before, it used the usual best Typical shown on 60 recorded boards (R2 68.1% … R6–R8 47.1%), which runs high as a pass rate, so Max EV wanted 5 to 10 points too little and never spoke (math check and every-number audit, Dec 20). Play safe moves by at most 1.4 points. These rates are good to several points either way (R5 ±13) and are refit after the 1,000-run test. `python3 overlay/round_odds.py` still prints the older usual-best table.

## Review previous players

Choose **History** from the launcher or the board. Search for a player and choose the previous game and round. Open the player, then **Show calculation and inputs**. **Show games and scores** may expose the hidden game or later scores. Each player starts with rows concealed. Local autosave is on by default and can be disabled in History. Read the [guide to storage, archived readings, reconstruction and uncertainty](../HISTORY.md).

## Read a board

- **Capture area** (⌘R) reads one rectangle. Include the line, names, years and three hints. Escape cancels. If you see **Area shortcut**, press ⌃⇧⌘4, drag around the cards, then choose **Paste**. For more of the same board, scroll and capture overlapping rows. Choose **New board** between rounds.
- **Live overlay** follows the native Chalkboard window. Keep it in front and pause after scrolling. On macOS 15.2 or later, **Choose window** lets you share one window for the session. Use **◼ Lens** in the menu bar to stop. Lens processes images locally. It removes the temporary area selection after reading it and does not record audio or keep live frames.
- **Open board** lets you add or edit cards and import screenshots with ⌘O. **Details** exposes the sample and sorting controls. **Database** (⌘D) opens the tracked game explorer. Its hints are the ones H uses, so a game log filtered by a card's hints at **5+ minutes · RS** has as many games as that card's H.

**Live and Preview use regular-season games of 5+ minutes.** Finishers and other sample filters apply only while reviewing a board. **Review cards (stops live)**, under ⋯ in the live panel, opens the live sample so the counts agree.

Lens combines up to ten players across scrolls only while it can read the same round number and line. A missing round limits the list to the current frame. A changed round, conflicting round labels or a results screen clears the previous list. If a new run has the same round number and line and you skipped the results screen, press **Reset** to reread the board.

Keep the points line and each named hint visible. Lens rejects payout text, broken numbers, duplicate labels and missing hints. A conflicting line pauses scoring. **Last read** marks a paused list, and review stays disabled until a usable frame arrives. Use **Reset** if the first read was wrong. A clearly formatted OCR error can still look like a valid line or hint.

Lens accepts a clipped name only when the first name and a sufficiently long prefix identify one player in that era. Check unresolved names manually. A dash can also mean missing hints, unavailable history or zero matching games. It never means a 0% rate.

## Read a historical rate

The native badge is one line beside the years, between the player’s name and the Pace row, so it covers neither. It shows the same whole-% Typical as the live list. Without a known round it shows H with one decimal, and with fewer than 5 matched games, or when all or none of them cleared, the count instead, such as 3/4. On a solved card, **SOLVED** stands in front of the percentage on the same line. A narrow window shows a green ✓ there. The smallest windows turn the whole badge green. Below 32 points of available width or when the badge would run outside the view, check the live list. A dash means unavailable.

The board and live list summarize only rated histories. The median weights each rated card equally. A real zero with one or more past games counts. A missing rate never enters that median or ranks above a rated card. The summary describes cards already read. The ten-card count indicates how much of the board has been seen. Rates from one board share a line and can be dependent.

**W**, the weighted history, sits next to H. Our pace and defense figures differ a little from the ones behind the cards, so W counts every game in the card’s minutes band by the chance that it printed the same hints. “W 64.0% · 23.5 g” means a weighted rate of 64.0% from games worth 23.5 full matches. Under 10 is orange. Typical is the main figure, and the badges and rankings do not use W. See [the formula](SHOOTING.md#w-the-weighted-history).

**Est** is optional, and in Live it shows only with the **Est** switch on, and it starts off with every overlay. On live round 2 to 4 picks it ran about 10 points above results. In review, choose **Est** under Sort or open **Show calculation and inputs** on a player. A separate Est warning concerns shot counts. The orange historical badge now depends only on historical match count and extremes.

The detail view shows how far one changed result moves the history and the range after omitting each represented season in turn. These describe sensitivity to the observed sample. Even a narrow range can be biased by missing candidates and reconstructed hints. A dated review requires a unique appearance and omits its entire season and later seasons. The database keeps unknown results blank even if a player is absent from a winners list.


By default, each regular-season game of 5+ minutes counts once. The 2005–10 era spans 2005–06 through 2009–10. Points must exceed the line. Ties stay in the denominator. The displayed rate uses only games matching the player, era and all three reconstructed hints. The separate experimental estimate combines the player’s average in the same minutes band with matched shooting and clears. Orange flags fewer than ten matches or a record of all or no clears. The eligible games and draw weights are unknown.

Click a player to see how each filter changes the count. Compare the rate without defense and with minutes alone. **Scoring** shows the point distribution and sample standard deviation, which measures variation in points. After a reveal, open **Check a revealed game** and enter its date, then choose **Show target score and matchup** to see the score and which filters passed. The detail view switches to earlier completed seasons only. The board remains unchanged.

**Kobe Bryant, 2005–10, over 15.5.** Of 394 regular-season games, 115 had medium minutes, 39 also had medium pace and 13 also faced elite defense. All 13 cleared. Without the defense filter, 37 of 39 cleared. The [January 3, 2010 game](https://www.nba.com/game/0020900493/box-score) is in the database. Bryant scored 15 in 32:04. His minutes and the estimated 95.18 pace fit the card. Dallas rated 104.46, above the [elite cutoff of 103.6](https://helps.chalkboard.io/en/articles/18322281-rewind-reading-the-card), so the defense filter excluded this miss.

Across 279 checkable regular-season reveals, minutes agreed on 279, pace on 203 and defense on 263. All three agreed on **191 of 279**. These are retrospective checks of hint labels. They cannot establish the odds for a new draw. Defense uses NBA.com’s season rating for 2020–25 and our season points allowed per 100 estimated possessions before that. For 2000–05, true playing times replace whole-minute ones where the minutes hint changes. Rounding pace to tenths gave the same number of agreements as using full precision.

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
python3 overlay/score_methods.py
node overlay/check-stats.cjs --list
bash overlay/check-badges.sh
bash overlay/check-webkit.sh
```

Open `build/ChalkLensSelfTest.app` and click **Run check**. It reads its own window to test recognition, clipped names, conflicting inputs, delayed results, reset, reconnect and stop. Read the title or `$TMPDIR/lens-auto-check.log`. This does not verify a live Chalkboard permission grant.

For a local replay, put a frame in `build/lens-replay-test.png` and expected matched rates in `build/lens-replay-test.matched.json` as integer thousandths (208 means 20.8%). Run `CHALK_LENS_TEST_REPLAY=1 ./overlay/build.sh --check` before opening the self-test. This copies the pair into only the self-test bundle. Rerun `./overlay/build.sh --check` without the flag to remove the bundled copy.

The build preserves an unchanged signed app. A changed build can require a fresh window selection. Set `CHALK_LENS_SIGN_IDENTITY` to use an existing signing identity. The build leaves privacy settings unchanged.
