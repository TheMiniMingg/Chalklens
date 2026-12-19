"""Chalk Lens ladder book.

Records every complete Rewind board Lens reads (round, line to beat and all ten
cards with era, three hints, PPG and board position), the picks made, whether
the rung was passed, and which cards cleared or missed. When the same board
appears again, the book returns what is already known about it.

Lens calls this file with one JSON command on stdin and reads one JSON reply.
From a terminal:

    python3 overlay/ladder_book.py stats
    python3 overlay/ladder_book.py solved
    python3 overlay/ladder_book.py export > ladder.csv

The book lives outside every build folder so all Lens versions share it:
~/Library/Application Support/Chalk Lens/ladder-book.sqlite
(set CHALK_LADDER_BOOK to use another file).
"""
import csv
import json
import os
from pathlib import Path
import sqlite3
import sys
import time

BANDS = {'pace': ('Slow', 'Med', 'Fast'), 'defense': ('Elite', 'Avg', 'Weak'), 'minutes': ('Low', 'Med', 'High')}
RESULTS = ('cleared', 'missed')
OUTCOMES = ('unknown', 'passed', 'lost')

# Columns added to an existing book. All are NULL in older rows.
# ordered: the order of a board's cards is proven only when reading started at
#   the top. 1 proven, 0 contradicted, NULL unknown.
# need: how many picks the rung asked for.
# doubt: 1 when Lens then read the recorded board differently.
ADDED = (('rungs', 'ordered'), ('run_reads', 'ordered'), ('run_rungs', 'need'), ('run_rungs', 'doubt'))

SCHEMA = """
CREATE TABLE IF NOT EXISTS rungs(
  key TEXT PRIMARY KEY,          -- round | line | sorted card tokens
  round INTEGER NOT NULL,
  line REAL NOT NULL,
  layout TEXT NOT NULL,          -- tokens in board order, see ADDED
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0 -- number of runs that showed this board
);
CREATE TABLE IF NOT EXISTS rung_cards(
  key TEXT NOT NULL REFERENCES rungs(key),
  token TEXT NOT NULL,           -- pid@era:pace/defense/minutes
  slot INTEGER NOT NULL,         -- 1-10, board position when first read
  pid INTEGER NOT NULL, era INTEGER NOT NULL, name TEXT NOT NULL, ppg REAL,
  pace TEXT NOT NULL, defense TEXT NOT NULL, minutes TEXT NOT NULL,
  PRIMARY KEY(key, token)
);
CREATE TABLE IF NOT EXISTS runs(
  id TEXT PRIMARY KEY,
  seed TEXT,                     -- key of the round 1 board, when seen
  started INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  last_round INTEGER NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'unknown' -- unknown | lost
);
CREATE TABLE IF NOT EXISTS run_rungs(
  run TEXT NOT NULL REFERENCES runs(id),
  round INTEGER NOT NULL,
  key TEXT NOT NULL REFERENCES rungs(key),
  picks TEXT NOT NULL DEFAULT '[]', -- JSON list of card tokens
  outcome TEXT NOT NULL DEFAULT 'unknown', -- unknown | passed | lost
  time INTEGER NOT NULL,
  PRIMARY KEY(run, round)
);
CREATE TABLE IF NOT EXISTS card_results(
  run TEXT NOT NULL, key TEXT NOT NULL, token TEXT NOT NULL,
  result TEXT NOT NULL CHECK(result IN ('cleared','missed')),
  points INTEGER,
  source TEXT NOT NULL,          -- pick (inferred from the rung outcome) or entry
  PRIMARY KEY(run, key, token)
);
CREATE TABLE IF NOT EXISTS run_reads(
  run TEXT NOT NULL, round INTEGER NOT NULL, key TEXT NOT NULL,
  layout TEXT NOT NULL,          -- tokens in the order this run read them
  ppg TEXT NOT NULL,             -- JSON {token: PPG or null} as this run read them
  PRIMARY KEY(run, round)
);
CREATE INDEX IF NOT EXISTS runs_seed ON runs(seed);
CREATE INDEX IF NOT EXISTS results_key ON card_results(key);
"""


class BookError(ValueError):
    pass


def location():
    custom = os.environ.get('CHALK_LADDER_BOOK')
    if custom:
        return Path(custom).expanduser()
    return Path.home() / 'Library/Application Support/Chalk Lens/ladder-book.sqlite'


