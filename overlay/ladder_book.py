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
    python3 overlay/ladder_book.py runs > runs.csv   (one row per rung of every run)
    python3 overlay/ladder_book.py players > players.csv   (your picks by player and era)

The book lives outside every build folder so all Lens versions share it:
~/Library/Application Support/Chalk Lens/ladder-book.sqlite
(set CHALK_LADDER_BOOK to use another file).
"""
import csv
import json
import os
import re
from pathlib import Path
import sqlite3
import sys
import time
import unicodedata

BANDS = {'pace': ('Slow', 'Med', 'Fast'), 'defense': ('Elite', 'Avg', 'Weak'), 'minutes': ('Low', 'Med', 'High')}
RESULTS = ('cleared', 'missed')
OUTCOMES = ('unknown', 'passed', 'lost')
# Results that a person or the game itself gave. 'pick' rows are only inferred
# from the rung outcome and give way to these.
SAID = ('entry', 'screen')

# Columns added to an existing book. All are NULL in older rows.
# ordered: the order of a board's cards is proven only when reading started at
#   the top. 1 proven, 0 contradicted, NULL unknown.
# need: how many picks the rung asked for.
# doubt: 1 when Lens then read the recorded board differently.
# From the game's own screens (1.14.2):
# runs.won, runs.payout, runs.ended: rounds won and the payout in dollars as the
#   Game Over or Cashed Out screen showed them, and when Lens read it (ms).
#   outcome is then lost or cashed. NULL when no end screen was read.
# run_rungs.lost_by: 'end' when the end screen marked this rung lost. The same
#   screen can count up to a payout, which makes it a cash-out after all.
# card_results.game_date, detail, time: the hidden game's date (YYYY-MM-DD), its
#   matchup and box line as JSON, and when Lens read the result (ms).
# From 1.14.4:
# runs.free: 1 when the end screen was free play, whose payout is the rung's
#   multiplier ("2X" is stored as 2, all eight won as 100), not dollars.
# run_rungs.winners: how many of the board's cards cleared, as the game said it
#   even when See who won was not opened: "No other players cleared" (0, or 1
#   with the pick), "+N See who won" on a missed pick (N+3), or the header of
#   See who won ("6 players cleared"). NULL when the game did not say.
# From 1.14.5:
# rungs.partial: 1 for a board whose round ended before Lens had all ten cards
#   read at once (Dec 20: 16 rounds were left out of the book that way). It has
#   the cards read so far, 1 to 10, and its key ends in |partial. The book keeps
#   its round, picks and results, but never matches it to another board: no
#   SOLVED, no near match, no seed path.
# run_rungs.unplaced: JSON list of picks the game named whose card was not among
#   those read, [{name, result, points, date, from}]. NULL when there is none.
ADDED = (('rungs', 'ordered', 'INTEGER'), ('run_reads', 'ordered', 'INTEGER'), ('run_rungs', 'need', 'INTEGER'),
         ('run_rungs', 'doubt', 'INTEGER'), ('runs', 'won', 'INTEGER'), ('runs', 'payout', 'REAL'),
         ('runs', 'ended', 'INTEGER'), ('run_rungs', 'lost_by', 'TEXT'), ('card_results', 'game_date', 'TEXT'),
         ('card_results', 'detail', 'TEXT'), ('card_results', 'time', 'INTEGER'), ('runs', 'free', 'INTEGER'),
         ('run_rungs', 'winners', 'INTEGER'), ('rungs', 'partial', 'INTEGER'), ('run_rungs', 'unplaced', 'TEXT'))
# What each rung pays in free play, R1 to R8.
MULTIPLIERS = (1.25, 2, 3.25, 5.5, 10, 20, 50, 100)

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
  outcome TEXT NOT NULL DEFAULT 'unknown' -- unknown | lost | cashed (from the end screen)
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
  source TEXT NOT NULL,          -- pick (inferred from the rung outcome), entry (typed in) or screen (read from the game)
  PRIMARY KEY(run, key, token)
);
CREATE TABLE IF NOT EXISTS run_reads(
  run TEXT NOT NULL, round INTEGER NOT NULL, key TEXT NOT NULL,
  layout TEXT NOT NULL,          -- tokens in the order this run read them
  ppg TEXT NOT NULL,             -- JSON {token: PPG or null} as this run read them
  PRIMARY KEY(run, round)
);
-- The odds the panel showed for each card of a run's board, as JSON
-- {"cards": {token: {"typical", "h", "est", "w", "w_games", "n", "over", "mark", "cushion"}}, "metric", "both"}.
-- cushion: the middle matching game's points minus the line, in half points (1.14.2 tie-break line).
CREATE TABLE IF NOT EXISTS rung_odds(
  run TEXT NOT NULL, round INTEGER NOT NULL, key TEXT NOT NULL,
  odds TEXT NOT NULL,
  time INTEGER NOT NULL,
  PRIMARY KEY(run, round)
);
CREATE INDEX IF NOT EXISTS runs_seed ON runs(seed);
CREATE INDEX IF NOT EXISTS results_key ON card_results(key);
CREATE INDEX IF NOT EXISTS run_rungs_key ON run_rungs(key);
CREATE INDEX IF NOT EXISTS run_reads_key ON run_reads(key);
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
    for table, column, kind in ADDED:
        if column not in {c['name'] for c in db.execute('PRAGMA table_info(%s)' % table)}:
            try:
                db.execute('ALTER TABLE %s ADD COLUMN %s %s' % (table, column, kind))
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


PARTIAL = '|partial'


def is_partial(key):
    return key.endswith(PARTIAL)


def board(raw):
    """Validate a board and return (key, round, line, cards in board order).
    partial (1.14.5): the cards read so far of a round that ended before all ten
    were read at once, one to ten different players."""
    try:
        rnd, line = int(raw['round']), float(raw['line'])
        cards = [card(c, i + 1) for i, c in enumerate(raw['cards'])]
    except (KeyError, TypeError, ValueError):
        raise BookError('Board needs a round, line and cards.')
    if not 1 <= rnd <= 8:
        raise BookError('Round must be 1-8.')
    if not (0 <= line <= 100 and (line * 2).is_integer()):
        raise BookError('Line must be a whole or half point.')
    partial = raw.get('partial') is True
    if partial:
        if not 1 <= len(cards) <= 10 or len({c['pid'] for c in cards}) != len(cards):
            raise BookError('A partly read board needs one to ten different players.')
    elif len(cards) != 10 or len({c['pid'] for c in cards}) != 10:
        raise BookError('A board needs ten different players.')
    key = 'R%d|%s|%s' % (rnd, line_text(line), ','.join(sorted(c['token'] for c in cards))) + (PARTIAL if partial else '')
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
    db.execute('INSERT INTO rungs(key,round,line,layout,first_seen,last_seen,seen,ordered,partial) VALUES(?,?,?,?,?,?,0,?,?)',
               (key, rnd, line, layout_of(cards), now, now, None if is_partial(key) else ordered, 1 if is_partial(key) else None))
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
    if not reply['known'] or is_partial(key):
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
    for r in db.execute('SELECT round, key, picks, need FROM run_rungs WHERE run=? AND round<=? ORDER BY round', (run, rnd)):
        if is_partial(r['key']):  # no sheet to log picks on (1.14.5)
            continue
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
    """The results this run typed in or read from the game's own screens for a
    board, {token: result}."""
    return {r['token']: r['result'] for r in db.execute(
        "SELECT token, result FROM card_results WHERE run=? AND key=? AND source IN ('entry','screen')", (run, key))}


# Every column of a result that a person or the game gave, so it moves whole.
SAID_COLUMNS = 'token, result, points, source, game_date, detail, time'


def drop_orphan(db, key):
    """Remove a misread board that no run refers to any more."""
    for table, column in (('run_rungs', 'key'), ('run_reads', 'key'), ('card_results', 'key'), ('runs', 'seed')):
        if db.execute('SELECT 1 FROM %s WHERE %s=? LIMIT 1' % (table, column), (key,)).fetchone():
            return
    db.execute('DELETE FROM rung_cards WHERE key=?', (key,))
    db.execute('DELETE FROM rungs WHERE key=?', (key,))


def replace_rung(db, run, rnd, old, key, cards, need, now):
    """Put the right reading of a rung in place of a misread one. The picks,
    typed marks and results read from the game move by player. Nothing inferred
    on the misread board is kept."""
    on_board = {c['pid']: c['token'] for c in cards}
    move = lambda token: on_board.get(int(token.split('@')[0]))
    before = json.loads(old['picks'])
    picks = [move(t) for t in before if move(t)]
    outcome = old['outcome'] if len(picks) == len(before) else 'unknown'  # a lost pick leaves the rung unproven
    need = max(need, old['need'] or 0)
    entries = [(run, key, move(r['token']), r['result'], r['points'], r['source'], r['game_date'], r['detail'], r['time'])
               for r in db.execute("SELECT %s FROM card_results WHERE run=? AND key=? AND source IN ('entry','screen')" % SAID_COLUMNS,
                                   (run, old['key'])) if move(r['token'])]
    # 1.14.5 (short-board audit B, S1): a pick the game named whose card the
    # partial board had not read is a pick of its card once that card is here,
    # with the result the game showed for it. The rest stay by name.
    left, named = [], []
    for u in unplaced_of(old) if 'unplaced' in old.keys() else []:
        c = card_for_name(u.get('name'), cards)
        if c and c['token'] not in picks and len(picks) < need:
            picks.append(c['token'])
            if u.get('result') in RESULTS:
                named.append((run, key, c['token'], u['result'], u.get('points'), 'screen', u.get('date'),
                              detail_of({'from': u.get('from')}), now))
        else:
            left.append(u)
    db.execute('DELETE FROM card_results WHERE run=? AND key=?', (run, old['key']))
    db.execute('UPDATE rungs SET seen=MAX(seen-1,0) WHERE key=?', (old['key'],))
    db.execute('UPDATE run_rungs SET key=?, picks=?, outcome=?, time=?, need=?, unplaced=? WHERE run=? AND round=?',
               (key, json.dumps(picks), outcome, now, need, json.dumps(left) if left else None, run, rnd))
    db.execute('UPDATE rungs SET seen=seen+1 WHERE key=?', (key,))
    db.execute('UPDATE runs SET seed=? WHERE id=? AND seed=?', (key, run, old['key']))
    db.executemany('INSERT OR REPLACE INTO card_results(run,key,%s) VALUES(?,?,?,?,?,?,?,?,?)' % SAID_COLUMNS, entries)
    db.executemany('INSERT OR IGNORE INTO card_results(run,key,%s) VALUES(?,?,?,?,?,?,?,?,?)' % SAID_COLUMNS, named)
    db.execute('DELETE FROM rung_odds WHERE run=? AND round=? AND key=?', (run, rnd, old['key']))
    apply_picks(db, run, key, picks, outcome, need)


def pass_rung(db, run, rnd, doubt):
    """Reaching the next rung proves this one was passed, unless its board was
    misread."""
    rung = db.execute('SELECT * FROM run_rungs WHERE run=? AND round=?', (run, rnd)).fetchone()
    if not rung or rung['outcome'] != 'unknown' or rnd in doubt:
        return
    picks, typed = json.loads(rung['picks']), marked(db, run, rung['key'])
    if any(typed.get(t) == 'missed' for t in picks) or any(u['result'] == 'missed' for u in unplaced_of(rung)):
        return  # the marks and the rounds disagree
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
    if rows[run]['outcome'] == 'cashed':
        raise BookError('The previous run was cashed out, so it cannot continue.')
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
            db.execute('UPDATE run_rungs SET picks=?, outcome=?, need=?, doubt=?, lost_by=? WHERE run=? AND round=?',
                       (json.dumps(mine or theirs), outcome, need, r['doubt'] or old[n]['doubt'],
                        r['lost_by'] or old[n]['lost_by'], run, n))
            db.execute('UPDATE rungs SET seen=MAX(seen-1,0) WHERE key=?', (r['key'],))  # one run showed it, not two
            db.execute('DELETE FROM run_rungs WHERE run=? AND round=?', (later, n))
            db.execute("""INSERT OR REPLACE INTO card_results(run,key,%s)
                          SELECT ?,key,%s FROM card_results
                          WHERE run=? AND key=? AND source IN ('entry','screen')""" % (SAID_COLUMNS, SAID_COLUMNS), (run, later, r['key']))
            db.execute('DELETE FROM card_results WHERE run=? AND key=?', (later, r['key']))
            apply_picks(db, run, r['key'], mine or theirs, outcome, need)
    db.execute('UPDATE run_rungs SET run=? WHERE run=?', (run, later))
    db.execute('UPDATE card_results SET run=? WHERE run=?', (run, later))
    db.execute('UPDATE OR REPLACE rung_odds SET run=? WHERE run=?', (run, later))  # the later reading of a shared rung
    db.execute('DELETE FROM run_reads WHERE run=?', (later,))
    end = rows[later]
    db.execute('UPDATE runs SET updated=?, last_round=MAX(last_round,?), outcome=?, won=COALESCE(?,won), '
               'payout=COALESCE(?,payout), free=COALESCE(?,free), ended=COALESCE(?,ended) WHERE id=?',
               (now, end['last_round'], end['outcome'], end['won'], end['payout'], end['free'], end['ended'], run))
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
    prior = db.execute('SELECT key, picks, outcome, need, unplaced FROM run_rungs WHERE run=? AND round=?', (run, rnd)).fetchone()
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
    # Every earlier rung of the run: a round whose board Lens never read is
    # passed too (1.14.4 keeps such a run whole).
    for n in range(rnd - 1, 0, -1):
        pass_rung(db, run, n, doubted(raw))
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
    said = {r['token']: r for r in db.execute(
        "SELECT * FROM card_results WHERE run=? AND key=? AND source IN ('entry','screen')", (run, key))}
    for t, r in results.items():
        p = points.get(t)
        p = int(p) if isinstance(p, (int, float)) and 0 <= p <= 200 else None
        old = said.get(t)
        if old and old['result'] == r:
            # The sheet shows what is saved, and saving it again changes nothing.
            # A result read from the game keeps its date and box line.
            if p != old['points'] and (p is not None or old['source'] == 'entry'):
                db.execute('UPDATE card_results SET points=? WHERE run=? AND key=? AND token=?', (p, run, key, t))
            continue
        # An explicit entry replaces any inference for that card. A blank one erases it.
        db.execute('DELETE FROM card_results WHERE run=? AND key=? AND token=?', (run, key, t))
        if r in RESULTS:
            entries.append((run, key, t, r, p, now))
    db.executemany("INSERT INTO card_results(run,key,token,result,points,source,time) VALUES(?,?,?,?,?,'entry',?)", entries)
    apply_picks(db, run, key, picks, outcome, need)
    if outcome == 'lost':
        db.execute("UPDATE runs SET outcome='lost', updated=? WHERE id=?", (now, run))
    reply = exactness(db, lookup(db, key, run), key, cards, run, order_flag(raw['board']))
    reply['unlogged'] = unlogged(db, run, rnd)
    return reply


def own_rung(db, run, rnd, key):
    """The rung this run recorded for a round, which must be this very board."""
    rung = db.execute('SELECT * FROM run_rungs WHERE run=? AND round=?', (run, rnd)).fetchone()
    if not rung or rung['key'] != key:
        raise BookError('This run has another board for R%d.' % rnd)
    return rung


def game_date(value):
    return value if isinstance(value, str) and len(value) == 10 and value[4] == value[7] == '-' and \
        value.replace('-', '').isdigit() else None


def detail_of(raw):
    """The hidden game as the game's result screen printed it: matchup and box line."""
    found = {}
    if isinstance(raw.get('matchup'), str) and len(raw['matchup']) <= 20:
        found['matchup'] = raw['matchup']
    box = raw.get('box')
    if isinstance(box, dict):
        box = {k: v for k, v in box.items() if k in ('min', 'fg', '3pt', 'ft') and isinstance(v, str) and len(v) <= 8}
        if box:
            found['box'] = box
    if raw.get('from') in ('pick', 'winners', 'ladder'):
        found['from'] = raw['from']
    return json.dumps(found, sort_keys=True) if found else None


