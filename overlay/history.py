"""Read just the requested candidate eras from the project's local NBA snapshot.

Runs in isolated Python from the app bundle. Inputs are numeric keys only. The
signed index supplies names and expected totals, never paths or shell commands.
"""
import gzip
import json
import subprocess
import sys
from pathlib import Path

REVISION = '5d583a59b8769b236912782bb4553126a1a425a1'
GRADES = [('Slow', 'Med', 'Fast'), ('Elite', 'Avg', 'Weak'), ('Low', 'Med', 'High')]


def season(root, year):
    blob = subprocess.run(['/usr/bin/git', '--no-replace-objects', 'cat-file', 'blob',
                           f'{REVISION}:history/{year}.json.gz'], cwd=root,
                          env={'PATH': '/usr/bin:/bin', 'GIT_NO_LAZY_FETCH': '1',
                               'GIT_TERMINAL_PROMPT': '0', 'GIT_CONFIG_NOSYSTEM': '1',
                               'GIT_CONFIG_GLOBAL': '/dev/null'},
                          check=True, timeout=4, capture_output=True).stdout
    data = json.loads(gzip.decompress(blob))
    if data['year'] != year:
        raise ValueError('Unexpected season')
    return data['games']


def lookup(root, index, keys):
    if not isinstance(keys, list) or not 1 <= len(keys) <= 10:
        raise ValueError('Expected one board')
    by_id = {(p['id'], p['era']): p for p in index['players']}
    reviews = {(int(r['player_id']), r['date']): r['status'] for r in index['reviews']}
    selected = {}
    for pid, era in keys:
        if type(pid) is not int or type(era) is not int or (pid, era) not in by_id:
            raise ValueError('Unknown player or era')
        selected[pid, era] = dict(id=pid, era=era, name=by_id[pid, era]['name'], games=[])
    for era in sorted({era for _, era in selected}):
        cut = index['thresholds'][str(era)]
        bounds = [(cut['pace_med'], cut['pace_fast']), (cut['def_avg'], cut['def_weak']),
                  (cut['min_med'], cut['min_high'])]
        for year in range(era+1, era+6):
            for gid, date, home, away, _, pace, hd, ad, h, a in season(root, year):
                phase = {'2': 'RS', '4': 'PO'}[gid[2]]
                for team, opp, site, defense, lines in ((home, away, 'H', ad, h), (away, home, 'A', hd, a)):
                    for pid, points, secs, end in lines:
                        if (pid, era) not in selected:
                            continue
                        grades = [labels[int(value >= low) + int(value >= high)]
                                  for labels, value, (low, high) in zip(GRADES, (pace, defense, secs/60), bounds)]
                        status = reviews.get((pid, date), 'closing_lineup' if end else 'unverified')
                        allowed = secs > 0 and status not in ('injury_exit', 'other_exit')
                        closes = allowed and status in ('confirmed_complete', 'closing_lineup')
                        selected[pid, era]['games'].append(
                            [date, team, opp, site, points, secs, pace, defense, *grades,
                             phase, year, int(allowed), int(closes), int(phase == 'RS' and secs >= 360)])
    for key, player in selected.items():
        expected = by_id[key]
        player['games'].sort(key=lambda g: g[0], reverse=True)
        scores = [g[4] for g in player['games'] if g[11] == 'RS']
        if (not scores or len(scores) != expected['n'] or
                abs(sum(scores)/len(scores) - expected['ppg']) > .000051):
            raise ValueError('Incomplete or inconsistent season archive')
    return list(selected.values())


if __name__ == '__main__':
    manifest = json.loads(Path(__file__).with_name('history-index.json').read_text())
    json.dump(lookup(Path.cwd(), manifest, json.loads(sys.argv[1])), sys.stdout, separators=(',', ':'))