def connect(path=None):
    path = Path(path) if path else location()
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=10, isolation_level=None)  # handle() opens each transaction
    db.row_factory = sqlite3.Row
    for left in range(100, -1, -1):  # SQLite does not wait here for another Lens creating the book
        try:
            db.execute('PRAGMA journal_mode=WAL')
            break
        except sqlite3.OperationalError as e:
            if not left or 'locked' not in str(e):
                raise
            time.sleep(.1)
    db.execute('PRAGMA foreign_keys=ON')
    db.executescript(SCHEMA)
    for table, column in ADDED:
        if column not in {c['name'] for c in db.execute('PRAGMA table_info(%s)' % table)}:
            try:
                db.execute('ALTER TABLE %s ADD COLUMN %s INTEGER' % (table, column))
            except sqlite3.OperationalError as e:  # another Lens added it just now
                if 'duplicate column' not in str(e):
                    raise
    return db


def line_text(line):
    return f'{line:g}'


def card(raw, slot):
    try:
        pid, era = int(raw['pid']), int(raw['era'])
        hints = {k: raw.get(k) for k in BANDS}
    except (KeyError, TypeError, ValueError):
        raise BookError('Card %d is incomplete.' % slot)
    if hints['defense'] == 'Med':
        hints['defense'] = 'Avg'
    if pid <= 0 or not 1946 <= era <= 2100 or any(hints[k] not in BANDS[k] for k in BANDS):
        raise BookError('Card %d needs a player, era and all three hints.' % slot)
    ppg = raw.get('ppg')
    if ppg is not None:
        ppg = float(ppg)
        if not 0 <= ppg < 100:
            ppg = None
    known = [round(float(v), 1) for v in raw.get('known_ppg') or [] if isinstance(v, (int, float))]
    token = '%d@%d:%s/%s/%s' % (pid, era, hints['pace'], hints['defense'], hints['minutes'])
    return dict(token=token, slot=slot, pid=pid, era=era, name=str(raw.get('name') or pid)[:80], ppg=ppg, known=known, **hints)


def order_flag(raw):
    value = raw.get('ordered')
    return int(value) if isinstance(value, bool) else None


def pick_rule(rnd):
    return 2 if rnd == 1 else 1


def needed(raw, rnd):
    """Picks this rung asks for: the count Lens read, never below the Rewind rule."""
    value = raw.get('need')
    read = value if isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= 3 else 0
    return max(read, pick_rule(rnd))


def doubted(raw):
    """Rounds whose recorded board Lens then read differently. Reaching the next
    round never marks one of them passed."""
    return {n for n in raw.get('doubt') or [] if isinstance(n, int) and not isinstance(n, bool)}


def board(raw):
    """Validate a board and return (key, round, line, cards in board order)."""
    try:
        rnd, line = int(raw['round']), float(raw['line'])
        cards = [card(c, i + 1) for i, c in enumerate(raw['cards'])]
    except (KeyError, TypeError, ValueError):
        raise BookError('Board needs a round, line and cards.')
    if not 1 <= rnd <= 8:
        raise BookError('Round must be 1-8.')
    if not (0 <= line <= 100 and (line * 2).is_integer()):
        raise BookError('Line must be a whole or half point.')
    if len(cards) != 10 or len({c['pid'] for c in cards}) != 10:
        raise BookError('A board needs ten different players.')
    key = 'R%d|%s|%s' % (rnd, line_text(line), ','.join(sorted(c['token'] for c in cards)))
    return key, rnd, line, cards


def is_known(ppg, c):
    """Whether a PPG is the one Lens data gives that player and era. The game
    rounds some averages the other way, so a gap of 0.1 is the same PPG."""
    return any(abs(round(ppg, 1) - k) < 0.15 for k in c['known'])


def store_rung(db, key, rnd, line, cards, now, ordered=None):
    old = db.execute('SELECT ordered FROM rungs WHERE key=?', (key,)).fetchone()
    if old:
        # A PPG that was blank so far, once Lens data confirms the new reading.
        # One already stored never changes.
        db.executemany('UPDATE rung_cards SET ppg=? WHERE key=? AND token=? AND ppg IS NULL',
                       [(c['ppg'], key, c['token']) for c in cards
                        if c['ppg'] is not None and is_known(c['ppg'], c)])
        db.execute('UPDATE rungs SET last_seen=? WHERE key=?', (now, key))
        if ordered and not old['ordered']:  # the first proven order replaces a guess
            db.execute('UPDATE rungs SET layout=?, ordered=1 WHERE key=?', (layout_of(cards), key))
            db.executemany('UPDATE rung_cards SET slot=? WHERE key=? AND token=?', [(c['slot'], key, c['token']) for c in cards])
        return
    db.execute('INSERT INTO rungs(key,round,line,layout,first_seen,last_seen,seen,ordered) VALUES(?,?,?,?,?,?,0,?)',
               (key, rnd, line, layout_of(cards), now, now, ordered))
    db.executemany('INSERT INTO rung_cards VALUES(?,?,?,?,?,?,?,?,?,?)',
                   [(key, c['token'], c['slot'], c['pid'], c['era'], c['name'], c['ppg'],
                     c['pace'], c['defense'], c['minutes']) for c in cards])


