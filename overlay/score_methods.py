"""Compare H, Est and W against revealed boards. Read-only.

    python3 overlay/score_methods.py [--json] [--book PATH]

The comparison that counts uses boards whose ten cards were all captured and
whose ten results are all known. A board known mostly from its winners' panel
looks far easier than it was, so those only appear as a labelled reference.
Every rate here can include the revealed game itself, for all three methods.
"""
import argparse
import json
import math
import sqlite3
import subprocess
import sys
from collections import defaultdict
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from overlay import history, ladder_book  # noqa: E402

METHODS = ('H', 'Est', 'W')
ENOUGH = 60     # full boards before the headline method may change
CLAMP = .01     # log loss treats rates as at least 1% and at most 99%


def archive(root=ROOT):
    """Cards with hints and a result, from the recorded playtests."""
    with closing(sqlite3.connect((root/'build/nba.sqlite').as_uri()+'?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        rows = [dict(r) for r in db.execute('SELECT * FROM review ORDER BY run_id,round,player_id')]
    boards = defaultdict(list)
    for r in rows:
        boards[r['run_id'], r['round']].append(r)
    cards = []
    for (run, number), board in boards.items():
        winners = board[0]['winner_count']
        panel = winners is not None and sum(r['winner_slot'] is not None for r in board) == winners
        # Ten positions read before the reveal, and every winner identified.
        # A card missing from a complete winners' panel did not clear.
        full = panel and len(board) == 10 and all(r['slot'] is not None for r in board)
        for r in board:
            if r['hint_status'] != 'complete' or not (panel or r['points'] is not None):
                continue
            cards.append(dict(board=f'{run}/{number}', full=full, panel=panel and run != 'practice-001',
                              picked=r['picked'] == 1, scored=r['points'] is not None,
                              hit=r['points'] is not None and r['points'] > r['line'],
                              name=r['player'], pid=r['player_id'], era=r['era'], line=r['line'], ppg=r['card_ppg'],
                              pace=r['app_pace'], defense={'Med': 'Avg'}.get(r['app_defense'], r['app_defense']),
                              minutes=r['app_minutes']))
    return cards


def book(path):
    """Ladder-book boards with all ten results. A repeated board counts once."""
    path = Path(path)
    if not path.is_file():
        return [], 0
    with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        results = defaultdict(set)
        for r in db.execute('SELECT key,token,result FROM card_results'):
            results[r['key'], r['token']].add(r['result'])
        rungs = defaultdict(list)
        for r in db.execute('SELECT c.*,r.line FROM rung_cards c JOIN rungs r USING(key) ORDER BY key,slot'):
            rungs[r['key']].append(dict(r))
    cards, conflicts = [], 0
    for key, board in rungs.items():
        found = [results[key, c['token']] for c in board]
        if any(len(r) > 1 for r in found):
            conflicts += 1
        elif len(board) == 10 and all(found):
            cards += [dict(board='book/'+key, full=True, panel=True, picked=False, scored=True, hit=r == {'cleared'},
                           **{k: c[k] for k in ('name', 'pid', 'era', 'line', 'ppg', 'pace', 'defense', 'minutes')})
                      for c, r in zip(board, found)]
    return cards, conflicts


SCORER = '''
const root=process.argv[1],C=require(root+'/overlay/model.cjs'),data=require(root+'/build/overlay-data.json');
const {cards,extra}=JSON.parse(require('fs').readFileSync(0,'utf8'));
const roster=C.prepare({...data,roster:[...data.roster,...extra]}).roster;
console.log(JSON.stringify(cards.map(c=>{const r=C.analyze(roster,c,c.line);
  if(!r.exact)throw Error(c.name+' '+c.era+': '+r.error);
  return {H:r.exact.rate,Est:r.assessment.rate,W:r.weighted.rate,n:r.exact.n,games:r.weighted.n};})));
'''


def histories(cards, root=ROOT):
    """The player eras on these cards that Lens loads on demand."""
    tracked = {(p['id'], p['era']) for p in json.loads((root/'build/overlay-data.json').read_text())['roster']}
    keys = sorted({(c['pid'], c['era']) for c in cards}-tracked)
    index = json.loads((root/'build/history-index.json').read_text())
    return [p for i in range(0, len(keys), 10) for p in history.lookup(root, index, [list(k) for k in keys[i:i+10]])]


def rate(cards, root=ROOT):
    """Add each method's rate, straight from the model Lens uses."""
    extra = histories(cards, root)
    out = subprocess.run(['node', '-e', SCORER, str(root)], input=json.dumps(dict(cards=cards, extra=extra)),
                         capture_output=True, text=True, check=True).stdout
    rates = json.loads(out)
    if len(rates) != len(cards):
        raise ValueError('Every card needs a score')
    return [{**c, **r} for c, r in zip(cards, rates)]


def score(cards, method):
    rows = [(c[method], c['hit'], c['board']) for c in cards if c[method] is not None]
    n = len(rows)
    if not n:
        return dict(method=method, n=0)
    log = [math.log(p if hit else 1-p) for p, hit, _ in
           ((min(1-CLAMP, max(CLAMP, p)), hit, board) for p, hit, board in rows)]
    boards = defaultdict(lambda: ([], []))
    for p, hit, board in rows:
        boards[board][hit].append(p)
    wins = [(a > b)+(a == b)/2 for misses, hits in boards.values() for a in hits for b in misses]
    return dict(method=method, n=n, mean=sum(p for p, *_ in rows)/n, cleared=sum(hit for _, hit, _ in rows)/n,
                brier=sum((p-hit)**2 for p, hit, _ in rows)/n, logloss=-sum(log)/n,
                auc=sum(wins)/len(wins) if wins else None, pairs=len(wins))


def compare(cards):
    """All methods on the same cards, the ones that all three can rate."""
    common = [c for c in cards if all(c[m] is not None for m in METHODS)]
    return dict(cards=len(cards), boards=len({c['board'] for c in cards}), common=len(common),
                rated={m: sum(c[m] is not None for c in cards) for m in METHODS},
                scores=[score(common, m) for m in METHODS])


def verdict(full):
    h, _, w = full['scores']
    if full['boards'] < ENOUGH:
        return f"Keep H. {full['boards']} full boards so far, and a change needs at least {ENOUGH}."
    if w['brier'] < h['brier'] and w['logloss'] < h['logloss']:
        return f"W beats H on both measures over {full['boards']} full boards. Consider making it the headline."
    return f"Keep H. W does not beat it on both measures over {full['boards']} full boards."


def report(cards):
    full = [c for c in cards if c['full']]
    return {'Full boards, all ten cards and results known': compare(full),
            'Full boards without the picks': compare([c for c in full if not c['picked']]),
            'Picks with a score': compare([c for c in cards if c['picked'] and c['scored']]),
            "Reference only, inflated: every board with a winners' panel": compare([c for c in cards if c['panel']])}


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--json', action='store_true')
    parser.add_argument('--book', default=ladder_book.location())
    options = parser.parse_args()
    recorded, (played, conflicts) = archive(), book(options.book)
    tables = report(rate(recorded+played))
    choice = verdict(next(iter(tables.values())))
    if options.json:
        print(json.dumps(dict(tables=tables, bookBoards=len(played)//10, bookConflicts=conflicts, verdict=choice), indent=1))
        return
    for name, t in tables.items():
        print(f"\n{name}\n{t['boards']} boards, {t['cards']} cards, {t['common']} rated by all three "
              f"({', '.join(f'{m} {n}' for m, n in t['rated'].items())})")
        print('method     n   mean  cleared   Brier  log loss     AUC  pairs')
        for s in t['scores']:
            if s['n']:
                auc = '      —' if s['auc'] is None else f"{s['auc']:7.4f}"
                print(f"{s['method']:6} {s['n']:5} {s['mean']:6.1%}  {s['cleared']:7.1%} {s['brier']:7.4f}   {s['logloss']:7.4f} {auc}  {s['pairs']:5}")
    print(f'\nLadder book: {len(played)//10} full boards, {conflicts} with conflicting results left out.')
    print(choice)


if __name__ == '__main__':
    main()
