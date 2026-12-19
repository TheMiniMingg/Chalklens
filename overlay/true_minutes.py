"""True playing time for 2000-05 games whose box scores kept whole minutes only.

The input lists seconds rebuilt from NBA.com play-by-play, by game and player,
for the rows where that changes the Minutes band by a minute or less. Jeff
Foster's 38:33 on 2004-12-17 is Basketball-Reference's, as the play-by-play
misses one of his substitutions. Casey Jacobsen's 28:00 on 2005-02-13 is the one
bigger change, confirmed by his team's total. Nothing stored is rewritten:
Lens swaps in these seconds when it loads (USE_TRUE_MINUTES_2000_05 in model.cjs).

A change of more than a minute is not rounding, so those games keep their box
score. Their rebuilt seconds are in OVER, which nothing but the tests reads.
"""
from overlay import history

LIST = 'inputs/minutes_overlay_2000_05.txt'
OVER = 'inputs/minutes_overlay_2000_05_over60.txt'
MOST = 60  # seconds
CONFIRMED = ('0020400752', 2418)  # Jacobsen: his team had 5:43 over 240 as stored


def supplied(root, name=LIST):
    rows = {}
    text = (root / name).read_text().strip()
    for game in text.split(';'):
        gid, players = game.split(':')
        for player in players.split(','):
            pid, seconds = map(int, player.split('='))
            if (gid, pid) in rows or len(gid) != 10 or not 0 < seconds < 4000:
                raise ValueError(f'Invalid minutes row {gid}:{player}')
            rows[gid, pid] = seconds
    return rows


def stored(root, years=range(2001, 2006)):
    """Every appearance in the league archive: date and stored seconds."""
    return {(gid, pid): (date, seconds) for year in years
            for gid, date, *_, home, away in history.season(root, year)
            for side in (home, away) for pid, _, seconds, _ in side}


def resolve(rows, games, complete=True):
    """By player and date, the stored seconds to look for and the true ones."""
    found = {}
    for key, seconds in rows.items():
        if key not in games:
            if complete:
                raise ValueError(f'No stored game for {key}')
            continue
        date, before = games[key]
        if abs(seconds - before) > MOST and key != CONFIRMED:
            raise ValueError(f'Unexpected change of {seconds - before} s for {key}')
        dates = found.setdefault(str(key[1]), {})
        if date in dates:
            raise ValueError(f'Two games on {date} for player {key[1]}')
        dates[date] = [before, seconds]
    return found
