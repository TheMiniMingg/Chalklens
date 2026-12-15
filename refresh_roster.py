"""Rebuild the tracked subset offline from the validated league snapshot in Git."""
import gzip
import json
from pathlib import Path
import subprocess
from collections import Counter

ROOT = Path(__file__).resolve().parent
SNAPSHOT = '5d583a59b8769b236912782bb4553126a1a425a1'


def subset(season, players):
    names = {}
    games = []
    counts = Counter(played=0, zero=0, closing=0, missing=0)
    for game in season['games']:
        teams = [[line for line in side if line[0] in players] for side in game[8:]]
        if not any(teams):
            continue
        games.append(game[:8] + teams)
        for side in teams:
            for pid, _, seconds, closing in side:
                names[pid] = players[pid]
                counts['played'] += 1
                counts['zero'] += not seconds
                counts['missing'] += closing is None
                counts['closing'] += closing == 1
    return dict(year=season['year'], counts=counts, issues=season['issues'],
                names=dict(sorted(names.items())), games=games)


def main():
    roster = json.loads((ROOT/'inputs/roster.json').read_text())
    wanted = {(p['player_id'], p['era']): p['name'] for p in roster}
    if len(wanted) != len(roster):
        raise ValueError('Duplicate player-era in roster')
    seasons, found = [], set()
    for year in range(2001, 2026):
        era = (year - 1) // 5 * 5
        players = {pid: name for (pid, e), name in wanted.items() if e == era}
        blob = subprocess.check_output(['git', 'show', f'{SNAPSHOT}:history/{year}.json.gz'], cwd=ROOT)
        season = subset(json.loads(gzip.decompress(blob)), players)
        found.update((pid, era) for pid in season['names'])
        seasons.append(season)
    if found != wanted.keys():
        raise ValueError(f'No appearances for {wanted.keys() - found}')
    data = json.dumps(seasons, ensure_ascii=False, separators=(',', ':')).encode()
    target = ROOT/'history/roster.json.gz'
    target.with_suffix('.tmp').write_bytes(gzip.compress(data, mtime=0))
    target.with_suffix('.tmp').replace(target)
    print(len(found), 'tracked player eras')


if __name__ == '__main__':
    main()
