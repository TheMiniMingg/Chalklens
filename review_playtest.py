"""Audit the December 15 Rewind capture. Run after python3 research.py."""
import argparse
import csv
import io
import random
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path
from statistics import mean

from research import BANDS, OUT, ROOT
from results import PLAYTEST_FIRST as FIRST, PLAYTEST_LAST as LAST

BASE = ROOT / 'reports' / 'Chalkboard_playtest_2026-12-15'
DEFENSE = ('Elite', 'Med', 'Weak')


def capture(db):
    """Reconcile observed rows with the matching historical record."""
    db.row_factory = sqlite3.Row
    with Path(str(BASE) + '_combined.csv').open(encoding='utf-8') as f:
        observed = list(csv.DictReader(f))
    key = lambda r: (r['run_id'], int(r['round']), int(r['player_id']))
    index = {key(r): r for r in observed}
    q = """SELECT review.*, g.source_drtg FROM review LEFT JOIN games g USING(player_id,game_id)
           WHERE run_id BETWEEN ? AND ?
           ORDER BY run_id,round,slot,review.player"""
    rows = [dict(r) for r in db.execute(q, (FIRST, LAST))]
    assert len(index) == len(observed) == len(rows)
    for row in rows:
        original = index[key(row)]
        fields = dict(points='points_shown', line='points_to_beat', slot='card_slot',
                      app_minutes='app_minutes_hint', app_defense='app_opponent_defense',
                      game_id='matched_game_id', era='era_start', winner_slot='winners_list_position')
        for name in ('picked', 'player', 'pick_order', 'app_pace', 'minutes_displayed',
                     'game_date', 'fgm', 'fga', 'three_pm', 'three_pa', 'ftm', 'fta', 'source'):
            fields[name] = name
        for name, target in fields.items():
            value = row[name]
            assert original[target] == ('' if value is None else str(value)), (key(row), name)
        assert row['result'] != 'conflict'
        if row['picked']:
            assert (row['outcome'] or '') == original['observed_outcome'], key(row)
        assert (row['game_id'] is None) == (row['points'] is None)
        if row['fgm'] is not None:
            assert row['points'] == 2*row['fgm'] + row['three_pm'] + row['ftm']
        # The first in-progress run has no slot-linked board number.
        row['file'] = 1 if (row['board'] or 25) <= 56 else 2
    return rows


def hit(r):
    return int(r['points'] > r['line'])


def rate(rows):
    n = len(rows)
    k = sum(map(hit, rows))
    return f'{k}/{n} ({100*k/n:.1f}%)' if n else '—'


def contrast(rows, left, right, value=hit):
    """Difference in means. Draw whole runs so a pair stays together."""
    by_run = defaultdict(lambda: [0, 0, 0, 0])
    for row in rows:
        entry = by_run[row['run_id']]
        side = 0 if left(row) else 2 if right(row) else None
        if side is not None:
            entry[side] += value(row)
            entry[side + 1] += 1
    units = list(by_run.values())
    rng = random.Random(20261215)
    draws = []
    for _ in range(10000):
        a, n, b, m = map(sum, zip(*rng.choices(units, k=len(units))))
        if n and m:
            draws.append(a/n - b/m)
    draws.sort()
    a, n, b, m = map(sum, zip(*units))
    return a/n-b/m, draws[int(.025*len(draws))-1], draws[int(.975*len(draws))-1]


def grade(r, shift=0):
    """Shift both era boundaries by shift tenths of a point per 100 possessions."""
    # Reproduce the original report's baseline and offset study. The current
    # Lens reconstruction is evaluated separately by hint_audit.py.
    rating = round(r['source_drtg'] * 10)
    return DEFENSE[sum(rating >= round(t*10) + shift for t in BANDS[r['era']][2:4])]


def fit(rows):
    return max(range(-40, 41), key=lambda s: (
        sum(grade(r, s) == r['app_defense'] for r in rows), -abs(s), -s))