def run_id(raw):
    value = str((raw or {}).get('id') or '')
    if not 1 <= len(value) <= 64:
        raise BookError('Missing run id.')
    return value


def layout_of(cards):
    return ','.join(c['token'] for c in cards)


def store_read(db, run, rnd, key, cards, ordered=None):
    """Keep what this run actually read. The key leaves out card order and
    PPG, so this is the only proof that two runs showed the same board."""
    keep_read(db, run, rnd, key, layout_of(cards), {c['token']: c['ppg'] for c in cards}, ordered)


def keep_read(db, run, rnd, key, layout, ppg, ordered):
    old = db.execute('SELECT layout, ppg, ordered FROM run_reads WHERE run=? AND round=? AND key=?', (run, rnd, key)).fetchone()
    if old:  # a later frame of the same rung can miss a PPG already read
        seen = json.loads(old['ppg'])
        ppg = {t: seen.get(t) if v is None else v for t, v in ppg.items()}
        if ordered is None and old['ordered']:  # or start below the top of the board
            layout, ordered = old['layout'], 1
    db.execute('INSERT OR REPLACE INTO run_reads(run,round,key,layout,ppg,ordered) VALUES(?,?,?,?,?,?)',
               (run, rnd, key, layout, json.dumps(ppg), ordered))


def same_ppg(stored, c):
    """True or False, or None when it cannot be told.

    Both readings are the same number, or one is blank and the other is the PPG
    Lens data gives that player and era. A PPG belongs to the player and era, not
    to the game. Two blank readings prove nothing."""
    if stored is None or c['ppg'] is None:
        read = c['ppg'] if stored is None else stored
        return True if read is not None and is_known(read, c) else None
    return round(stored, 1) == round(c['ppg'], 1)


def ppg_state(stored, cards):
    found = [same_ppg(stored.get(c['token']), c) for c in cards]
    return 'differs' if False in found else 'unread' if None in found else 'same'


def order_state(stored, layout, ordered):
    """Two readings can only agree on the order when both of them proved it."""
    if not (ordered and stored['ordered']):
        return 'unknown'
    return 'same' if stored['layout'] == layout else 'differs'


def exactness(db, reply, key, cards, run=None, ordered=None):
    """Decide whether the recorded answers may be trusted for this reading.

    exact: another run's own reading has the same card order and the same ten
    PPGs. The stored board never proves that, because this run may have filled in
    one of its PPGs or its order. It can only object: without a verified result,
    a PPG that differs from the stored one is a near match, even if a run that
    missed that PPG would allow it.
    cards[].verified: the result itself came from another run whose own reading
    is identical to this one. Anything else is only a near match.
    cards[].earlier: any other run has a result for this card. What this run
    typed in is not an answer to its own board."""
    if not reply['known']:
        return dict(reply, exact=False, positions='unknown', same_positions=False, ppg='unread', same_ppg=False)
    layout = layout_of(cards)
    reads = [(r['run'], order_state(r, layout, ordered), ppg_state(json.loads(r['ppg']), cards))
             for r in db.execute('SELECT run, layout, ppg, ordered FROM run_reads WHERE key=?', (key,))]
    same = {r for r, *states in reads if r != run and states == ['same', 'same']}
    others = [r for r in db.execute('SELECT run, token, result FROM card_results WHERE key=?', (key,)) if r['run'] != run]
    earlier = {r['token'] for r in others}
    proof = {(r['token'], r['result']) for r in others if r['run'] in same}
    for c in reply['cards']:
        c['earlier'] = c['token'] in earlier
        c['verified'] = (c['token'], c['status']) in proof
    # What to check is told from the closest reading. With no other run on this
    # board there is nothing to match, and this run's own reading stands in.
    grade = ('differs', 'unread', 'unknown', 'same').index
    reply['positions'], reply['ppg'] = max(
        (states for r, *states in reads if r != run or not reply['earlier']),
        key=lambda s: (s.count('same'), sum(map(grade, s))), default=['unknown', 'unread'])
    stored = {c['token']: c['ppg'] for c in db.execute('SELECT token, ppg FROM rung_cards WHERE key=?', (key,))}
    if not any(c['verified'] for c in reply['cards']) and ppg_state(stored, cards) == 'differs':
        reply['ppg'] = 'differs'
    reply['same_positions'], reply['same_ppg'] = reply['positions'] == 'same', reply['ppg'] == 'same'
    reply['exact'] = bool(same) and reply['same_positions'] and reply['same_ppg']
    return reply


