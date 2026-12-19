"""Read requested candidate eras from the bundled NBA snapshot.

Runs in isolated Python from the app bundle. Inputs are numeric keys only. The
signed index supplies names and expected totals, never paths or shell commands.
"""
import gzip
import hashlib
import json
import subprocess
import sys
from zipfile import ZipFile, ZipInfo
from pathlib import Path

REVISION = '5d583a59b8769b236912782bb4553126a1a425a1'
GRADES = [('Slow', 'Med', 'Fast'), ('Elite', 'Avg', 'Weak'), ('Low', 'Med', 'High')]


def archive(root, year, package=None):
    name = f'{year}.json.gz'
    if root is None:
        # App runtime has no dependency on the working directory or Git.
        with ZipFile(Path(__file__).with_name('league.zip')) as bundled:
            blob = bundled.read(name)
    elif (Path(root)/'history/league.zip').is_file():
        # Standalone workspace snapshot. Fail on corruption instead of silently
        # dropping all on-demand players when there is no Git checkout.
        path = Path(root)/'history/league.zip'
        if hashlib.sha256(path.read_bytes()).hexdigest() != 'eeb2dd30b7cd2d4129b27037dd8d7524d1061a9c85fdd65d807c5267bd926d41':
            raise ValueError('Unexpected league archive')
        with ZipFile(path) as bundled:
            blob = bundled.read(name)
    else:
        blob = subprocess.run(['/usr/bin/git', '--no-replace-objects', 'cat-file', 'blob',
                               f'{REVISION}:history/{name}'], cwd=root,
                              env={'PATH': '/usr/bin:/bin', 'GIT_NO_LAZY_FETCH': '1',
                                   'GIT_TERMINAL_PROMPT': '0', 'GIT_CONFIG_NOSYSTEM': '1',
                                   'GIT_CONFIG_GLOBAL': '/dev/null'},
                              check=True, timeout=120, capture_output=True).stdout
    if package is not None:
        package.writestr(ZipInfo(name), blob)
    data = json.loads(gzip.decompress(blob))
    if data['year'] != year:
        raise ValueError('Unexpected season')
    return data


def season(root, year):
    return archive(root, year)['games']


def census(root, package=None):
    # A five-year PPG threshold is not a known eligibility test. Index every
    # player-era with an RS appearance, including active players and short runs.
    totals = {}
    for year in range(2001, 2026):
        era = (year - 1) // 5 * 5
        data = archive(root, year, package)
        for game in data['games']:
            if game[0][2] != '2':
                continue
            for side in game[-2:]:
                for pid, points, secs, _ in side:
                    key = pid, era
                    row = totals.setdefault(key, [data['names'][str(pid)], 0, 0, 0, 0])
                    row[1] += points
                    row[2] += 1
                    if secs >= 360:
                        row[3] += points
                        row[4] += 1
    return [dict(id=pid, era=era, name=name, n=n, ppg=round(pts/n, 4),
                 sixPPG=round(six_pts/six, 4) if six else None)
            for (pid, era), (name, pts, n, six_pts, six) in sorted(totals.items())]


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
                for team, opp, site, lines in ((home, away, 'H', h), (away, home, 'A', a)):
                    defense = index['defense'][str(year)][opp]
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
    json.dump(lookup(None, manifest, json.loads(sys.argv[1])), sys.stdout, separators=(',', ':'))
