# Chalk historical player observations

This is a reduced export of v11 in original CSV record order. There are 921 rows, 53 run IDs and 225 player IDs. Join by run_id, round and player_id together. All three are required. observation_id is populated on 386 rows and blank on 535. Session identifiers can encode times. Keep this export local until audience review.

There are 355 retained scores and 566 blank scores. Of these blanks, 538 were already missing and 28 were withheld. The one source row with lookup_points remains blank for observed_points. There are 265 retained choice flags. A literal zero is an explicit negative observation. Empty means unknown or withheld, never an inferred loss or nonselection. This intentionally sparse sample is not suitable for estimating success rates without missingness analysis.

## Provenance

In provenance.csv, row is the one-based data record, excluding the header. Every field after the keys corresponds to a column of observations.csv. Unknown means absent in v11. Withheld means present without the required corroboration. See field-decisions.csv for all source columns including omissions. No original value was converted or filled.

- logged_round uses the local round record. session_card uses an exact board, round, player ID, name and source match. board_card uses a standalone board, round, slot and name match. Each emitted value also agrees with the card record.
- frame, image and session prefixes identify recorded reveal transcriptions with matching local keys, event ID and source. The suffix panel refers to winner-panel evidence, result to a result reference and pick to a positive choice with a pick reference and consistent order. No footage or screenshots were independently reread.
- manual_board and manual_choice use structured card pointers and explicit display or selection fields. manual_reveal and manual_panel use the corresponding structured result for that card. manual_selection requires a recorded selection reference and listed order. transcribed_result or transcribed_panel requires matching manual replay fields, a referenced result, and an explicitly labeled points value in the recorded detail. Raw messages were hash-checked, not independently reinterpreted.

These are historical transcriptions. Corroborating tables may share an upstream source. No timestamp establishes pre-reveal timing. Version and build reports do not independently verify the running software. Manual choices, results and panel positions are distinct. Do not infer unrevealed alternatives, draw probabilities or prospective performance. No holdout was updated.

## Verification

input-digests.csv lists evidence roles, byte sizes and SHA-256 without private paths. Run shasum -a 256 -c SHA256SUMS inside this folder. With the original local inputs available, run python3 -B reproduce.py NEW_EMPTY_DIRECTORY from the Chalk workspace using the script's actual location. The export does not bundle those inputs.
