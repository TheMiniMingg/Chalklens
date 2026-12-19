"""Score H, W, Realistic and a flat guess on cards that were not chosen by their result. Read-only.

    python3 overlay/score_fair.py [--json] [--book PATH]

Two groups count:
  E1  on a lost rung whose winners list is complete, every card whose hints were
      read on the board before the pick, without the picked cards.
  E2  every picked card whose result is known: it was seen, or the complete
      winners list does not have the card, which makes it a miss.
Winners shown on any other rung never count. They are listed because they won.

Hints count only if the board itself showed them. A window that was not scrolled
shows four cards and the hints of the first two. The lower two have hints in the
records only when they turned up on the winners list, so each of them won and the
ones that lost have none. Scoring them would flatter every method. The same goes
for the ladder book: its hints are those of the board, never of a results screen.
A ladder book board counts once, however often it was played.

To fit the numbers in realistic.cjs again, train on these cards only: read on the
board before the pick, never a card from a winners list and never hints that a
reveal filled in. Judge the fit on runs that it did not see.
"""
import argparse
import json
import sqlite3
import subprocess
import sys
from collections import defaultdict
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from overlay import ladder_book, score_methods  # noqa: E402

METHODS = ('H', 'W', 'Flat', 'Realistic')
FIELDS = ('name', 'pid', 'era', 'line', 'ppg', 'pace', 'defense', 'minutes')
SHOWN = 2       # cards with their hints in a window that was not scrolled