def unplaced_of(rung):
    """The picks the game named whose card was not read (1.14.5), as stored."""
    return json.loads(rung['unplaced'] or '[]')


def fold_name(name):
    return ' '.join(str(name).lower().split())


# 1.14.5 (short-board audit B, S1): the panel's name match (book.js nameMatch),
# for a pick the game named whose card a partial board had not read: the whole
# name, a cut-off one ("Shai Gilgeous-Alexa..."), an initial ("K. Bryant") or the
# last names. Only one card may fit.
LOOKALIKE = str.maketrans('авекмнорстухіјѕ', 'abekmhopctyxijs')
SUFFIXES = {'jr', 'sr', 'ii', 'iii', 'iv'}


def fold_words(text):
    t = unicodedata.normalize('NFD', str(text or '').lower().translate(LOOKALIKE))
    t = re.sub('[\u0300-\u036f]', '', t)
    t = re.sub(r"[’'`]", '', t)
    t = re.sub(r'[^a-z0-9. ]+', ' ', t).replace('.', '. ')
    return ' '.join(t.split())


def card_for_name(raw, cards):
    text = str(raw or '').strip()
    cut = text.endswith('...') or text.endswith('…')
    said = fold_words(re.sub(r'(\.\.\.|…)$', '', text)).replace('.', ' ').split()
    if len(''.join(said)) < 3:
        return None
    plain = ' '.join(said)
    words = lambda c: fold_words(c.get('name')).replace('.', ' ').split()
    bare = lambda w: w[:-1] if len(w) > 2 and w[-1] in SUFFIXES else w
    ends = lambda w, tail: len(w) > len(tail) and w[len(w) - len(tail):] == tail
    tests = [
        lambda w: ' '.join(w) == plain,
        lambda w: cut and len(plain) >= 5 and ' '.join(w).startswith(plain),
        lambda w: len(said) > 1 and len(said[0]) == 1 and len(w) > 1 and w[0][0] == said[0] and
        (' '.join(w[1:]).startswith(' '.join(said[1:])) if cut else ' '.join(w[1:]) == ' '.join(said[1:])),
        lambda w: not (len(said) == 1 and said[0] in SUFFIXES) and (ends(w, said) or ends(bare(w), said)),
    ]
    for test in tests:
        found = [c for c in cards if test(words(c))]
        if found:
            return found[0] if len(found) == 1 else None
    return None