def unlogged(db, run, rnd):
    """Earlier rounds with fewer picks than they asked for, and this one when
    only some of its picks are logged. A correction can drop a misread pick."""
    found = []
    for r in db.execute('SELECT round, picks, need FROM run_rungs WHERE run=? AND round<=? ORDER BY round', (run, rnd)):
        picks = len(json.loads(r['picks']))
        if picks < max(r['need'] or 0, pick_rule(r['round'])) and (picks or r['round'] < rnd):
            found.append(r['round'])
    return found


def apply_picks(db, run, key, picks, outcome, need):
    """A passed rung means every pick cleared. A lost pick missed only when it
    was the one pick the rung asked for. More picks than that prove nothing.
    Explicit entries are never overwritten by these inferences."""
    db.execute("DELETE FROM card_results WHERE run=? AND key=? AND source='pick'", (run, key))
    if outcome == 'passed' and len(picks) <= need:
        inferred = [(t, 'cleared') for t in picks]
    elif outcome == 'lost' and need == 1 and len(picks) == 1:
        inferred = [(picks[0], 'missed')]
    else:
        inferred = []
    db.executemany("INSERT OR IGNORE INTO card_results(run,key,token,result,points,source) VALUES(?,?,?,?,NULL,'pick')",
                   [(run, key, t, r) for t, r in inferred])


def marked(db, run, key):
    """The results this run typed in for a board, {token: result}."""
    return {r['token']: r['result'] for r in db.execute(
        "SELECT token, result FROM card_results WHERE run=? AND key=? AND source='entry'", (run, key))}


def drop_orphan(db, key):
    """Remove a misread board that no run refers to any more."""
    for table, column in (('run_rungs', 'key'), ('run_reads', 'key'), ('card_results', 'key'), ('runs', 'seed')):
        if db.execute('SELECT 1 FROM %s WHERE %s=? LIMIT 1' % (table, column), (key,)).fetchone():
            return
    db.execute('DELETE FROM rung_cards WHERE key=?', (key,))
    db.execute('DELETE FROM rungs WHERE key=?', (key,))


def replace_rung(db, run, rnd, old, key, cards, need, now):
    """Put the right reading of a rung in place of a misread one. The picks and
    typed marks move by player. Nothing inferred on the misread board is kept."""
    on_board = {c['pid']: c['token'] for c in cards}
    move = lambda token: on_board.get(int(token.split('@')[0]))
    before = json.loads(old['picks'])
    picks = [move(t) for t in before if move(t)]
    outcome = old['outcome'] if len(picks) == len(before) else 'unknown'  # a lost pick leaves the rung unproven
    need = max(need, old['need'] or 0)
    entries = [(run, key, move(r['token']), r['result'], r['points']) for r in db.execute(
        "SELECT token, result, points FROM card_results WHERE run=? AND key=? AND source='entry'", (run, old['key'])) if move(r['token'])]
    db.execute('DELETE FROM card_results WHERE run=? AND key=?', (run, old['key']))
    db.execute('UPDATE rungs SET seen=MAX(seen-1,0) WHERE key=?', (old['key'],))
    db.execute('UPDATE run_rungs SET key=?, picks=?, outcome=?, time=?, need=? WHERE run=? AND round=?',
               (key, json.dumps(picks), outcome, now, need, run, rnd))
    db.execute('UPDATE rungs SET seen=seen+1 WHERE key=?', (key,))
    db.execute('UPDATE runs SET seed=? WHERE id=? AND seed=?', (key, run, old['key']))
    db.executemany("INSERT OR REPLACE INTO card_results(run,key,token,result,points,source) VALUES(?,?,?,?,?,'entry')", entries)
    apply_picks(db, run, key, picks, outcome, need)


def pass_rung(db, run, rnd, doubt):
    """Reaching the next rung proves this one was passed, unless its board was
    misread."""
    rung = db.execute('SELECT * FROM run_rungs WHERE run=? AND round=?', (run, rnd)).fetchone()
    if not rung or rung['outcome'] != 'unknown' or rnd in doubt:
        return
    picks, typed = json.loads(rung['picks']), marked(db, run, rung['key'])
    if any(typed.get(t) == 'missed' for t in picks):  # the marks and the rounds disagree
        return
    db.execute("UPDATE run_rungs SET outcome='passed' WHERE run=? AND round=?", (run, rnd))
    apply_picks(db, run, rung['key'], picks, 'passed', rung['need'] or pick_rule(rnd))


