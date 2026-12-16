"""Check Lens hint agreement and reproduce season defense from the full local archive."""
import argparse
import json
import sqlite3
from collections import defaultdict
from contextlib import closing
from statistics import stdev

from overlay.history import season
from research import BANDS, OUT, ROOT, bands


def reconstruct():
    # The tracked roster is incomplete for team scoring. Use all players on
    # both sides, including games with no tracked player. No reveal is an input.
    ratings = {}
    for year in range(2001, 2026):
        totals = defaultdict(lambda: [0, 0])
        seen = set()
        for gid, _, home, away, length, pace, _, _, h, a in season(ROOT, year):
            if gid[2] != '2':
                continue
            if gid in seen or not (h and a and length >= 48 and pace > 0):
                raise ValueError(f'Invalid game {gid}')
            seen.add(gid)
            for team, opponents in [(home, a), (away, h)]:
                row = totals[team]
                row[0] += sum(p[1] for p in opponents)
                row[1] += pace * length / 48
        if len(totals) != (29 if year <= 2004 else 30):
            raise ValueError(f'Incomplete league in {year}')
        ratings[str(year)] = {t: round(100 * pts / poss, 8) for t, (pts, poss) in totals.items()}
    return ratings


def audit(db):
    db.row_factory = sqlite3.Row
    rows = list(db.execute("""SELECT r.*, g.season_end,g.game_length,g.pace_est AS raw,g.source_drtg
        FROM review r JOIN games g USING(player_id,game_id)
        WHERE r.hint_status='complete' AND g.phase='RS'"""))
    def pace(r, v):
        return bands(r['era'], v, 0, 0)[0] == r['app_pace']
    def defense(r, v):
        return bands(r['era'], 0, v, 0)[1] == r['app_defense'].replace('Med','Avg')
    def compare(label, sample):
        print(label, len(sample), 'defense (source, reconstructed)',
              sum(defense(r,r['source_drtg']) for r in sample),
              sum(defense(r,r['opponent_drtg']) for r in sample))
    print('Pace (per 48, tenth, whole, without OT correction)',
          *[sum(pace(r, f(r)) for r in rows) for f in (lambda r:r['raw'], lambda r:round(r['raw'],1),
            lambda r:round(r['raw']), lambda r:r['raw']*r['game_length']/48)])
    print('Minutes, pace, defense, joint',
          *(sum(r['app_'+k].replace('Med','Avg') == r['log_'+k] if k == 'defense'
                 else r['app_'+k] == r['log_'+k] for r in rows) for k in ('minutes','pace','defense')),
          sum(r['result']=='consistent' for r in rows))
    compare('All', rows)
    for era in BANDS:
        compare(era, [r for r in rows if r['era']==era])
    # Descriptive sensitivity checks, not a prospective validation set.
    seen = {(r['opponent'],r['season_end']) for r in rows if (r['board'] or 0)<57}
    late = [r for r in rows if (r['board'] or 0)>=57]
    compare('Boards 57+', late)
    compare('Previously unseen opponent-seasons', [r for r in late if (r['opponent'],r['season_end']) not in seen])
    for col in ('source_drtg', 'opponent_drtg'):
        scores = [r[0] for r in db.execute(f"""SELECT points FROM games
            WHERE player_id=203081 AND season_end BETWEEN 2016 AND 2020 AND phase='RS'
            AND pace_est>=97.2 AND pace_est<102.8 AND seconds>=2100 AND {col}>=108.1""")]
        print('Lillard', col, sum(p>17.5 for p in scores), '/', len(scores), 'sample SD',round(stdev(scores),4))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--rebuild', action='store_true', help='Write season ratings only, then rerun research.py.')
    args = parser.parse_args()
    source = ROOT/'inputs/season_defense.json'
    table = reconstruct()
    if args.rebuild:
        source.write_text(json.dumps(table, indent=2, sort_keys=True)+'\n')
    else:
        if table != json.loads(source.read_text()):
            raise ValueError('Reconstructed ratings differ from the shipped table')
        with closing(sqlite3.connect((OUT/'nba.sqlite').as_uri()+'?mode=ro',uri=True)) as db:
            audit(db)