def place_unplaced(raw, line, have):
    """Validate picks the game named whose card is not on a partial board, and
    merge them by name into those stored. A name already stored keeps its
    first result; another result for it is left out and noted."""
    merged, notes = list(have), []
    if raw is None:
        return merged, notes
    if not isinstance(raw, list):
        raise BookError('Check the picks from the game.')
    for u in raw:
        if not isinstance(u, dict) or not isinstance(u.get('name'), str) or not 1 <= len(u['name'].strip()) <= 80 or \
                u.get('result') not in RESULTS + (None,):
            raise BookError('Check the picks from the game.')
        p = u.get('points')
        p = int(p) if isinstance(p, (int, float)) and not isinstance(p, bool) and 0 <= p <= 200 else None
        if p is not None and u['result'] is not None and (u['result'] == 'cleared') != (p > line):
            raise BookError('%d points does not fit %s over %s.' % (p, u['result'], line_text(line)))
        name = u['name'].strip()
        old = next((m for m in merged if fold_name(m['name']) == fold_name(name)), None)
        if old:
            if old['result'] is None:
                old['result'] = u['result']
            elif u['result'] is not None and u['result'] != old['result']:
                notes.append(name)
            for k, v in (('points', p), ('date', game_date(u.get('date')))):
                if old.get(k) is None and v is not None:
                    old[k] = v
            continue
        merged.append(dict(name=name, result=u['result'], points=p, date=game_date(u.get('date')),
                           **({'from': u['from']} if u.get('from') in ('pick', 'ladder', 'end') else {})))
    return merged, notes


