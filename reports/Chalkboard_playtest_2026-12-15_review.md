# Chalkboard Rewind playtest

December 15, 2026 UTC · 29 runs · 67 rounds · 96 picks · 178 players seen

**Your picks cleared 66 of 94 visible scores (70.2%).** That held across both recordings, with 32/46 in the first and 34/48 in the second. The two hidden individual scores stay blank. The app showed enough to establish the result of every round.

## Where the runs ended

| Stage | Mean line | Individual scores over the line | Rounds won |
| --- | ---: | ---: | ---: |
| Round 1, both picks required | 16.2 | 43/56 (76.8%) | 16/29 (55.2%) |
| Rounds 2–8, one pick required | 21.5 | 23/38 (60.5%) | 23/38 (60.5%) |
| All rounds | | 66/94 (70.2%) | 39/67 (58.2%) |

Round 1 ended 13 of the 28 finished runs. On 11 of those 13 boards, one player cleared and the other missed. The remaining two boards each had a confirmed miss and a hidden second score. The last run paused after John Wall scored 28 and Vince Carter scored 23 against 18.5. It counts as a Round 1 win and has no final result.

The longest run reached Round 8 with 241 points across nine picks. Paul Pierce scored 17 against 22.5. All ten cards were captured on that board. Norman Powell (37), Fred VanVleet (27), Mo Williams (26) and Richard Hamilton (23) cleared. Only one run reached that stage.

## How card order affected the sample

The playtester described choosing the first available cards for speed. I checked that pattern against the submitted slots. Round 1 required two cards, so the comparison uses the first pair in either order. Later rounds required one card.

| Selection | Times used | Rounds won |
| --- | ---: | ---: |
| Slots 1 and 2 in Round 1 | 27 of 28 openings with known positions | 16/27 (59.3%) |
| Slot 1 in Rounds 2–8 | 36 of 38 single-pick rounds | 23/36 (63.9%) |
| Slot 1 in Rounds 2–8, excluding the longest run | 30 of 31 single-pick rounds | 17/30 (56.7%) |

All eight picks across the first seven rounds of the longest run cleared. In the second recording, the Round 8 board opens around 25:08. Chris Paul was first and briefly selected. The final choice was Paul Pierce in slot 6. Around 25:41 the winners panel lists four players in slots 5, 8, 4 and 3. Paul Pierce’s own result shows 17 against 22.5. Chris Paul’s score and outcome are unknown. Absence from the winners panel cannot establish what would have happened with the first card.

The two later-round exceptions were Allen Iverson in slot 2 and Paul Pierce in slot 6. Both missed. With only two exceptions and incomplete results for the other cards, this playtest provides a baseline for fast selection. It cannot establish a first-slot advantage. The hint comparisons below describe the cards selected under this approach.

## Which card hints separated outcomes?

These are the 90 picks with both a score and all three app hints. Four more had scores without complete hints. Each row compares selected players only.

| Hint | File 1 | File 2 | Combined |
| --- | ---: | ---: | ---: |
| Minutes · Med | 11/15 | 12/14 | 23/29 (79.3%) |
| Minutes · High | 19/27 | 22/34 | 41/61 (67.2%) |
| Defense · Elite | 9/12 | 11/16 | 20/28 (71.4%) |
| Defense · Med | 9/13 | 16/22 | 25/35 (71.4%) |
| Defense · Weak | 12/17 | 7/10 | 19/27 (70.4%) |
| Pace · Slow | 12/18 | 10/15 | 22/33 (66.7%) |
| Pace · Med | 9/12 | 12/16 | 21/28 (75.0%) |
| Pace · Fast | 9/12 | 12/17 | 21/29 (72.4%) |

**Minutes are worth retesting.** Medium beat High in both files. The gap was 12.1 percentage points, with a 95% interval from −4.8 to +30.6. Later rounds also gave High picks a tougher average line (22.0 vs 20.6). No selected player with a known hint had Low minutes.

