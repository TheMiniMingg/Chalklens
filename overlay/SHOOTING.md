# Matched shooting in Lens 1.13.5

**Use the historical count as the primary result.** The direction of the Brier comparison changes when archived panel winners are included with the selected outcomes. It does not establish the probability of winning a draw. The eligible games, selection weights and within-board dependencies are unknown.

## Reading the detail view

Open a player. History shows clears / matches. Matched shooting uses exactly the same player ID, five-season window, sample, minutes, pace and opponent defense. A line change changes the clear threshold but never the pool. The live badge still reports history. Enable Est in the live list or choose the experimental sort in review. The player detail also offers a separate shooting section. The Database game log and CSV include the six original shooting counts.

An unknown card is a retrospective query over the entire candidate pool. The estimate never selects a particular hidden game. The pool can include the hidden game with the same weight as any other candidate, as well as later games. There is no way to remove just that game without identifying it. Reveals and pick statistics are separate audit records. Visible result sheets are rejected. Never interpret a historical card as a pregame forecast.

Under **Check a revealed game**, a valid date switches the detail statistics, PPG, shot rates, charts and matches to earlier completed seasons within that era. This sacrifices the earlier portion of the target season because the reconstructed opponent defense uses end-of-season totals. Selecting **Show target score and matchup** shows what actually happened and whether the game matched in the full era. It cannot affect scoring. A first-season target or an unknown date yields no estimate. Clear the date to return to the whole era. The underlying board keeps its original retrospective counts. The hints themselves describe a completed game.

## Data and reproduction