def settle_rung(db, run, rung, picks, need, now, unplaced=()):
    """What the picks' results say about the rung: lost when one missed, passed
    when every pick it asked for cleared. One that says otherwise is refused, so
    the screen was read for another board or misread. unplaced (1.14.5): picks
    the game named whose card was not read count the same way."""
    typed = marked(db, run, rung['key'])
    said = [u['result'] for u in unplaced]
    if any(typed.get(t) == 'missed' for t in picks) or 'missed' in said:
        found = 'lost'
    elif len(picks) + len(said) == need and all(typed.get(t) == 'cleared' for t in picks) and all(r == 'cleared' for r in said):
        found = 'passed'
    else:
        found = rung['outcome']
    if rung['outcome'] != 'unknown' and found != rung['outcome']:
        raise BookError('The game shows R%d %s, but the book has it %s.' % (rung['round'], found, rung['outcome']))
    db.execute('UPDATE run_rungs SET picks=?, outcome=?, unplaced=? WHERE run=? AND round=?',
               (json.dumps(picks), found, json.dumps(list(unplaced)) if unplaced else None, run, rung['round']))
    apply_picks(db, run, rung['key'], picks, found, need)
    if found == 'lost':
        db.execute("UPDATE runs SET outcome='lost', updated=? WHERE id=? AND outcome='unknown'", (now, run))
    return found


def screen(db, raw, now):
    """Results the game showed for this run's board: the pick card after SUBMIT
    (WINNER! or MISSED, with the points and the game) and See who won (every card
    that cleared, with its points). Lens matched the names to the board's cards.

    The book keeps what a person typed in. A result the game showed replaces an
    inference. Picks join those logged, never beyond what the rung asks for."""
    key, rnd, line, cards = board(raw['board'])
    run = run_id(raw.get('run'))
    rung = own_rung(db, run, rnd, key)
    need = max(needed(raw, rnd), rung['need'] or 0)
    tokens = {c['token'] for c in cards}
    picks = list(dict.fromkeys(raw.get('picks') or []))
    results = raw.get('results') or {}
    if any(t not in tokens for t in picks) or not isinstance(results, dict):
        raise BookError('Check the picks from the game.')
    if raw.get('unplaced') and not is_partial(key):
        raise BookError('Check the picks from the game.')
    stored = unplaced_of(rung)
    unplaced, reply_notes = place_unplaced(raw.get('unplaced'), line, stored)
    count = raw.get('winners')
    # 1.14.5 (round-label audit B, seen in passing): a board read in part still
    # had ten cards in the game, so "+N See who won" can name more than were read.
    size = 10 if is_partial(key) else len(cards)
    if count is not None and (not isinstance(count, int) or isinstance(count, bool) or not 0 <= count <= size):
        raise BookError('Check how many cleared on the game.')
    said = {r['token']: r for r in db.execute(
        "SELECT * FROM card_results WHERE run=? AND key=? AND source IN ('entry','screen')", (run, key))}
    for t, r in results.items():
        if t not in tokens or not isinstance(r, dict) or r.get('result') not in RESULTS:
            raise BookError('Check the card results from the game.')
        p = r.get('points')
        p = int(p) if isinstance(p, (int, float)) and not isinstance(p, bool) and 0 <= p <= 200 else None
        if p is not None and (r['result'] == 'cleared') != (p > line):
            raise BookError('%d points does not fit %s over %s.' % (p, r['result'], line_text(line)))
        old = said.get(t)
        if old and old['result'] != r['result']:
            reply_notes.append(t)  # what was typed in or read before stays
            continue
        if old:  # the same result: fill in what it lacked
            db.execute('UPDATE card_results SET points=COALESCE(points,?), game_date=COALESCE(game_date,?), '
                       'detail=COALESCE(detail,?), time=COALESCE(time,?) WHERE run=? AND key=? AND token=?',
                       (p, game_date(r.get('date')), detail_of(r), now, run, key, t))
            continue
        db.execute("INSERT OR REPLACE INTO card_results(run,key,token,result,points,source,game_date,detail,time) "
                   "VALUES(?,?,?,?,?,'screen',?,?,?)", (run, key, t, r['result'], p, game_date(r.get('date')), detail_of(r), now))
    if count is not None:
        # 1.14.4: the count the game showed. The first one stays; a count below
        # the cards known to have cleared, or above those that may have, was misread.
        known = {r['token']: r['result'] for r in db.execute(
            "SELECT token, result FROM card_results WHERE run=? AND key=? AND source IN ('entry','screen')", (run, key))}
        cleared = sum(v == 'cleared' for v in known.values())
        possible = size - sum(v == 'missed' for v in known.values())
        if rung['winners'] is not None and rung['winners'] != count or not cleared <= count <= possible:
            reply_notes.append('winners')
        elif rung['winners'] is None:
            db.execute('UPDATE run_rungs SET winners=? WHERE run=? AND round=?', (count, run, rnd))
    logged = json.loads(rung['picks'])
    merged = list(dict.fromkeys(logged + picks))
    if len(merged) + len(unplaced) > need:
        reply_notes.append('picks')
        merged, unplaced = logged, stored
    settle_rung(db, run, rung, merged, need, now, unplaced)
    reply = exactness(db, lookup(db, key, run), key, cards, run, order_flag(raw['board']))
    reply['unlogged'] = unlogged(db, run, rnd)
    reply['kept'] = reply_notes
    return reply