def check_defense(checkable):
    first = [r for r in checkable if r['file'] == 1]
    second = [r for r in checkable if r['file'] == 2]
    # Test by recording, and additionally remove shared opponent-seasons.
    season_key = lambda r: (r['opponent'], r['game_id'][3:5])
    trained_on = {season_key(r) for r in first}
    unseen = [r for r in second if season_key(r) not in trained_on]
    fixed = fit(first)
    offsets = {e: fit([r for r in first if r['era'] == e]) for e in BANDS}
    print('Tenths added to both cutoffs, common then by era', fixed, offsets)
    for name, rows in [('File 1', first), ('File 2', second), ('New opponents by season', unseen),
                       ('File 2 picks', [r for r in second if r['picked']])]:
        counts = [sum(grade(r, model(r)) == r['app_defense'] for r in rows)
                  for model in (lambda r: 0, lambda r: fixed, lambda r: offsets[r['era']])]
        print(name, len(rows), 'baseline, shared, by era', *counts)
    changes = Counter(DEFENSE.index(r['app_defense']) - DEFENSE.index(grade(r)) for r in checkable)
    print('Defense category changes, negative means tougher', changes)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check',action='store_true',help='Verify the saved rounds without rewriting the report.')
    check=parser.parse_args().check
    db = sqlite3.connect((OUT / 'nba.sqlite').as_uri()+'?mode=ro', uri=True)
    assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
    assert not db.execute('PRAGMA foreign_key_check').fetchall()
    rows = capture(db)
    picks = [r for r in rows if r['picked']]
    known = [r for r in picks if r['points'] is not None]
    boxes = [r for r in known if r['minutes_displayed'] is not None]
    checkable = [r for r in rows if r['game_id'] and r['hint_status'] == 'complete']
    rounds = defaultdict(list)
    panels = defaultdict(list)
    totals = defaultdict(list)
    for r in rows:
        key = r['run_id'], r['round']
        if r['winner_slot']:
            panels[key].append(r)
        if r['picked']:
            rounds[key].append(r)
            totals[r['run_id']].append(r)
    summaries = {r['run_id']: r for r in db.execute(
        'SELECT * FROM run_summaries WHERE run_id BETWEEN ? AND ?', (FIRST, LAST))}
    print('Rows, players, runs, finished, rounds, picks, shown, box scores, cleared',
          len(rows), len({r['player_id'] for r in rows}), len(totals), len(summaries),
          len(rounds), len(picks), len(known), len(boxes), rate(known))
    print('Cards, full boards, three hints, historical matches',
          sum(r['slot'] is not None for r in rows),
          sum(n == 10 for n in Counter((r['run_id'], r['round']) for r in rows if r['slot']).values()),
          sum(r['hint_status']=='complete' for r in rows), sum(bool(r['game_id']) for r in rows))
    print('Slots 1 or 2, known slot', sum(r['slot'] in (1,2) for r in picks), sum(bool(r['slot']) for r in picks))
    print('Missing individual scores', [(r['run_id'],r['player']) for r in picks if r['points'] is None])
    for k, s in summaries.items():
        if all(r['points'] is not None for r in totals[k]):
            assert sum(r['points'] for r in totals[k]) == s['points_scored']
    fields = 'run_id round file points_to_beat players_in_reveal_order scores_shown cleared winners_listed cleared_pick_omitted run_status'.split()
    output=Path(str(BASE)+'_rounds.csv')
    with io.StringIO(newline='') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(fields)
        for (run, n), group in rounds.items():
            assert len(group) == (2 if n == 1 else 1)
            # The separate note for 0755 establishes Carter then Ellis.
            group.sort(key=lambda r: r['pick_order'] or (1 if r['player']=='Vince Carter' else 2))
            shown = [r for r in group if r['points'] is not None]
            assert len(shown)==len(group) or any(not hit(r) for r in shown)
            won = len(shown)==len(group) and all(map(hit, shown))
            if run in summaries:
                assert won == (n <= summaries[run]['rounds_won'])
            panel = panels.get((run, n))
            hidden = [r['player'] for r in shown if hit(r) and not r['winner_slot']] if panel else []
            w.writerow([run, n, group[0]['file'], group[0]['line'], ' / '.join(r['player'] for r in group),
                        ' / '.join(str(r['points']) if r['points'] is not None else '?' for r in group),
                        int(won), len(panel) if panel else '', ' / '.join(hidden),
                        summaries[run]['status'] if run in summaries else 'in_progress_at_stop'])
        report=f.getvalue()
    for n in range(1, 9):
        group = [g for (k,i),g in rounds.items() if i == n]
        clears = sum(all(r['points'] is not None and hit(r) for r in g) for g in group)
        print('Round', n, 'won', clears, '/', len(group), 'mean target', round(mean(g[0]['line'] for g in group), 2))
    for field in ['file','app_minutes','app_pace','app_defense']:
        for v in sorted({r[field] for r in known if r[field] is not None}):
            g = [r for r in known if r[field] == v]
            print(field, v, rate(g), *(rate([r for r in g if r['file']==i]) for i in (1,2)))
    for stage in [True, False]:
        group = [r for r in known if (r['round']==1)==stage]
        print('Round 1' if stage else 'Later', rate(group))
        for above in (True,False):
            print('PPG > line', above, rate([r for r in group if r['card_ppg'] is not None
                                             and (r['card_ppg'] > r['line']) == above]))
    for field, a, b in [('app_minutes','Med','High'),('app_pace','Fast','Slow'),('app_defense','Weak','Elite')]:
        print(a, 'minus', b, 'percentage points, 95% run bootstrap',
              [round(100*v,1) for v in contrast(known, lambda r:r[field]==a, lambda r:r[field]==b)])
    for outcome in [1, 0]:
        g = [r for r in boxes if hit(r)==outcome]
        print('Clear' if outcome else 'Miss', len(g),
              *(round(mean(r[f] for r in g),2) for f in ['minutes_displayed','fga','fta']),
              'FG%', round(100*sum(r['fgm'] for r in g)/sum(r['fga'] for r in g),1))
    for field in ['minutes_displayed','fga','fta']:
        print(field, 'clears minus misses, 95% run bootstrap',
              [round(v,2) for v in contrast(boxes, hit, lambda r:not hit(r), lambda r:r[field])])
    print('Checkable reveals, minutes and pace matches', len(checkable),
          *(sum(r['app_'+f]==r['log_'+f] for r in checkable) for f in ['minutes','pace']))
    check_defense(checkable)
    db.close()
    if check:
        if output.read_text(encoding='utf-8')!=report:
            raise ValueError('Saved playtest rounds differ from the database')
    else:
        output.write_text(report,encoding='utf-8')


if __name__ == '__main__':
    main()
