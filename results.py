"""Join post-round evidence to its board and to already played NBA games."""
from collections import defaultdict
from datetime import date
from math import isfinite

# Two recordings share a run. Keep the review and explorer on the same sample.
PLAYTEST_FIRST = 'live-20261215-0755'
PLAYTEST_LAST = 'live-20261215-0856'

SCHEMA = """
CREATE TABLE run_summaries (
    run_id TEXT PRIMARY KEY, observed_utc TEXT NOT NULL, status TEXT NOT NULL,
    rounds_won INTEGER NOT NULL, rounds_available INTEGER NOT NULL,
    payout_multiplier REAL CHECK(payout_multiplier>=0),
    points_scored INTEGER CHECK(points_scored>=0),
    CHECK(status!='cashed_out' OR payout_multiplier IS NOT NULL),
    CHECK(rounds_won BETWEEN 0 AND rounds_available)
) WITHOUT ROWID;
CREATE TABLE summary_picks (
    run_id TEXT REFERENCES run_summaries(run_id),
    round INTEGER CHECK(round BETWEEN 1 AND 8), display_slot INTEGER,
    display_name TEXT NOT NULL, multiplier REAL NOT NULL CHECK(multiplier>0),
    CHECK(display_slot BETWEEN 1 AND CASE WHEN round=1 THEN 2 ELSE 1 END),
    PRIMARY KEY(run_id,round,display_slot)
) WITHOUT ROWID;
CREATE TABLE rounds (
    run_id TEXT NOT NULL, round INTEGER CHECK(round BETWEEN 1 AND 8),
    line REAL NOT NULL CHECK(line > 0), board INTEGER UNIQUE,
    winner_count INTEGER CHECK(winner_count BETWEEN 0 AND 10),
    source TEXT NOT NULL, PRIMARY KEY(run_id,round)
) WITHOUT ROWID;
CREATE TABLE round_cards (
    run_id TEXT, round INTEGER, player_id INTEGER, era INTEGER, player TEXT NOT NULL,
    slot INTEGER CHECK(slot BETWEEN 1 AND 10), observation_id TEXT UNIQUE,
    winner_slot INTEGER CHECK(winner_slot BETWEEN 1 AND 10),
    pick_order INTEGER CHECK(pick_order BETWEEN 1 AND CASE WHEN round=1 THEN 2 ELSE 1 END),
    card_ppg REAL, app_defense TEXT, app_pace TEXT, app_minutes TEXT,
    points INTEGER CHECK(points>=0), game_date TEXT, shown_opponent TEXT, source TEXT,
    game_id TEXT, result TEXT NOT NULL,
    CHECK(era IS NOT NULL OR (game_id IS NULL AND result='board_only')),
    PRIMARY KEY(run_id,round,player_id), UNIQUE(run_id,round,slot),
    UNIQUE(run_id,round,winner_slot), UNIQUE(run_id,round,pick_order),
    FOREIGN KEY(run_id,round) REFERENCES rounds,
    FOREIGN KEY(player_id,game_id) REFERENCES games(player_id,game_id)
) WITHOUT ROWID;
CREATE TABLE pick_stats (
    observation_id TEXT PRIMARY KEY REFERENCES round_cards(observation_id),
    team TEXT, team_pts INTEGER, opp_pts INTEGER,
    minutes_displayed INTEGER CHECK(minutes_displayed>=0),
    fgm INTEGER, fga INTEGER, three_pm INTEGER, three_pa INTEGER, ftm INTEGER, fta INTEGER,
    pick_source TEXT NOT NULL, result_source TEXT NOT NULL,
    CHECK(fgm BETWEEN 0 AND fga AND three_pm BETWEEN 0 AND three_pa
          AND three_pm<=fgm AND three_pa<=fga AND ftm BETWEEN 0 AND fta)
) WITHOUT ROWID;
CREATE VIEW review AS
WITH totals AS (
    SELECT run_id, round, count(winner_slot) listed,
           sum(pick_order IS NOT NULL OR p.observation_id IS NOT NULL) picks,
           count(slot) board_size FROM round_cards LEFT JOIN pick_stats p USING(observation_id)
           GROUP BY run_id,round
)
SELECT c.run_id,c.round,r.line,r.board,c.slot,c.pick_order,
       CASE WHEN c.pick_order IS NOT NULL OR p.observation_id IS NOT NULL THEN 1
            WHEN t.picks=CASE WHEN c.round=1 THEN 2 ELSE 1 END THEN 0 END AS picked,
       c.winner_slot,r.winner_count,c.player_id,c.player,c.era,c.card_ppg,
       c.app_defense,c.app_pace,c.app_minutes,c.points,
       CASE WHEN c.points > r.line THEN 'clear' WHEN c.points = r.line THEN 'push'
            WHEN c.points < r.line THEN 'miss'
            -- A winners panel can omit a successful pick. Never infer an
            -- individual score or outcome for a hidden selection.
            WHEN t.picks=CASE WHEN c.round=1 THEN 2 ELSE 1 END
                 AND c.pick_order IS NULL AND p.observation_id IS NULL
                 AND r.line!=CAST(r.line AS INTEGER) AND t.listed=r.winner_count
                 AND t.board_size=10 AND c.winner_slot IS NULL
                 THEN 'miss (by exclusion)' END AS outcome,
       c.game_date,c.game_id,g.phase,g.team,g.site,g.opponent,g.opponent_drtg,
       round(g.pace_est,3) AS pace_est,g.seconds,
       g.defense AS log_defense,g.pace AS log_pace,g.minutes AS log_minutes,
       c.result,c.observation_id,coalesce(c.source,r.source) AS source,
       p.minutes_displayed,round(g.seconds/60.0,2) AS minutes_played,
       p.team_pts,p.opp_pts,p.fgm,p.fga,p.three_pm,p.three_pa,p.ftm,p.fta,
       CASE WHEN c.app_pace IS NOT NULL AND c.app_defense IS NOT NULL AND c.app_minutes IS NOT NULL
            THEN 'complete' WHEN c.slot IS NULL THEN 'no_card' ELSE 'partial' END AS hint_status
FROM round_cards c JOIN rounds r USING(run_id,round) JOIN totals t USING(run_id,round)
LEFT JOIN pick_stats p ON c.observation_id=p.observation_id
LEFT JOIN games g ON g.player_id=c.player_id AND g.game_id=c.game_id;
"""