def ended(db, raw, now):
    """The game's end screen for this run: GAME OVER with "N OF 8" and $0, or
    CASHED OUT with the payout. N rounds were won, so those rungs were passed. A
    loss was in the next round. A cash-out left the next board unplayed, so it
    is refused when the book has that round played. The ladder on that screen
    names the pick of every rung played; they fill in a rung with fewer logged
    than it needs, when the logged ones are among them.

    The same screen can count up from $0 to the payout: a cash-out then replaces
    the loss it was first read as. Any other second result is refused.

    free: free play, where the payout is the multiplier of the last rung won
    (1.14.4). It must be that rung's multiplier."""
    run = run_id(raw.get('run'))
    row = db.execute('SELECT * FROM runs WHERE id=?', (run,)).fetchone()
    won, outcome, payout = raw.get('won'), raw.get('outcome'), raw.get('payout')
    free = raw.get('free') is True
    if not row:
        raise BookError('This run is not in the book.')
    if not isinstance(won, int) or isinstance(won, bool) or not 0 <= won <= 8 or outcome not in ('lost', 'cashed') or \
            not isinstance(payout, (int, float)) or isinstance(payout, bool) or not 0 <= payout < 100000 or \
            (outcome == 'lost') != (payout == 0) or outcome == 'cashed' and won == 0 or outcome == 'lost' and won == 8 or \
            free and outcome == 'cashed' and payout != MULTIPLIERS[won - 1]:
        raise BookError('Check the end screen.')
    rungs = {r['round']: r for r in db.execute('SELECT * FROM run_rungs WHERE run=? ORDER BY round', (run,))}
    if not rungs or max(rungs) > won + 1:
        raise BookError('The end screen does not match this run.')
    again = row['won'] is not None
    if again and not (row['won'] == won and (row['outcome'] == outcome or row['outcome'] == 'lost' and outcome == 'cashed')):
        raise BookError('This run already has another result.')
    if not again and row['outcome'] == 'lost' and outcome == 'cashed':
        raise BookError('This run was logged as lost.')
    doubt = doubted(raw)
    for n, r in rungs.items():
        if n <= won and r['outcome'] == 'lost' or n == won + 1 and outcome == 'lost' and r['outcome'] == 'passed':
            raise BookError('The end screen does not match R%d in the book.' % n)
    # A cash-out leaves the next board unplayed. When the book has that round
    # played (a pick card, See who won or a typed result, or lost other than by
    # an end screen), a paid reading was a misread of a loss.
    nxt = rungs.get(won + 1)
    if outcome == 'cashed' and nxt and (
            nxt['outcome'] == 'passed' or nxt['outcome'] == 'lost' and nxt['lost_by'] != 'end' or
            db.execute('SELECT 1 FROM card_results WHERE run=? AND key=? AND source IN (%s) LIMIT 1' %
                       ','.join('?' * len(SAID)), (run, nxt['key']) + SAID).fetchone()):
        raise BookError('R%d was played, so this run was not cashed out.' % (won + 1))
    # The ladder's picks, for rungs with fewer logged than they need, when the
    # ones logged are on the ladder too (R1's second pick card is often unread).
    picks = raw.get('picks') or {}
    for n, r in rungs.items():
        named = picks.get(str(n)) or picks.get(n) if isinstance(picks, dict) else None
        need = r['need'] or pick_rule(n)
        logged = json.loads(r['picks'])
        if not named or len(logged) >= need:
            continue
        tokens = {c['token'] for c in db.execute('SELECT token FROM rung_cards WHERE key=?', (r['key'],))}
        named = list(dict.fromkeys(named))
        if len(named) == need and all(t in tokens for t in named) and set(logged) <= set(named):
            db.execute('UPDATE run_rungs SET picks=? WHERE run=? AND round=?', (json.dumps(logged + [t for t in named if t not in logged]), run, n))
    # 1.14.5: on a partly read board, names on the ladder whose card was not
    # read, when with the picks on the board they are as many as the rung asks.
    unnamed = raw.get('unplaced') if isinstance(raw.get('unplaced'), dict) else {}
    for n, r in rungs.items():
        extra = unnamed.get(str(n)) or unnamed.get(n)
        if not isinstance(extra, list) or not extra or not is_partial(r['key']):
            continue
        r = db.execute('SELECT * FROM run_rungs WHERE run=? AND round=?', (run, n)).fetchone()
        need, logged, have = r['need'] or pick_rule(n), json.loads(r['picks']), unplaced_of(r)
        tokens = {c['token'] for c in db.execute('SELECT token FROM rung_cards WHERE key=?', (r['key'],))}
        named = picks.get(str(n)) or picks.get(n) if isinstance(picks, dict) else None
        named = list(dict.fromkeys(logged + [t for t in named or [] if t in tokens]))
        merged, _ = place_unplaced([dict(name=x, result=None, **{'from': 'end'}) for x in extra if isinstance(x, str)], 0, have)
        if len(named) + len(merged) == need and len(merged) > len(have):
            db.execute('UPDATE run_rungs SET picks=?, unplaced=? WHERE run=? AND round=?', (json.dumps(named), json.dumps(merged), run, n))
    if again and row['outcome'] == 'lost' and outcome == 'cashed':
        # Read as a loss while the payout was still counting up.
        db.execute("UPDATE run_rungs SET outcome='unknown', lost_by=NULL WHERE run=? AND round=? AND lost_by='end'", (run, won + 1))
    for n in range(1, won + 1):
        pass_rung(db, run, n, doubt)
    lost = rungs.get(won + 1)
    if outcome == 'lost' and lost and lost['outcome'] == 'unknown':
        db.execute("UPDATE run_rungs SET outcome='lost', lost_by='end' WHERE run=? AND round=?", (run, won + 1))
    for n in rungs:  # the inference follows what each rung now holds
        r = db.execute('SELECT * FROM run_rungs WHERE run=? AND round=?', (run, n)).fetchone()
        apply_picks(db, run, r['key'], json.loads(r['picks']), r['outcome'], r['need'] or pick_rule(n))
    db.execute('UPDATE runs SET outcome=?, won=?, payout=?, free=?, ended=COALESCE(ended,?), updated=? WHERE id=?',
               (outcome, won, float(payout), 1 if free and outcome == 'cashed' else None, now, now, run))
    return dict(run=run, outcome=outcome, won=won, payout=float(payout), free=free and outcome == 'cashed',
                rungs={n: r['outcome'] for n, r in ((r['round'], r) for r in db.execute(
                    'SELECT round, outcome FROM run_rungs WHERE run=? ORDER BY round', (run,)))})


