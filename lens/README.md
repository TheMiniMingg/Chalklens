# Chalk Lens recovery

Use a **full Git clone** of the private Chalkboard repository at a commit containing this directory. Keep the clone private. Older repository files include session data. A ZIP, a shallow clone or a snapshot of the current files alone cannot restore the database.

On macOS 14 or later with Git, Python 3.9+ and a current Swift toolchain with the macOS SDK, run these commands from the repository root.

```sh
git merge-base --is-ancestor 5d583a59b8769b236912782bb4553126a1a425a1 HEAD
bash lens/build.sh
```

The first command must succeed. The second prints the new ad hoc signed app path under `build/lens.*/`. It does not install or launch anything. For resources alone, run `python3 -B lens/recover.py build/recovered-new` with an unused destination. The optional synthetic run tests use `node --test lens/check-runs.cjs` with a current Node.js.

## What is recovered

The builder reads 25 season blobs (`history/2001.json.gz` through `2025.json.gz`) from the revision above, plus `inputs/nba_bands.csv`, `inputs/season_defense.json`, `lens/shooting.csv` and `lens/exits.json`. The last two preserve the build 20 shooting counts and player exit annotations. See [data credits](Data-Credits.txt). Missing shooting data stays unknown.

The build checks the 1.13.2 build 20 statistical payload across 4,195 player-era entries, 32,095 games and 665,554 player-game rows. The expected SHA-256 of the concatenated binary entry digests ordered by era and player ID is `42868253ecf2a4f9e25288361aa053f5724f32b14ba38cedfb5c4335fa30e6d6`.

## Known differences

This is a recovery variant of the 1.13.3 build 21 interface with a separate bundle ID (`design.minime.chalklens.recovery1133`). It preloads 50 entries and reads the other 4,145 from packaged SQLite instead of using the original 260-entry preload and Python lookup. The viewer contains the full statistical roster. Three synthetic boards replace recorded examples. Private evaluations, viewer observations, personal History, permissions and live session state are excluded. The build does not reproduce either signed release byte for byte. Rebuild missing resources with the command above, even if a legacy dialog mentions research.py.
