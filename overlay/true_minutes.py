"""True playing time for 2000-05 games whose box scores kept whole minutes only.

LIST holds seconds rebuilt from NBA.com play-by-play, by game and player, for
the rows where that changes the Minutes band by a minute or less. OVER holds the
rows rebuilt the same way where the change is bigger. Jeff Foster's 38:33 on
2004-12-17 is Basketball-Reference's, as the play-by-play misses one of his
substitutions. Nothing stored is rewritten: Lens swaps in these seconds when it
loads (USE_TRUE_MINUTES_2000_05 in model.cjs).

1.14.0-1.14.2 kept every OVER row at its box score. The 1.14.1 Minutes audit
and its independent review found the game uses exact playing time (275 of 275
revealed games) and Basketball-Reference agreed with the play-by-play on every
OVER row checked, so 1.14.3 swaps in OVER rows up to MOST (two minutes) too:
149 more games. Of the two rows beyond that, Richard Hamilton's 40:09 on
2005-03-03 is confirmed by Basketball-Reference. The other (123 s), Damon Jones
on 2005-02-09, kept its box score until the 1.14.3 audit found Basketball-
Reference's 34:05 for it (play-by-play 34:03); 1.14.4 uses that. Zydrunas
Ilgauskas on 2004-03-27 is on neither list: his play-by-play loses a quarter,
and his box score's 44:00 is right.

MORE (1.14.5) holds 67 rows that the lists above left on their box score, all
within MOST: the 1.14.3 Minutes audit rebuilt them from the same NBA.com
play-by-play in team-games whose substitutions add up exactly (five players
on court all game), where the earlier rebuild's stricter check had passed
over them. Basketball-Reference agreed within a second on the 7 it checked
(audits/1143-minutes-fix, data/followup_68_band_flips.csv).
"""
from overlay import history

LIST = 'inputs/minutes_overlay_2000_05.txt'
OVER = 'inputs/minutes_overlay_2000_05_over60.txt'
MORE = 'inputs/minutes_overlay_2000_05_more.txt'  # 1.14.5
MOST = 120  # seconds (60 until 1.14.2)
# Bigger changes confirmed by a second source, and the seconds Lens uses for them.
CONFIRMED = {
    ('0020400752', 2418): 1680,  # Jacobsen 28:00: his team had 5:43 over 240 as stored
    ('0020400853', 1888): 2409,  # Hamilton 40:09 (Basketball-Reference; play-by-play 40:10)
    ('0020400723', 1800): 2045,  # Damon Jones 34:05 (Basketball-Reference; play-by-play 34:03), 1.14.4
}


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


def swapped(root, games):
    """The rows Lens swaps in: all of LIST and MORE, and the OVER rows within
    MOST of the stored seconds or confirmed. An OVER row with no stored game is
    passed on, so resolve() decides whether that is an error. resolve() also
    refuses a MORE row beyond MOST."""
    rows = supplied(root)
    over = supplied(root, OVER)
    for key, seconds in over.items():
        if key in rows:
            raise ValueError(f'Minutes row {key} is in both lists')
        if key in CONFIRMED:
            rows[key] = CONFIRMED[key]
        elif key not in games or abs(seconds - games[key][1]) <= MOST:
            rows[key] = seconds
    for key, seconds in supplied(root, MORE).items():
        if key in rows or key in over:
            raise ValueError(f'Minutes row {key} is in two lists')
        rows[key] = seconds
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
        if abs(seconds - before) > MOST and key not in CONFIRMED:
            raise ValueError(f'Unexpected change of {seconds - before} s for {key}')
        dates = found.setdefault(str(key[1]), {})
        if date in dates:
            raise ValueError(f'Two games on {date} for player {key[1]}')
        dates[date] = [before, seconds]
    return found