def odds(db, raw, now):
    """The odds the panel showed for this run's board, kept beside it."""
    key, rnd, _, cards = board(raw['board'])
    run = run_id(raw.get('run'))
    own_rung(db, run, rnd, key)
    tokens = {c['token'] for c in cards}
    shown = raw.get('odds')
    if not isinstance(shown, dict) or not isinstance(shown.get('cards'), dict) or any(t not in tokens for t in shown['cards']):
        raise BookError('Check the odds.')
    chance = lambda v: round(float(v), 4) if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= 1 else None
    count = lambda v: int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v < 100000 else None
    half = lambda v: float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and -200 <= v <= 200 and float(2 * v).is_integer() else None
    kept = {}
    for t, c in shown['cards'].items():
        if not isinstance(c, dict):
            continue
        kept[t] = dict(typical=chance(c.get('typical')), h=chance(c.get('h')), est=chance(c.get('est')),
                       w=chance(c.get('w')), w_games=round(float(c['w_games']), 1) if isinstance(c.get('w_games'), (int, float)) and
                       not isinstance(c.get('w_games'), bool) and 0 <= c['w_games'] < 100000 else None,
                       n=count(c.get('n')), over=count(c.get('over')),
                       mark=c.get('mark') if c.get('mark') in ('top', 'near') else '', cushion=half(c.get('cushion')))
    value = dict(cards=kept, metric=shown.get('metric') if shown.get('metric') in ('Typical', 'H', 'Est') else None,
                 both=chance(shown.get('both')))
    db.execute('INSERT OR REPLACE INTO rung_odds(run,round,key,odds,time) VALUES(?,?,?,?,?)',
               (run, rnd, key, json.dumps(value, sort_keys=True), now))
    return {}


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
        mine['results'] = {r['token']: dict(result=r['result'], points=r['points'], **({'screen': True} if r['source'] == 'screen' else {}))
                           for r in db.execute(
            "SELECT token, result, points, source FROM card_results WHERE run=? AND key=? AND source IN ('entry','screen')", (run, key))}
        end = db.execute('SELECT outcome, won, payout FROM runs WHERE id=?', (run,)).fetchone()
        if end and end['won'] is not None:  # what the game's end screen said about this run
            mine['run_end'] = dict(outcome=end['outcome'], won=end['won'], payout=end['payout'])
    reply = dict(key=key, known=True, round=rung['round'], line=rung['line'], seen=rung['seen'],
                 earlier=sum(h['run'] != run for h in history),
                 answer=[c['name'] for c in cards if c['status'] == 'cleared'],
                 avoid=[c['name'] for c in cards if c['status'] == 'missed'],
                 conflicts=[c['name'] for c in cards if c['status'] == 'conflict'],
                 cards=cards, history=history[-20:], current=mine)
    if is_partial(key):
        # A partly read board is never matched to another (1.14.5): only this
        # run's own rung, picks and results, and no answer from anyone else.
        reply.update(earlier=0, answer=[], avoid=[], conflicts=[], history=[h for h in history if h['run'] == run], partial=True)
    elif rung['round'] == 1:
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
    if not cards or is_partial(key) or any(c['status'] == 'conflict' for c in cards):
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
                     cards=[dict(cards[t], ppg=ppg.get(t)) for t in (r['layout'] or r['stored']).split(',')],
                     **({'partial': True} if is_partial(r['key']) else {}))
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
        runs_lost=one("SELECT COUNT(*) FROM runs WHERE outcome='lost'"),
        runs_cashed=one("SELECT COUNT(*) FROM runs WHERE outcome='cashed'"),
        runs_with_end_screen=one('SELECT COUNT(*) FROM runs WHERE won IS NOT NULL'),
        rungs_with_picks=one("SELECT COUNT(*) FROM run_rungs WHERE picks!='[]'"),
        results_from_screens=one("SELECT COUNT(*) FROM card_results WHERE source='screen'"),
        rungs_with_odds=one('SELECT COUNT(*) FROM rung_odds'),
    )


# Rounds decided before Your real odds shows a rate for them (1.14.4). With 30,
# a 65% round is known to about ±17 points (95%).
REAL_ODDS_MIN = 30