def archive(root=ROOT):
    """E1 and E2 from the recorded playtests, and why the other cards are out."""
    with closing(sqlite3.connect((root/'build/nba.sqlite').as_uri()+'?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        rows = [dict(r) for r in db.execute('SELECT * FROM review ORDER BY run_id,round,player_id')]
    boards = defaultdict(list)
    for r in rows:
        boards[r['run_id'], r['round']].append(r)
    cards, out = [], defaultdict(int)
    for (run, number), board in boards.items():
        winners = board[0]['winner_count']
        complete = winners is not None and sum(r['winner_slot'] is not None for r in board) == winners
        for r in board:
            # A pick that a complete list of winners does not have has missed.
            if complete and r['picked'] == 1 and r['outcome'] is None and r['winner_slot'] is None:
                r['outcome'] = 'miss'
        lost = any(r['picked'] == 1 and r['outcome'] == 'miss' for r in board)
        scrolled = sum(r['slot'] is not None for r in board) == 10
        for r in board:
            picked = r['picked'] == 1
            if picked and r['outcome'] not in ('clear', 'miss'):
                out['picks whose result is not known'] += 1
            elif picked and r['hint_status'] != 'complete':
                out['picks without hints from the board'] += 1
            elif picked:
                cards.append(card(r, f'{run}/{number}', 'E2', r['outcome'] == 'clear'))
            # The practice run is recorded apart, as in score_methods.py.
            elif not (lost and complete) or r['slot'] is None or run == 'practice-001':
                continue
            elif not scrolled and r['slot'] > SHOWN:
                out['hints known only from the winners list' if r['hint_status'] == 'complete'
                    else 'lower cards that lost, hints never shown'] += 1
            elif r['hint_status'] == 'complete':
                cards.append(card(r, f'{run}/{number}', 'E1', r['winner_slot'] is not None))
    return cards, dict(out)


def card(r, board, group, hit):
    return dict(board=board, round=r['round'], group=group, hit=hit, name=r['player'], pid=r['player_id'], era=r['era'],
                line=r['line'], ppg=r['card_ppg'], pace=r['app_pace'],
                defense={'Med': 'Avg'}.get(r['app_defense'], r['app_defense']), minutes=r['app_minutes'])


def book(path):
    """E1 and E2 from the ladder book. Boards on which a result conflicts are left out."""
    path = Path(path)
    if not path.is_file():
        return [], 0
    with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        results = defaultdict(set)
        for r in db.execute('SELECT key,token,result FROM card_results'):
            results[r['key'], r['token']].add(r['result'])
        picks, lost = defaultdict(set), set()
        for r in db.execute('SELECT key,picks,outcome FROM run_rungs'):
            picks[r['key']].update(json.loads(r['picks']))
            if r['outcome'] == 'lost':
                lost.add(r['key'])
        rungs = defaultdict(list)
        for r in db.execute('SELECT c.*,r.line,r.round FROM rung_cards c JOIN rungs r USING(key) ORDER BY key,slot'):
            rungs[r['key']].append(dict(r))
    cards, conflicts = [], 0
    for key, board in rungs.items():
        found = {c['token']: results[key, c['token']] for c in board}
        if any(len(r) > 1 for r in found.values()):
            conflicts += 1
            continue
        # One open result could be a miss that nobody entered.
        complete = key in lost and len(board) == 10 and all(found[c['token']] for c in board if c['token'] not in picks[key])
        for c in board:
            result, picked = found[c['token']], c['token'] in picks[key]
            if result and (picked or complete):
                cards.append(dict(board='book/'+key, round=c['round'], group='E2' if picked else 'E1', hit=result == {'cleared'},
                                  **{k: c[k] for k in FIELDS}))
    return cards, conflicts


SCORER = '''
const root=process.argv[1],load=f=>require(root+'/overlay/'+f),C=load('model.cjs'),R=load('realistic.cjs');
const data=require(root+'/build/overlay-data.json'),{cards,extra,draws}=JSON.parse(require('fs').readFileSync(0,'utf8'));
const all=[...data.roster,...extra],ready=C.prepare({...data,roster:all}).roster;
console.log(JSON.stringify(cards.map(c=>{
  // Without the game behind the card, where its date is given.
  const roster=c.date?C.prepare({...data,roster:all.filter(p=>p.id===c.pid&&p.era===c.era)
    .map(p=>({...p,games:p.games.filter(g=>g[0]!==c.date)}))}).roster:ready;
  const r=C.analyze(roster,c,c.line);
  if(!r.exact)throw Error(c.name+' '+c.era+': '+r.error);
  const H=r.exact.rate,W=r.weighted.rate;
  return {H,W,Est:r.assessment.rate,n:r.exact.n,Realistic:draws?R.simulate(r.player,c,c.line,c.round,draws):R.rate(r.player,c,c.line,c.round)};})));
'''


def rate(cards, root=ROOT, draws=None):
    """What Lens shows for each card. A card with a date is rated without that day's game."""
    out = subprocess.run(['node', '-e', SCORER, str(root)], capture_output=True, text=True, check=True, input=json.dumps(
        dict(cards=cards, extra=score_methods.histories(cards, root), draws=draws))).stdout
    rates = json.loads(out)
    if len(rates) != len(cards):
        raise ValueError('Every card needs a score')
    return [{**c, **r} for c, r in zip(cards, rates)]


def tuning(root=ROOT):
    """The block of numbers in realistic.cjs that Lens uses."""
    code = "console.log(JSON.stringify(require(process.argv[1]+'/overlay/realistic.cjs').tuning))"
    return json.loads(subprocess.run(['node', '-e', code, str(root)], capture_output=True, text=True, check=True).stdout)


def dates(cards, root=ROOT):
    """The day of each card's game, where the results showed it."""
    with closing(sqlite3.connect((root/'build/nba.sqlite').as_uri()+'?mode=ro', uri=True)) as db:
        known = {(f'{run}/{number}', pid): date for run, number, pid, date in
                 db.execute('SELECT run_id,round,player_id,game_date FROM review WHERE game_date IS NOT NULL')}
    return [{**c, 'date': known.get((c['board'], c['pid']))} for c in cards]


def predict(cards):
    """Every method on the same cards. Flat is the rate at which these very cards cleared."""
    rated = [c for c in cards if c['H'] is not None and c['Realistic'] is not None]
    flat = sum(c['hit'] for c in rated)/len(rated) if rated else None
    return [{**c, 'W': c['W'] if c['W'] is not None else c['H'], 'Flat': flat} for c in rated]


def report(cards):
    out = {}
    for name, chosen in (('E1 + E2', cards), ('E1 · the other cards of lost rungs', [c for c in cards if c['group'] == 'E1']),
                         ('E2 · picks', [c for c in cards if c['group'] == 'E2'])):
        rated = predict(chosen)
        out[name] = [score_methods.score(rated, m) for m in METHODS]
    return out


def show(name, tables):
    print('\n'+name)
    for group, scores in tables.items():
        if not scores[0]['n']:
            print(f'{group}: none')
            continue
        print(f"{group}: {scores[0]['n']} cards, {scores[0]['cleared']:.1%} cleared\n  method      said   Brier  log loss    AUC")
        for s in scores:
            # Within a board a flat guess ranks nothing, and a pick stands alone.
            auc = '     —' if s['auc'] is None or s['method'] == 'Flat' or not group.startswith('E1 ·') else f"{s['auc']:.4f}"
            print(f"  {s['method']:9} {s['mean']:6.1%}  {s['brier']:.4f}    {s['logloss']:.4f} {auc}")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--json', action='store_true')
    parser.add_argument('--book', default=ladder_book.location())
    options = parser.parse_args()
    (recorded, out), (played, conflicts) = archive(), book(options.book)
    cards = rate(recorded+played)
    hidden = [c for c in rate(dates(recorded+played)) if c['H'] is not None]
    result = dict(cards=len(cards), leftOut=out, bookConflicts=conflicts,
                  asShown=report(cards), withoutTheGame=report(hidden))
    if options.json:
        print(json.dumps(result, indent=1))
        return
    print(f"{len(cards)} cards, {len(played)} of them from the ladder book ({conflicts} boards with conflicting results left out)")
    print('Left out: '+'; '.join(f'{n} {why}' for why, n in sorted(out.items())))
    show('As Lens shows them. The history can hold the very game behind the card.', result['asShown'])
    show('The same cards with that game taken out. Cards that lost unpicked have no known date, so theirs stays in.', result['withoutTheGame'])
    print('\nH stays the headline. No Brier score here changes that by itself.')


if __name__ == '__main__':
    main()