def link(db, raw, now):
    """The player says that a run is the rest of an earlier one, which the live
    connection lost sight of. Its rungs move to the earlier run. A rung that both
    have must be the same board, and keeps what either of them logged."""
    later, run = run_id(raw.get('run')), run_id(dict(id=raw.get('into')))
    key, rnd, line, cards = board(raw['board'])
    rows = {r['id']: r for r in db.execute('SELECT * FROM runs WHERE id IN (?,?)', (later, run))}
    if len(rows) != 2:
        raise BookError('The previous run is not in the book.')
    rungs = lambda which: {r['round']: r for r in db.execute('SELECT * FROM run_rungs WHERE run=? ORDER BY round', (which,))}
    old, new = rungs(run), rungs(later)
    if not old or not new or new.get(rnd, {'key': None})['key'] != key:
        raise BookError('These boards cannot be joined.')
    if rows[run]['outcome'] == 'lost' or any(r['outcome'] == 'lost' for r in old.values()):
        raise BookError('The previous run was lost, so it cannot continue.')
    first, last = min(new), max(old)
    if first - last not in (0, 1) or first == last and new[first]['key'] != old[last]['key']:
        raise BookError('These boards do not follow the previous run.')
    if first == last:  # the same board twice: one game, or the same seed again
        mine, theirs = (set(json.loads(r['picks'])) for r in (new[first], old[last]))
        if old[last]['outcome'] == 'passed':
            raise BookError('R%d of the previous run was passed, so this is a new game.' % last)
        if mine and theirs and mine != theirs:
            raise BookError('The previous run has other picks for R%d, so this is a new game.' % last)
    for n, r in new.items():
        read = db.execute('SELECT * FROM run_reads WHERE run=? AND round=? AND key=?', (later, n, r['key'])).fetchone()
        if read:
            keep_read(db, run, n, r['key'], read['layout'], json.loads(read['ppg']), read['ordered'])
        if n in old:
            mine, theirs = json.loads(r['picks']), json.loads(old[n]['picks'])
            outcome = r['outcome'] if r['outcome'] != 'unknown' else old[n]['outcome']
            need = max(r['need'] or 0, old[n]['need'] or 0) or pick_rule(n)
            db.execute('UPDATE run_rungs SET picks=?, outcome=?, need=?, doubt=? WHERE run=? AND round=?',
                       (json.dumps(mine or theirs), outcome, need, r['doubt'] or old[n]['doubt'], run, n))
            db.execute('UPDATE rungs SET seen=MAX(seen-1,0) WHERE key=?', (r['key'],))  # one run showed it, not two
            db.execute('DELETE FROM run_rungs WHERE run=? AND round=?', (later, n))
            db.execute("""INSERT OR REPLACE INTO card_results(run,key,token,result,points,source)
                          SELECT ?,key,token,result,points,source FROM card_results
                          WHERE run=? AND key=? AND source='entry'""", (run, later, r['key']))
            db.execute('DELETE FROM card_results WHERE run=? AND key=?', (later, r['key']))
            apply_picks(db, run, r['key'], mine or theirs, outcome, need)
    db.execute('UPDATE run_rungs SET run=? WHERE run=?', (run, later))
    db.execute('UPDATE card_results SET run=? WHERE run=?', (run, later))
    db.execute('DELETE FROM run_reads WHERE run=?', (later,))
    db.execute('UPDATE runs SET updated=?, last_round=MAX(last_round,?), outcome=? WHERE id=?',
               (now, rows[later]['last_round'], rows[later]['outcome'], run))
    db.execute('DELETE FROM runs WHERE id=?', (later,))
    for n in sorted(new):
        pass_rung(db, run, n - 1, doubted(raw))
    reply = exactness(db, lookup(db, key, run), key, cards, run, order_flag(raw['board']))
    reply['unlogged'] = unlogged(db, run, rnd)
    return reply


def sight(db, raw, now):
    key, rnd, line, cards = board(raw['board'])
    run, ordered, need = run_id(raw.get('run')), order_flag(raw['board']), needed(raw, rnd)
    store_rung(db, key, rnd, line, cards, now, ordered)
    row = db.execute('SELECT * FROM runs WHERE id=?', (run,)).fetchone()
    if not row:
        db.execute('INSERT INTO runs(id,seed,started,updated,last_round) VALUES(?,?,?,?,?)',
                   (run, key if rnd == 1 else None, now, now, rnd))
    else:
        db.execute('UPDATE runs SET updated=?, last_round=MAX(last_round,?), seed=COALESCE(seed,?) WHERE id=?',
                   (now, rnd, key if rnd == 1 else None, run))
    prior = db.execute('SELECT key, picks, outcome, need FROM run_rungs WHERE run=? AND round=?', (run, rnd)).fetchone()
    if prior is None:
        db.execute('INSERT INTO run_rungs(run,round,key,time,need) VALUES(?,?,?,?,?)', (run, rnd, key, now, need))
        db.execute('UPDATE rungs SET seen=seen+1 WHERE key=?', (key,))
    elif prior['key'] != key:
        replace_rung(db, run, rnd, prior, key, cards, need, now)
    else:  # the pick instruction can become readable on a later frame
        db.execute('UPDATE run_rungs SET need=MAX(COALESCE(need,0),?) WHERE run=? AND round=?', (need, run, rnd))
    store_read(db, run, rnd, key, cards, ordered)
    if prior and prior['key'] != key:
        db.execute('DELETE FROM run_reads WHERE run=? AND key=?', (run, prior['key']))
        drop_orphan(db, prior['key'])
    pass_rung(db, run, rnd - 1, doubted(raw))
    reply = exactness(db, lookup(db, key, run), key, cards, run, ordered)
    reply['unlogged'] = unlogged(db, run, rnd)
    return reply


