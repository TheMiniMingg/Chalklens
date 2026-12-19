"""The usual chance of the best card in each round, for the cash-out tip. Read-only.

    python3 overlay/round_odds.py            print the table and what the tip needs
    python3 overlay/round_odds.py --check    fail if realistic.cjs holds another one

Every recorded board in history/offers.json that shows all ten cards with their
hints counts once and is rated again with today's model. Its best card is the one
that the tip would judge: the highest Realistic on 5 or more matched games. A round
takes the mean of its boards. R6, R7 and R8 have few and share one figure. R1 decides nothing, since a
tip for it or below it does not exist. These are the rates that Lens shows. They are
not how often such picks cleared.
"""
import json
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
from statistics import mean

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import research  # noqa: E402
from overlay import score_fair  # noqa: E402

MATCHES = 5     # as leastMatches in ladder.cjs
SHARED = (6, 7, 8)  # too few boards each, so one figure for all three
HINTS = ('era', 'pace', 'defense', 'minutes')


def best(cards):
    return max((c['Realistic'] for c in cards if c['n'] >= MATCHES and c['Realistic'] is not None), default=None)


def table(boards):
    """boards: (round, chance). Per round from R2: the usual chance and the boards behind it."""
    found = {r: [x for number, x in boards if number == r and x is not None] for r in range(2, 9)}
    late = [x for r in SHARED for x in found[r]]
    return [dict(round=r, boards=len(v), odds=round(mean(late if r in SHARED else v), 4)) for r, v in found.items()]


def plain(name):
    return research.norm(name.replace('\u2019', "'")).rstrip('.')


def complete(root=ROOT):
    """Round and cards of every recorded board with ten cards and all their hints,
    and how many were left out because a name, such as a bare surname, fits no
    single player of that era."""
    ids = defaultdict(set)
    for p in [*json.loads((root/'build/history-index.json').read_text())['players'],
              *json.loads((root/'build/overlay-data.json').read_text())['roster']]:
        ids[plain(p['name']), p['era']].add(p['id'])
    boards, unnamed = {}, 0
    for b in json.loads((root/'history/offers.json').read_text())['boards']:
        if len(b['offers']) != 10 or not all(o.get(k) for o in b['offers'] for k in HINTS):
            continue
        players = [{o['pid']} if o.get('pid') else ids[plain(o['name']), o['era']] for o in b['offers']]
        if any(len(p) != 1 for p in players):
            unnamed += 1
            continue
        cards = [dict(round=b['round'], name=o['name'], pid=pid, era=o['era'], line=b['line'], ppg=o.get('ppg'), pace=o['pace'],
                      defense={'Med': 'Avg'}.get(o['defense'], o['defense']), minutes=o['minutes'])
                 for o, (pid,) in zip(b['offers'], players)]
        # Two sources may hold the same board.
        key = b['round'], b['line'], tuple(sorted((c['pid'], *(c[k] for k in HINTS)) for c in cards))
        boards.setdefault(key, (b['round'], cards))
    return list(boards.values()), unnamed


def recorded(root=ROOT):
    boards, _ = complete(root)
    rated = score_fair.rate([c for _, cards in boards for c in cards], root)
    return table([(number, best(rated[10*i:10*i+10])) for i, (number, _) in enumerate(boards)])


def needs(root=ROOT):
    """What each mode wants before it stays in, from realistic.cjs."""
    code = ("const L=require(process.argv[1]+'/overlay/realistic.cjs');console.log(JSON.stringify("
            "Object.fromEntries(['safe','ev'].map(m=>[m,[2,3,4,5,6,7,8].map(r=>L.needs(m,r))]))))")
    return json.loads(subprocess.run(['node', '-e', code, str(root)], capture_output=True, text=True, check=True).stdout)


if __name__ == '__main__':
    rows, wants = recorded(), needs()
    for r, safe, ev in zip(rows, wants['safe'], wants['ev']):
        print(f"R{r['round']}  {r['odds']:.4f}  {r['boards']:2} boards{' · shared by R6-R8' if r['round'] in SHARED else ''}"
              f"  Play safe wants {safe:.1%}, Max EV {ev:.1%}")
    print(sum(r['boards'] for r in rows), 'boards')
    if '--check' in sys.argv and score_fair.tuning()['usualBest'][2:] != [r['odds'] for r in rows]:
        sys.exit('realistic.cjs holds another table: '+','.join(str(r['odds']) for r in rows))