**Defense showed little separation.** All three rates were within 1.1 percentage points. Pace changed direction by stage. Fast beat Slow in Round 1 (18/22 vs 8/13), while Slow led in later rounds (14/20 vs 3/7). Only seven later picks had Fast pace.

**The displayed scoring average is tied to the round.** Players above the line in average points per game cleared 44/60 (73.3%), compared with 21/32 (65.6%) at or below it. But 49 of the 60 above-line picks were in Round 1. In later rounds the comparison narrowed to 7/11 vs 16/27. Two scored picks lacked a visible average.

## What the box scores explain

| Displayed box scores | Minutes | Field goal attempts | Field goal % | Free throw attempts |
| --- | ---: | ---: | ---: | ---: |
| 61 clears | 36.8 | 19.0 | 51.0% | 6.8 |
| 28 misses | 37.9 | 14.8 | 37.0% | 3.0 |

Clears averaged 4.3 more shots and 3.7 more free throw attempts despite playing about a minute less. The same directions appeared in both recordings. Shooting percentages pool makes and attempts. These figures explain completed games. A pre-pick test would have to use information available on the card or historical averages calculated without the revealed game.

## Why the historical matches matter

The app and local NBA records agreed on player, date and points for all 254 scored entries. Among the 250 with complete hints, the minutes band matched **250/250**, estimated pace matched **181/250**, and opponent defense matched **185/250**. All 65 defense disagreements went in the same direction. Chalkboard labeled the opponent tougher, by one category in 63 cases and two categories in two cases.

I tested raising both defensive rating cutoffs, using file 1 to fit offsets and file 2 to check them. The largest improvement came from accounting for era.

| Check | Current cutoffs | Shared offset | Era offsets |
| --- | ---: | ---: | ---: |
| File 1, fit | 94/123 | 111/123 | 115/123 |
| File 2, comparison | 91/127 (71.7%) | 108/127 (85.0%) | 113/127 (89.0%) |
| File 2, opponent-seasons absent from file 1 | 75/106 | 89/106 | 92/106 |
| File 2, picks only | 33/48 | 39/48 | 41/48 |

The shared adjustment was +0.8 points allowed per 100 possessions. In order from the 2000–05 era through 2020–25, the offsets were +0.8, +0.7, +1.0, +1.0 and +1.4. The test searched −4.0 through +4.0 in tenths and favored the smallest absolute adjustment on ties. Some eras had several equally good fits. This exploratory comparison measures label agreement. It does not establish the app’s formula or improve a demonstrated scoring forecast. The original thresholds remain unchanged.

## What to capture next

**Scroll through all ten cards before each pick.** Only 12/67 boards showed all ten positions. Of the 94 picks with a known position, 91 came from slots 1 or 2. In later rounds, 36/38 came from slot 1. Position, choice and the displayed hints are difficult to separate with that coverage.

**Keep the individual result and winners panel separate.** In all six observed Round 1 cases where the first player cleared and the second missed, the panel omitted the successful first player. In all five cases with a visible first miss and second clear, the panel included the second player. The 160 visible scores from unselected players were all winners. Using those as a comparison group would bias the result.

**Retest the cutoffs on the next recording without adjusting them again.** Keep the first two files as exploratory data. Check both agreement with the app and scoring outcomes separately.

## Audit trail

The [player log](Chalkboard_playtest_2026-12-15_combined.csv) contains 420 distinct player-round entries, including 336 card positions and 332 entries with full hints. The [round log](Chalkboard_playtest_2026-12-15_rounds.csv) shows the line, reveal order, individual scores and outcome. The [capture notes](../inputs/sessions/playtest-20261215-notes.md) cover missing scores, a team-score discrepancy, the recording gap and the video manifest. The two recordings share one run. The first-file checkpoint overlaps the combined log.

The intervals use 10,000 bootstrap samples of entire runs. They reflect sampling variation within these selected runs. Repeated players, selective reveals and changes in the way cards were viewed limit generalization. To reproduce the checks from the repo root, run the following commands.

```sh
python3 research.py
python3 -m unittest -q
python3 review_playtest.py
```