def real_odds(db):
    """Your real odds (1.14.4): each round's clear rate with your own picks, the
    chance of reaching it from R1, and how many rounds that is from. Every round
    with a result (passed, or lost by a pick card, an end screen or what you
    typed) counts, from the first run this book has an end for: before Lens
    1.14.2 no loss was ever saved, so earlier passes would stand alone. A loss
    that was never read leaves its round out, so a rate can run a little high
    (left_out says how many rounds have no result; the board after a cash-out
    was never played and the board being played is not done, so neither is
    one). A rate needs REAL_ODDS_MIN rounds, and a
    round's reach every rate before it. On Dec 19 (1.14.4 replay) this matched
    the audited rates within 1 point on R1-R5. Display only."""
    since = db.execute("SELECT MIN(started) FROM runs WHERE outcome IN ('lost', 'cashed')").fetchone()[0]
    # The board being played has no result yet either: the last round of the
    # newest run while that run has no end. It is not left out, only not done.
    newest = db.execute('SELECT id, last_round, outcome FROM runs ORDER BY started DESC, updated DESC LIMIT 1').fetchone()
    live = (newest['id'], newest['last_round']) if newest and newest['outcome'] == 'unknown' else None
    counts, left = {}, 0
    if since is not None:
        for r in db.execute("""SELECT rr.run, rr.round, rr.outcome, runs.outcome run_outcome, runs.won FROM run_rungs rr
                               JOIN runs ON runs.id=rr.run WHERE runs.started>=?""", (since,)):
            if r['outcome'] in ('passed', 'lost'):
                counts[r['round'], r['outcome']] = counts.get((r['round'], r['outcome']), 0) + 1
            elif (r['run'], r['round']) != live and not (r['run_outcome'] == 'cashed' and r['round'] == (r['won'] or 0) + 1):
                left += 1
    rounds, reach = [], 1.0
    for n in range(1, 9):
        passed, lost = counts.get((n, 'passed'), 0), counts.get((n, 'lost'), 0)
        games = passed + lost
        rate = passed / games if games >= REAL_ODDS_MIN else None
        rounds.append(dict(round=n, passed=passed, lost=lost, games=games, rate=rate, reach=reach))
        reach = reach * rate if reach is not None and rate is not None else None
    return dict(rounds=rounds, all8=reach, since=since, left_out=left, minimum=REAL_ODDS_MIN)


def whole(rate):
    """A rate as the badge shows it: a whole percent, halves rounded up."""
    return int(rate * 100 + 0.5 + 1e-9)


def player_log(db):
    """Your picks by player and era, hints left out, over every rung with picks
    logged: how often the player was on a board you played, how often you picked
    them and how those picks did, and the winners you passed over (from See who
    won). Then every board where the top Typical badge was tied, or where a pick
    was not among the top: which card you took, with its star, H, PPG, slot and
    tie-break line (cushion: the middle matching game's points minus the line).

    A pick's result comes from the pick card, See who won or what you typed; a
    rung passed with one pick also counts as that pick clearing. A partly read
    board (1.14.5) is left out: its other cards, the star and ties are unknown."""
    played = db.execute("""SELECT rr.run, rr.round, rr.key, rr.picks, rr.outcome, rr.time, o.odds
                           FROM run_rungs rr LEFT JOIN rung_odds o ON o.run=rr.run AND o.round=rr.round AND o.key=rr.key
                           WHERE rr.picks!='[]' AND rr.key NOT LIKE '%|partial' ORDER BY rr.time, rr.run, rr.round""").fetchall()
    keys = {r['key'] for r in played}
    runs = {r['run'] for r in played}
    cards, results = {}, {}
    for c in db.execute('SELECT key, token, slot, pid, era, name, ppg FROM rung_cards'):
        if c['key'] in keys:
            cards.setdefault(c['key'], []).append(dict(c))
    for x in db.execute('SELECT run, key, token, result FROM card_results'):
        if x['run'] in runs and x['key'] in keys:
            results[x['run'], x['key'], x['token']] = x['result']
    people, ties, below = {}, [], 0
    with_odds = 0
    for r in played:
        board = sorted(cards.get(r['key'], []), key=lambda c: c['slot'] or 0)
        picks = [t for t in json.loads(r['picks']) if any(c['token'] == t for c in board)]
        if not board or not picks:
            continue
        for c in board:
            who = people.setdefault((c['pid'], c['era']), dict(
                pid=c['pid'], era=c['era'], name=c['name'], boards=0, picked=0, passed=0, failed=0, open=0,
                skipped=0, skipped_cleared=0, skipped_missed=0, typical_sum=0.0, typical_n=0))
            who['name'] = c['name']
            who['boards'] += 1
            said = results.get((r['run'], r['key'], c['token']))
            if c['token'] in picks:
                who['picked'] += 1
                if said is None and r['outcome'] == 'passed':
                    said = 'cleared'
                if said is None and r['outcome'] == 'lost' and len(picks) == 1:
                    said = 'missed'
                who['passed' if said == 'cleared' else 'failed' if said == 'missed' else 'open'] += 1
            else:
                who['skipped'] += 1
                if said == 'cleared':
                    who['skipped_cleared'] += 1
                elif said == 'missed':
                    who['skipped_missed'] += 1
        shown = json.loads(r['odds'])['cards'] if r['odds'] else {}
        rated = {c['token']: shown[c['token']] for c in board if (shown.get(c['token']) or {}).get('typical') is not None}
        for t in picks:
            if t in rated:
                c = next(c for c in board if c['token'] == t)
                who = people[c['pid'], c['era']]
                who['typical_sum'] += rated[t]['typical']
                who['typical_n'] += 1
        if len(rated) < len(board):
            continue  # ties need every card's badge
        with_odds += 1
        need = len(picks)
        badge = {t: whole(v['typical']) for t, v in rated.items()}
        cut = sorted(badge.values(), reverse=True)[need - 1]
        sure = [t for t in badge if badge[t] > cut]
        level = [t for t in badge if badge[t] == cut]
        low = [t for t in picks if badge[t] < cut]
        below += len(low)
        tied = len(level) > need - len(sure)
        if not tied and not low:
            continue
        slot = {c['token']: c['slot'] or 99 for c in board}  # the cards in badge order, then board order
        def card(t):
            c = next(c for c in board if c['token'] == t)
            v = rated[t]
            return dict(name=c['name'], era=c['era'], slot=c['slot'], ppg=c['ppg'], typical=badge[t],
                        h=None if v.get('h') is None else round(v['h'] * 100, 1), star=v.get('mark') == 'top', cushion=v.get('cushion'),
                        picked=t in picks, result=results.get((r['run'], r['key'], t)))
        ties.append(dict(run=r['run'], round=r['round'], time=r['time'], need=need, tied=tied, top=cut,
                         cards=[card(t) for t in sorted(set(level) | set(sure) | set(low), key=lambda t: (-badge[t], slot[t]))]))
    # How the ties were broken: by the star (highest H on the tie), PPG, the tie-break line (cushion) or slot.
    broke = dict(boards=0, star=0, star_shown=0, higher_h=0, h_differs=0, higher_ppg=0, ppg_differs=0,
                 higher_cushion=0, cushion_differs=0, left=0, passed=0, failed=0)
    for e in ties:
        if not e['tied']:
            continue
        level = [c for c in e['cards'] if c['typical'] == e['top']]
        took = [c for c in level if c['picked']]
        left = [c for c in level if not c['picked']]
        if not took or not left:
            continue
        broke['boards'] += 1
        if any(c['star'] for c in level):
            broke['star_shown'] += 1
            broke['star'] += any(c['star'] for c in took)
        best = lambda f: max((f(c) for c in left if f(c) is not None), default=None)
        mine = lambda f: min((f(c) for c in took if f(c) is not None), default=None)
        for name, f in (('h', lambda c: c['h']), ('ppg', lambda c: c['ppg']), ('cushion', lambda c: c.get('cushion'))):
            a, b = mine(f), best(f)
            if a is not None and b is not None and a != b:
                broke[name + '_differs'] += 1
                broke['higher_' + name] += a > b
        broke['left'] += min(c['slot'] or 99 for c in took) < min(c['slot'] or 99 for c in left)
        broke['passed'] += all(c['result'] == 'cleared' for c in took)
        broke['failed'] += any(c['result'] == 'missed' for c in took)
    rows = []
    for who in people.values():
        n = who.pop('typical_n')
        total = who.pop('typical_sum')
        who['typical'] = round(100 * total / n, 1) if n else None
        rows.append(who)
    rows.sort(key=lambda w: (-w['picked'], -w['boards'], w['name']))
    return dict(players=rows, ties=ties[-200:], tie_breaks=broke, below_top=below, rungs=len(played), rungs_with_odds=with_odds)