def number(value):
    if not value:
        return None
    n = float(value)
    if not isfinite(n) or n < 0:
        raise ValueError(f'Invalid value {value}')
    return n


def integer(value):
    return int(value) if value else None


def grade(value, allowed):
    label = 'Avg' if value == 'Med' and 'Avg' in allowed else value
    if label and label not in allowed:
        raise ValueError(f'Unknown hint {value}')
    return label or None


def record(db, rounds, cards, reveals, labels, norm):
    db.execute('PRAGMA foreign_keys=ON')
    db.executescript(SCHEMA)
    db.execute('CREATE UNIQUE INDEX by_date ON games(player_id,date)')
    names = {(norm(name), era): pid for pid, name, era in
             db.execute('SELECT DISTINCT player_id,player,era FROM games')}
    by_id = {(pid, era): name for pid, name, era in
             db.execute('SELECT DISTINCT player_id,player,era FROM games')}
    boards = defaultdict(dict)
    for c in cards:
        era = integer(c['start'])
        # A clipped card can show a name and PPG without its five-season window.
        # Keep the slot, but never select an era from PPG alone.
        pid = names[norm(c['name']), era] if era is not None else int(c['player_id'])
        if c.get('player_id') and pid != int(c['player_id']):
            raise ValueError(f"Wrong player ID for {c['name']}")
        board = boards[int(c['board'])]
        if pid in board:
            raise ValueError(f"Duplicate player on board {c['board']}")
        board[pid] = c
    groups = defaultdict(dict)
    for row in reveals:
        key = row['run_id'], int(row['round'])
        pid = int(row['player_id'])
        if not row['observation_id'] or not row['source'] or pid in groups[key]:
            raise ValueError(f"Duplicate or missing evidence for {key}, player {pid}")
        groups[key][pid] = row

    # Standalone board screenshots have no known result or link to another run.
    linked = {integer(r['board']) for r in rounds}
    for bid, board in boards.items():
        if bid not in linked:
            c = next(iter(board.values()))
            rounds = [*rounds, dict(run_id=f'board-{bid}', round=c['round'], line=c['line'],
                                    board=bid, winner_count='', source='inputs/cards.csv')]
    history = defaultdict(list)
    for r in rounds:
        run, n = key = r['run_id'], int(r['round'])
        line, bid, total = number(r['line']), integer(r['board']), integer(r['winner_count'])
        if not run or not r['source'] or (bid is not None and bid not in boards):
            raise ValueError(f'Invalid round {key}')
        db.execute('INSERT INTO rounds VALUES(?,?,?,?,?,?)', (run,n,line,bid,total,r['source']))
        board = boards.get(bid, {})
        shown = groups.pop(key, {})
        if len(board.keys() | shown.keys()) > 10:
            raise ValueError(f'Too many players for {key}')
        for pid in dict.fromkeys([*board, *shown]):
            c, obs = board.get(pid, {}), shown.get(pid, {})
            era = integer((obs or c)['start'])
            if c and (int(c['round']) != n or number(c['line']) != line or integer(c['start']) not in (None, era)):
                raise ValueError(f'Wrong board for {key}, player {pid}')
            hints = []
            for field, allowed in zip(('pace','defense','minutes'), labels):
                a, b = (grade(row.get(field), allowed) for row in (obs, c))
                if a and b and a != b:
                    raise ValueError(f'Conflicting {field} for {key}, player {pid}')
                hints.append(a or b)
            ppg = number(obs.get('card_ppg'))
            if c and ppg is not None and number(c['ppg']) not in (None, ppg):
                raise ValueError(f'Conflicting PPG for {key}, player {pid}')
            if ppg is None:
                ppg = number(c.get('ppg'))
            pts, day, opp = integer(obs.get('points')), obs.get('game_date') or None, obs.get('opponent') or None
            slot = integer(obs.get('winner_slot'))
            if slot is not None and (pts is None or pts <= line or (total is not None and slot > total)):
                raise ValueError(f'Invalid winner for {key}, player {pid}')
            if day:
                date.fromisoformat(day)
            match = db.execute("""SELECT game_id,points,opponent,pace,defense,minutes
                                  FROM games WHERE player_id=? AND era=? AND date=?""",
                               (pid,era,day)).fetchone() if day else None
            status = 'unresolved' if obs else 'board_only'
            gid = None
            if match and ((pts is not None and pts != match[1]) or (opp and opp != match[2])):
                status = 'conflict'
            elif match and pts is not None:
                gid = match[0]
                history[pid,era].append(gid)
                if any(a and a != b for a,b in zip(hints,match[3:])):
                    status = 'band_difference'
                else:
                    status = 'consistent' if all(hints) else 'verified_partial_hints' if any(hints) else 'verified_no_hints'
            pace, defense, minutes = hints
            # Compare normalized grades above, but preserve the label on the card.
            defense = c.get('defense') or obs.get('defense') or defense
            db.execute('INSERT INTO round_cards VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                       (run,n,pid,era,by_id[pid,era] if era is not None else c['name'],integer(c.get('slot')),obs.get('observation_id'),slot,
                        integer(obs.get('pick_order')),ppg,defense,pace,minutes,pts,day,opp,obs.get('source') or c.get('source'),gid,status))
        listed, clears = db.execute("""SELECT count(winner_slot),sum(points>?) FROM round_cards
                                      WHERE run_id=? AND round=?""", (line,run,n)).fetchone()
        if total is not None and (clears or 0) > total:
            raise ValueError(f'More clears than the winners screen for {key}')
    if groups:
        raise ValueError(f'Missing round metadata for {list(groups)}')
    db.commit()
    return history