def record(db, raw, now):
    key, rnd, line, cards = board(raw['board'])
    run, need = run_id(raw.get('run')), needed(raw, rnd)
    sight(db, raw, now)
    tokens = {c['token'] for c in cards}
    picks = list(dict.fromkeys(raw.get('picks') or []))
    outcome = raw.get('outcome', 'unknown')
    results = raw.get('results') or {}
    points = raw.get('points') or {}
    if outcome not in OUTCOMES or len(picks) > 3 or any(t not in tokens for t in picks):
        raise BookError('Check the picks and outcome.')
    if any(t not in tokens or r not in RESULTS + (None, '') for t, r in results.items()):
        raise BookError('Check the card results.')
    if outcome != 'unknown' and len(picks) != need:
        raise BookError('R%d needs exactly %d pick%s.' % (rnd, need, 's' if need > 1 else ''))
    # Only the cards sent with a value change. A blank value erases that entry,
    # and a card that was not sent keeps what this run typed in before.
    typed = {**marked(db, run, key), **results}
    if outcome == 'unknown' and rnd not in doubted(raw) and db.execute('SELECT 1 FROM run_rungs WHERE run=? AND round=?', (run, rnd + 1)).fetchone():
        outcome = 'passed'  # logged after the round advanced
    if outcome == 'passed' and any(typed.get(t) == 'missed' for t in picks):
        raise BookError('A pick is marked Missed, so this rung was not passed.')
    if outcome == 'lost' and all(typed.get(t) == 'cleared' for t in picks):
        raise BookError('Every pick is marked Cleared, so this rung was not lost.')
    db.execute('UPDATE run_rungs SET picks=?, outcome=?, need=? WHERE run=? AND round=?',
               (json.dumps(picks), outcome, need, run, rnd))
    entries = []
    for t, r in results.items():
        if r in RESULTS:
            p = points.get(t)
            p = int(p) if isinstance(p, (int, float)) and 0 <= p <= 200 else None
            entries.append((run, key, t, r, p))
    for t in results:  # an explicit entry also replaces any inference for that card
        db.execute('DELETE FROM card_results WHERE run=? AND key=? AND token=?', (run, key, t))
    db.executemany("INSERT INTO card_results(run,key,token,result,points,source) VALUES(?,?,?,?,?,'entry')", entries)
    apply_picks(db, run, key, picks, outcome, need)
    if outcome == 'lost':
        db.execute("UPDATE runs SET outcome='lost', updated=? WHERE id=?", (now, run))
    reply = exactness(db, lookup(db, key, run), key, cards, run, order_flag(raw['board']))
    reply['unlogged'] = unlogged(db, run, rnd)
    return reply


def card_states(db, key):
    """What the book knows about each card of a board, over all runs."""
    cards = []
    for c in db.execute('SELECT * FROM rung_cards WHERE key=? ORDER BY slot', (key,)):
        rows = db.execute('SELECT result, points FROM card_results WHERE key=? AND token=?', (key, c['token'])).fetchall()
        cleared = sum(r['result'] == 'cleared' for r in rows)
        missed = sum(r['result'] == 'missed' for r in rows)
        status = 'conflict' if cleared and missed else 'cleared' if cleared else 'missed' if missed else None
        cards.append(dict(token=c['token'], name=c['name'], pid=c['pid'], era=c['era'], slot=c['slot'],
                          cleared=cleared, missed=missed, status=status,
                          points=sorted({r['points'] for r in rows if r['points'] is not None})))
    # A lost rung whose picks were all known to clear contradicts the answer,
    # even when the player did not mark which pick missed (R1 has two picks).
    # Compare with the card results alone, so every such loss counts and the
    # order of the runs does not matter.
    named = {c['token']: c for c in cards}
    known = {t for t, c in named.items() if c['status'] == 'cleared'}
    for r in db.execute("SELECT picks FROM run_rungs WHERE key=? AND outcome='lost'", (key,)):
        picks = json.loads(r['picks'])
        if picks and known.issuperset(picks):
            for t in picks:
                named[t].update(status='conflict', lost_with=named[t].get('lost_with', 0) + 1)
    return cards