def export_players(db, out):
    w = csv.writer(out)
    w.writerow(['name', 'era', 'pid', 'boards', 'picked', 'passed', 'failed', 'open', 'pass_rate', 'avg_typical_when_picked',
                'skipped', 'skipped_cleared', 'skipped_missed'])
    for p in player_log(db)['players']:
        done = p['passed'] + p['failed']
        w.writerow([p['name'], '%d-%02d' % (p['era'], (p['era'] + 4) % 100), p['pid'], p['boards'], p['picked'], p['passed'], p['failed'],
                    p['open'], '' if not done else round(p['passed'] / done, 3), '' if p['typical'] is None else p['typical'],
                    p['skipped'], p['skipped_cleared'], p['skipped_missed']])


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
        if op == 'players':
            return player_log(db)
        if op == 'rounds':
            return real_odds(db)
        write = dict(sight=sight, record=record, link=link, doubt=doubt, screen=screen, ended=ended, odds=odds).get(op)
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


def export_runs(db, out):
    """One row per rung of every run, oldest first: the board, the picks, what
    each pick did, the odds shown for it and how the run ended. free_play: 1 when
    the payout is the free-play multiplier (2 for "2X"), not dollars. winners: how
    many of the board's cards cleared, as the game said it (run_rungs.winners).
    partial: 1 when the board was only partly read (1.14.5); unplaced: picks the
    game named whose card was not read, with what they did."""
    w = csv.writer(out)
    w.writerow(['run', 'started', 'round', 'line', 'seen', 'picks', 'pick_results', 'pick_points', 'pick_typical', 'pick_h',
                'rung', 'run_outcome', 'rounds_won', 'payout', 'cleared_cards', 'missed_cards', 'key', 'free_play', 'winners',
                'partial', 'unplaced'])
    stamp = lambda ms: time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(ms / 1000)) if ms else ''
    for r in db.execute("""SELECT rr.*, g.line, runs.started, runs.outcome run_outcome, runs.won, runs.payout, runs.free, o.odds
                           FROM run_rungs rr JOIN runs ON runs.id=rr.run JOIN rungs g ON g.key=rr.key
                           LEFT JOIN rung_odds o ON o.run=rr.run AND o.round=rr.round AND o.key=rr.key
                           ORDER BY runs.started, rr.round"""):
        names = {c['token']: c['name'] for c in db.execute('SELECT token, name FROM rung_cards WHERE key=?', (r['key'],))}
        results = {x['token']: x for x in db.execute('SELECT * FROM card_results WHERE run=? AND key=?', (r['run'], r['key']))}
        shown = json.loads(r['odds'])['cards'] if r['odds'] else {}
        picks = json.loads(r['picks'])
        of = lambda f: ' + '.join('' if f(t) is None else str(f(t)) for t in picks)
        w.writerow([r['run'], stamp(r['started']), r['round'], line_text(r['line']), stamp(r['time']),
                    ' + '.join(names.get(t, t) for t in picks), of(lambda t: results.get(t, {}) and results[t]['result']),
                    of(lambda t: results.get(t, {}) and results[t]['points']),
                    of(lambda t: shown.get(t, {}).get('typical')), of(lambda t: shown.get(t, {}).get('h')),
                    r['outcome'], r['run_outcome'], '' if r['won'] is None else r['won'], '' if r['payout'] is None else r['payout'],
                    '; '.join(names.get(t, t) for t, x in results.items() if x['result'] == 'cleared'),
                    '; '.join(names.get(t, t) for t, x in results.items() if x['result'] == 'missed'), r['key'],
                    1 if r['free'] else '', '' if r['winners'] is None else r['winners'], 1 if is_partial(r['key']) else '',
                    ' + '.join(u['name'] + (' ' + u['result'] if u['result'] else '') for u in unplaced_of(r))])


def main(argv):
    if len(argv) > 1:
        db = connect()
        try:
            if argv[1] == 'stats':
                print(json.dumps(stats(db), indent=2))
            elif argv[1] == 'export':
                export(db, sys.stdout)
            elif argv[1] == 'runs':
                export_runs(db, sys.stdout)
            elif argv[1] == 'players':
                export_players(db, sys.stdout)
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