def record_summaries(db, summaries):
    # A results ladder can give names without the lines or game dates.
    # Preserve display order separately from selection order and game reveals.
    with db:
        for row in summaries:
            run = row['run_id']
            won = int(row['rounds_won'])
            payout = number(row['payout_multiplier'])
            db.execute('INSERT INTO run_summaries VALUES(?,?,?,?,?,?,?)',
                       (run,row['observed_utc'],row['status'],won,int(row['rounds_available']),
                        payout,integer(row['points_scored'])))
            for n in range(1, int(row['rounds_available'])+1):
                shown = row.get(f'round_{n}_display')
                if not shown:
                    continue
                multiplier = number(row[f'round_{n}_multiplier'])
                if row['status']=='cashed_out' and n==won and multiplier!=payout:
                    raise ValueError(f'Cash-out multiplier mismatch for {run}')
                for slot, name in enumerate(shown.split(' / '), 1):
                    db.execute('INSERT INTO summary_picks VALUES(?,?,?,?,?)',
                               (run,n,slot,name.strip(),multiplier))


def export_reviews(db, write):
    rows = db.execute("""SELECT * FROM review ORDER BY run_id,round,coalesce(slot,winner_slot,11),player""")
    write('round_results', ' '.join(c[0] for c in rows.description),rows)
    rows = db.execute("""SELECT run_id,round,line,slot,player,era,card_ppg,
        app_minutes,app_defense AS app_opp_defense,app_pace,hint_status,
        picked,points,outcome,game_date,team,opponent,minutes_displayed,minutes_played,
        log_minutes,log_defense AS log_opp_defense,log_pace,opponent_drtg,pace_est,source
        FROM review WHERE run_id LIKE 'live-%' ORDER BY run_id,round,slot,player""")
    write('live_cards',' '.join(c[0] for c in rows.description),rows)
    rows = db.execute("""SELECT run_id,round,line,count(slot) AS cards_seen,
        count(CASE WHEN slot IS NOT NULL THEN app_minutes END) AS minutes_seen,
        count(CASE WHEN slot IS NOT NULL THEN app_defense END) AS defense_seen,
        count(CASE WHEN slot IS NOT NULL THEN app_pace END) AS pace_seen,
        sum(slot IS NOT NULL AND hint_status='complete') AS complete_cards,
        count(game_id) AS verified_games FROM review WHERE run_id LIKE 'live-%'
        GROUP BY run_id,round,line ORDER BY run_id,round""")
    write('hint_coverage',' '.join(c[0] for c in rows.description),rows)
    write('reveal_checks','observation_id player_id start result game_id seconds',db.execute("""
        SELECT observation_id,player_id,era,result,game_id,seconds
        FROM review WHERE observation_id IS NOT NULL ORDER BY run_id,round,winner_slot,player"""))