Source is [SportsDataverse hoopR NBA Stats player box scores](https://github.com/sportsdataverse/hoopR-nba-stats-data/tree/1a1c543ec7270ddf8965ccb2e63cb50f776a29a4/nba_stats/player_boxscores/parquet), seasons ending 2001–2025. Each player_boxscores_YEAR.parquet file must match its Git blob in [inputs/sources.json](../inputs/sources.json). The six raw columns are field_goals_made, field_goals_attempted, three_pointers_made, three_pointers_attempted, free_throws_made and free_throws_attempted. The normal refresh path in import.mjs passes those columns to shooting.mjs. This build used an existing Node 24 runtime and a local reader for the hash-verified dictionary-encoded Parquet pages, with the same shooting.mjs join. No dependencies were installed.

Only lines in history/roster.json.gz are saved. The key is season end, game ID as text and person ID. Check team and points on import, reject duplicates and impossible made/attempt or two/three splits, and reconcile points = 2 FGM + 3PM + FTM. A missing line or incomplete set of counts yields six nulls. A made count of zero on positive attempts is 0%. Zero attempts yield an undefined rate. No estimates are imputed from other players. The original on-demand archive remains available for history only.

The supplement history/shooting.json.gz includes per-season filenames and blob IDs. An adjacent SHA-256 file protects the offline rebuild. Both SQLite files contain games, shooting_sources and the era_shooting view by phase. The Lens payload includes the source URLs, Git blobs and snapshot hash. Rebuild offline with python3 research.py then python3 overlay/export.py. For a normal upstream refresh use npm run refresh in an environment with the project's declared hyparquet dependency. Roster changes require refreshing both snapshots together.

## Calculation

For n exact matches, let H equal the count strictly over the line divided by n. Ties remain in n. Pool makes and attempts separately for twos (FG minus threes), threes and free throws. Never average per-game percentages. For each matching game i, retain **only its volumes** for the shot model. Compute the chance of clearing the line for the sum of independent random variables

    2 Binomial(2PA_i, p2) + 3 Binomial(3PA_i, p3) + Binomial(FTA_i, pFT)

Each p is the pooled conversion rate in that exact sample. Zero attempts add no points. A discrete recursion calculates the tail exactly. S is the mean of those n tail probabilities. Shooting and historical clears share data, so the two components are correlated. This is a blend, not additional observed games. The model ignores hot streaks, shot difficulty, changing roles and dependencies between volume and accuracy.

For the PPG anchor A use the selected sample's era mean. In regular-season or six-minute mode the displayed card PPG is used when within one point of that sample mean. Dated reviews and holdouts always compute PPG only from eligible history. For threshold t = floor(line) + 0.5,

    A = 1 / (1 + exp((t - PPG) × π / (8 × sqrt(3))))
    Est = [n × (H + S) / 2 + 3 × A] / (n + 3)

The equal split, logistic standard deviation of eight points, three-game anchor weight and sample gates are heuristics. Show no estimate below three matches or 30 total FGA, on incomplete shooting or without a match. Flag fewer than ten matches and positive shot-type samples below 30 attempts. Raw counts stay available. The no-shooting comparison substitutes H for S. The separate nearby-grade comparator uses the same minutes band and weights games by (2/3) raised to the total absolute pace and defense grade distance. It does not alter any exact counts.

## Evaluation

The 279 known regular-season card outcomes with all three hints include selected picks and exposed winners. They omit many unexposed outcomes. They are not representative complete boards. In the table, lower Brier loss is better. Pair credit compares a known clear and miss in the same round. Top credit counts the highest ranked known card in mixed-outcome rounds. Pair ties earn half and tied leaders share top credit. These comparisons are dependent and do not measure success across all ten slots.

| Training history | Cards | Method | Brier | Pair credit | Top credit |
|---|---:|---|---:|---:|---:|
| Earlier completed seasons | 170 | Exact | .19063 | 26/69 | 13.25/19 |
| Earlier completed seasons | 170 | PPG blend only | .19598 | 24/69 | 13/19 |
| Earlier completed seasons | 170 | Integrated | .19779 | 24/69 | 15/19 |
| Earlier completed seasons | 170 | Nearby grades | .18421 | 23/69 | 13/19 |
| Earlier seasons minus revealed rows, stored grades | 170 | Exact | .19584 | 25.5/69 | 11.75/19 |
| Earlier seasons minus revealed rows, stored grades | 170 | Integrated | .20086 | 26/69 | 15/19 |
| Full era minus revealed rows, stored grades and future games | 279 | Exact | .18239 | 54/163 | 19/29 |
| Full era minus revealed rows, stored grades and future games | 279 | Integrated | .18657 | 61/163 | 22/29 |

The strict sample lost 56 cards with no earlier season, 11 without an exact match and 42 below the shooting gates. Across all 212 nonempty prior pools, exact and nearby-grade Brier losses were .24484 and .20907, with 32/90 and 36/90 pair credit. The retrospective comparison uses future games and has no forward interpretation.

### Why the removal sensitivity differs from the dated calculation

The primary calculation takes earlier completed seasons. Their end-of-season grades were available before the target season. It can use a different, earlier game that later appeared as a reveal in another run. The recorded card hints remain conditions of this replay.

The legacy sensitivity removed rows of all known reveal games while retaining stored team grades. Those games still contributed to the grades. In the [recomputed check](validate-removal.cjs) we also excluded the 310 known game IDs from both teams’ season totals before rebuilding the training grades. Membership changed in 40 of the original 170 scored cases, including two that lost coverage. Five additional changes occurred among the 109 originally unpaired cases, three of which became scorable. In total 45 of 279 changed. On 168 comparable cases, History / Est losses changed from .19751 / .20264 to .19690 / .20202. See [the baseline row differences](../../ChalkLens-1.11.2/validation/removal.json). This is an archive sensitivity with a retrospective exclusion list. Only the chronological NBA control below replaces the realized hints with pre-target inputs.

### Dated replay and NBA controls in 1.11

The [dated replay](validate-dated.cjs) checks the earlier-season training dates and exact matches against SQL and saves selection status, pick order, winner slot, observation ID, score channel and source reference separately. Among 104 known selected outcomes, 82 had history and 66 had both scores. Their Brier losses were 0.24779 for history and 0.23985 for Est. Of the 175 additional panel winners, 104 supported both scores. Including them gives the 170-card table above. Five selected second picks were themselves scored via a winners sheet and remain selected. Omitting those five leaves 64 comparisons at 0.25510 and 0.24693.

The historical NBA replay used six fixed lines (15.5, 16.5, 17.5, 20.5, 25.5 and 30.5). Its full-season defense included the target and later games in the reconstructed hint. The [new diagnostic](validate-shooting.cjs) recomputes [defense before each date](prior_defense.py) using full-league regular-season games. All games that day are graded before updating totals. A team with no prior game in that season receives no grade. The strict control additionally replaces realized pace and minutes with the most frequent joint pair in the player’s earlier completed seasons in that era. Ties follow the existing pace then minutes category order. The player training histories and PPG use earlier completed seasons only. The fixed roster, factual appearance, date, opponent and historical grade boundaries are assumed given.

| NBA replay | Coverage out of 83,697 | History | PPG blend | Est |
| --- | ---: | ---: | ---: | ---: |
| Original retrospective | 49,102 | .18366 | .17504 | .17226 |
| Earlier defense with realized pace and minutes | 49,086 | .18388 | .17521 | .17245 |
| Chronological proxy with no target measurements | 62,066 | .22957 | .21682 | .21448 |

These rows have different support. On the 46,172 appearances covered by all three, Est loss was .17214, .17215 and .20375 respectively. The first two use realized hints and serve as diagnostics. Selection into the intersection also depends on realized information. The primary chronological result uses all 62,066 eligible appearances. The six lines reuse each appearance. None of these checks establishes live draw calibration or a version ranking. The live badge still uses the full retrospective candidate pool. See [the 1.11.2 baseline report](../../ChalkLens-1.11.2/FINDINGS.md) for denominators, assumptions and the separate manual series.

### Where the exact pool misses

Minutes agreed 279 times, pace 203, defense 255 and all three 184. The remaining 95 revealed games would be absent from the full-era exact pools, even if other candidates matched. There were 71 pace-only disagreements, 19 defense-only and five involving both. All 24 defense errors were adjacent, within one rating point of the separating threshold. The card indicated stronger defense 19 times. Of 76 pace errors, 75 were adjacent, 41 had a higher card grade, and only 27 lay within one possession per 48 minutes of the corresponding threshold. Pace uses estimated possessions, offensive rebounds, turnovers, a .44 free throw coefficient and overtime adjustment. Defense uses regular-season points allowed per 100 estimated possessions. The app's exact possession formula is unknown. Threshold sensitivity is plausible for defense, but rounding alone does not explain the pace discrepancies. No cutoffs were fitted on these reveals.

Run node overlay/validate-boards.cjs for all three archived splits and node overlay/validate-shooting.cjs for rolling seasons. Run node overlay/check-parity.cjs --app after building to verify the literal HTML, data and model in the signed bundle.