def lookup(db, key, run=None):
    rung = db.execute('SELECT * FROM rungs WHERE key=?', (key,)).fetchone()
    if not rung:
        return dict(key=key, known=False, seen=0, earlier=0, answer=[], avoid=[], conflicts=[], cards=[], history=[], current=None)
    cards = card_states(db, key)
    history = [dict(run=r['run'], picks=json.loads(r['picks']), outcome=r['outcome'], time=r['time'])
               for r in db.execute('SELECT * FROM run_rungs WHERE key=? ORDER BY time', (key,))]
    mine = next((h for h in history if h['run'] == run), None)
    if mine:  # what was typed in, so the sheet can show it again
        mine['results'] = {r['token']: dict(result=r['result'], points=r['points']) for r in db.execute(
            "SELECT token, result, points FROM card_results WHERE run=? AND key=? AND source='entry'", (run, key))}
    reply = dict(key=key, known=True, round=rung['round'], line=rung['line'], seen=rung['seen'],
                 earlier=sum(h['run'] != run for h in history),
                 answer=[c['name'] for c in cards if c['status'] == 'cleared'],
                 avoid=[c['name'] for c in cards if c['status'] == 'missed'],
                 conflicts=[c['name'] for c in cards if c['status'] == 'conflict'],
                 cards=cards, history=history[-20:], current=mine)
    if rung['round'] == 1:
        reply['seed'] = seed(db, key, run)
    return reply


def seed(db, key, run=None):
    runs = db.execute('SELECT * FROM runs WHERE seed=? AND id IS NOT ? ORDER BY started', (key, run)).fetchall()
    path = []
    for r in db.execute("""SELECT rr.round, rr.key, MAX(rr.outcome='passed') passed, MAX(rr.outcome='lost') lost
                           FROM run_rungs rr JOIN runs ON runs.id=rr.run WHERE runs.seed=? AND rr.run IS NOT ?
                           GROUP BY rr.round, rr.key ORDER BY rr.round""", (key, run)):
        path.append(dict(round=r['round'], passed=bool(r['passed']), lost=bool(r['lost']),
                         answer=solved_names(db, r['key'], run)))
    # deepest: the highest round a run passed. The round it was lost on does not count.
    return dict(runs=len(runs), deepest=max((r['round'] for r in path if r['passed']), default=0), path=path)


def solved_names(db, key, run=None):
    """The answer the panel would show as SOLVED if this board came back, or [].
    A run's own results do not count for it.

    No conflict on the board, and enough cleared cards for the rung, all from runs
    that read the same card order and the same ten PPGs. The panel also accepts a
    blank PPG that Lens data settles. Here a reading with a blank is left out."""
    cards = card_states(db, key)
    if not cards or any(c['status'] == 'conflict' for c in cards):
        return []
    rows = db.execute('SELECT round, need FROM run_rungs WHERE key=?', (key,)).fetchall()
    need = max([pick_rule(r['round']) for r in rows] + [r['need'] or 0 for r in rows] + [1])
    games = {}  # cleared cards by the exact reading that they came from
    for r in db.execute('SELECT run, layout, ppg FROM run_reads WHERE key=? AND ordered=1 AND run IS NOT ?', (key, run)):
        ppg = json.loads(r['ppg'])
        if None in ppg.values():
            continue
        reading = r['layout'], tuple(round(ppg[t], 1) for t in sorted(ppg))
        games.setdefault(reading, set()).update(x['token'] for x in db.execute(
            "SELECT token FROM card_results WHERE run=? AND key=? AND result='cleared'", (r['run'], key)))
    best = max(games.values(), key=len, default=set())
    return [c['name'] for c in cards if c['token'] in best] if len(best) >= need else []


def look(db, raw):
    """The same reply as a sighting, without writing anything."""
    key, rnd, _, cards = board(raw['board'])
    run = (raw.get('run') or {}).get('id')
    reply = exactness(db, lookup(db, key, run), key, cards, run, order_flag(raw['board']))
    reply['unlogged'] = unlogged(db, run, rnd)
    return reply


def recent(db):
    """The run that showed the newest board, with each of its boards as that run
    read it. Lens asks for it once after it starts. Writes nothing."""
    run = db.execute('SELECT runs.* FROM run_rungs rr JOIN runs ON runs.id=rr.run ORDER BY rr.time DESC, rr.round DESC LIMIT 1').fetchone()
    rungs = []
    for r in db.execute("""SELECT rr.*, g.line, g.layout stored, x.layout, x.ppg, x.ordered
                           FROM run_rungs rr JOIN rungs g ON g.key=rr.key
                           LEFT JOIN run_reads x ON x.run=rr.run AND x.round=rr.round AND x.key=rr.key
                           WHERE rr.run=? ORDER BY rr.round""", (run['id'],)) if run else ():
        cards = {c['token']: dict(c) for c in db.execute(
            'SELECT token, pid, era, name, pace, defense, minutes FROM rung_cards WHERE key=?', (r['key'],))}
        ppg = json.loads(r['ppg'] or '{}')
        shown = dict(round=r['round'], line=r['line'], ordered=None if r['ordered'] is None else bool(r['ordered']),
                     cards=[dict(cards[t], ppg=ppg.get(t)) for t in (r['layout'] or r['stored']).split(',')])
        rungs.append(dict(board=shown, need=r['need'] or pick_rule(r['round']), doubt=bool(r['doubt']),
                          reply=look(db, dict(board=shown, run=dict(id=run['id'])))))
    return dict(run=run and dict(id=run['id'], outcome=run['outcome'], updated=run['updated']), rungs=rungs)


def doubt(db, raw, now):
    """Keep whether a recorded board was then read differently, so that a later
    launch does not mark it passed by reaching the next round."""
    db.execute('UPDATE run_rungs SET doubt=? WHERE run=? AND round=?', (int(bool(raw.get('on'))), run_id(raw.get('run')), raw.get('round')))
    return {}


def stats(db):
    one = lambda sql: db.execute(sql).fetchone()[0]
    keys = [r[0] for r in db.execute('SELECT DISTINCT key FROM card_results')]
    return dict(
        book=str(location()),
        runs=one('SELECT COUNT(*) FROM runs'),
        rungs=one('SELECT COUNT(*) FROM rungs'),
        repeated_rungs=one('SELECT COUNT(*) FROM rungs WHERE seen>1'),
        seeds=one('SELECT COUNT(DISTINCT seed) FROM runs WHERE seed IS NOT NULL'),
        repeated_seeds=one('SELECT COUNT(*) FROM (SELECT seed FROM runs WHERE seed IS NOT NULL GROUP BY seed HAVING COUNT(*)>1)'),
        rungs_with_answer=sum(bool(solved_names(db, k)) for k in keys),
        # Same board, same card, both cleared and missed: the hidden game is not fixed by the board.
        conflicting_cards=sum(c['status'] == 'conflict' for k in keys for c in card_states(db, k)),
    )


def handle(command, path=None):
    db = connect(path)
    try:
        now = int(time.time() * 1000)
        op = command.get('op')
        if op == 'lookup':
            return look(db, command)
        if op == 'recent':
            return recent(db)
        if op == 'stats':
            return stats(db)
        write = dict(sight=sight, record=record, link=link, doubt=doubt).get(op)
        if not write:
            raise BookError('Unknown command.')
        # Take the write lock before reading, so two Lens calls at the same time
        # cannot both decide that a board is new.
        db.execute('BEGIN IMMEDIATE')
        try:
            reply = write(db, command, now)
            db.execute('COMMIT')
            return reply
        except BaseException:
            if db.in_transaction:
                db.execute('ROLLBACK')
            raise
    except BookError as e:
        return dict(error=str(e))
    finally:
        db.close()


def export(db, out):
    w = csv.writer(out)
    w.writerow(['round', 'line', 'slot', 'name', 'pid', 'era', 'ppg', 'pace', 'defense', 'minutes',
                'seen', 'cleared', 'missed', 'points', 'key'])
    for c in db.execute("""SELECT r.round, r.line, c.*, r.seen,
            (SELECT COUNT(*) FROM card_results x WHERE x.key=c.key AND x.token=c.token AND result='cleared') cleared,
            (SELECT COUNT(*) FROM card_results x WHERE x.key=c.key AND x.token=c.token AND result='missed') missed,
            (SELECT GROUP_CONCAT(DISTINCT points) FROM card_results x WHERE x.key=c.key AND x.token=c.token) points
            FROM rung_cards c JOIN rungs r USING(key) ORDER BY r.round, r.first_seen, c.slot"""):
        w.writerow([c['round'], line_text(c['line']), c['slot'], c['name'], c['pid'], c['era'], c['ppg'],
                    c['pace'], c['defense'], c['minutes'], c['seen'], c['cleared'], c['missed'], c['points'] or '', c['key']])


def main(argv):
    if len(argv) > 1:
        db = connect()
        try:
            if argv[1] == 'stats':
                print(json.dumps(stats(db), indent=2))
            elif argv[1] == 'export':
                export(db, sys.stdout)
            elif argv[1] == 'solved':
                for r in db.execute('SELECT key, round, line, seen FROM rungs ORDER BY round, first_seen'):
                    names = solved_names(db, r['key'])
                    if names:
                        print('R%d  line %s  seen %dx  cleared: %s' % (r['round'], line_text(r['line']), r['seen'], ', '.join(names)))
            else:
                print(__doc__)
                return 2
        finally:
            db.close()
        return 0
    try:
        command = json.loads(sys.stdin.read() or '{}')
    except ValueError:
        command = {}
    print(json.dumps(handle(command) if isinstance(command, dict) else dict(error='Bad command.')))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
