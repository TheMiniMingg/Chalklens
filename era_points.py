"""Descriptive NBA regular-season scoring by player ID and five-season era.

Consume the same sealed 25-season league snapshot as on-demand lookup.
Roster-only, matched, filtered and dated rows are never substitutes.
"""
from collections import defaultdict, Counter
import gzip
import hashlib
import json
import math
from zipfile import ZipFile

LEAGUE_SHA256 = 'eeb2dd30b7cd2d4129b27037dd8d7524d1061a9c85fdd65d807c5267bd926d41'


def era_for(end):
    if type(end) is not int or not 2001 <= end <= 2025:
        raise ValueError('Outside the season archive')
    return (end - 1) // 5 * 5


def describe(scores):
    if not scores or any(type(x) is not int or x < 0 for x in scores):
        return None, None, None
    n, total = len(scores), sum(scores)
    # Integer sums preserve scoreless games and avoid rounding the mean.
    sd = math.sqrt((n * sum(x*x for x in scores) - total*total) / (n*(n-1))) if n > 1 else None
    return max(scores), min(scores), sd


# Staged audit 578c558e…4eb3f, exceptions.csv + external.csv. The raw
# snapshot stays intact for scoring. Only the descriptive sample is adjusted.
DNP_CONFLICTS = {('0020400396', 922): ('2004-12-27',2520),
                 ('0042100105', 202693): ('2022-04-26',0)}


def build(root, db):
    path = root / 'history/league.zip'
    if hashlib.sha256(path.read_bytes()).hexdigest() != LEAGUE_SHA256:
        raise ValueError('Unverified league snapshot')
    tree = {s.split()[3]: s.split()[2] for s in (root/'history/league-tree.txt').read_text().splitlines()}
    tracked = {(pid, gid): (year, score) for pid, gid, year, score in
               db.execute("SELECT player_id,game_id,season_end,points FROM games WHERE phase='RS'")}
    names = {(p['player_id'], p['era']): p['name'] for p in json.loads((root/'inputs/roster.json').read_text())}
    roster = set(names)
    po, withheld, po_conflicts, zero_clocks = Counter(), Counter(), Counter(), Counter()
    conflicts = dict(DNP_CONFLICTS)
    scores, counts = defaultdict(list), defaultdict(lambda: [0]*5)
    db.execute("""CREATE TABLE points_coverage(season_end INTEGER PRIMARY KEY, games INTEGER,
               appearances INTEGER, scoreless INTEGER, zero_clock INTEGER, unscored_schedule_ids TEXT,
               git_blob TEXT, excluded_rs INTEGER, excluded_po INTEGER)""")
    with ZipFile(path) as z:
        if sorted(z.namelist()) != [f'{y}.json.gz' for y in range(2001, 2026)]:
            raise ValueError('Incomplete or duplicate league seasons')
        for year in range(2001, 2026):
            era = era_for(year)
            name = f'{year}.json.gz'
            blob = z.read(name)
            oid = hashlib.sha1(f'blob {len(blob)}\0'.encode() + blob).hexdigest()
            if tree[name] != oid:
                raise ValueError('Wrong season blob')
            d = json.loads(gzip.decompress(blob))
            if d['year'] != year or any(reason != 'unscored schedule row' for _, reason in d['issues']):
                raise ValueError('Inconsistent season or box scores')
            seen = set()
            n = scoreless = zero = excluded = excluded_po = 0
            for game in d['games']:
                gid = game[0]
                regular = gid[:3] == '002'
                if gid[:3] not in ('002','004') or int(gid[3:5]) + 2001 != year or gid in seen:
                    raise ValueError(f'Invalid season, phase or duplicate game {gid}')
                seen.add(gid)
                ids = set()
                for side in game[-2:]:
                    for pid, pts, seconds, _ in side:
                        key = pid, era
                        if pid in ids or type(pts) is not int or pts < 0:
                            raise ValueError(f'Invalid points or duplicate appearance {pid} {gid}')
                        ids.add(pid)
                        conflict = conflicts.pop((gid,pid), None)
                        if conflict and (conflict != (game[1], seconds) or pts != 0):
                            raise ValueError('DNP flag no longer matches source row')
                        names.setdefault(key, d['names'][str(pid)])
                        if not regular:
                            po[key] += 1
                            if conflict:
                                excluded_po += 1
                                po_conflicts[key] += 1
                            continue
                        if key in roster and tracked.pop((pid,gid), None) != (year,pts):
                            raise ValueError('Tracked log disagrees with league snapshot')
                        n += 1
                        scoreless += pts == 0
                        zero += seconds == 0
                        if conflict:
                            excluded += 1
                            withheld[key] += 1
                            continue
                        zero_clocks[key] += seconds == 0
                        scores[key].append(pts)
                        counts[key][year-era-1] += 1
            db.execute('INSERT INTO points_coverage VALUES (?,?,?,?,?,?,?,?,?)',
                       (year,sum(g.startswith('002') for g in seen),n,scoreless,zero,' '.join(x[0] for x in d['issues']),oid,excluded,excluded_po))
    if conflicts or tracked or not roster.issubset(scores):
        raise ValueError('Unreconciled tracked log')
    db.execute("""CREATE TABLE era_points(player_id INTEGER, player TEXT, era INTEGER, games INTEGER,
               total_points INTEGER, high INTEGER, low INTEGER, sample_sd REAL,
               year1 INTEGER, year2 INTEGER, year3 INTEGER, year4 INTEGER, year5 INTEGER,
               zero_clock INTEGER, excluded_rs INTEGER, excluded_po INTEGER, playoff_rows INTEGER,
               PRIMARY KEY(player_id,era)) WITHOUT ROWID""")
    for key in sorted(names):
        pid, era = key
        v = scores[key]
        db.execute('INSERT INTO era_points VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                   (pid,names[key],era,len(v),sum(v) if v else None,*describe(v),*counts[key],
                    zero_clocks[key],withheld[key],po_conflicts[key],po[key]))


def payload(db):
    rows = db.execute('SELECT * FROM era_points ORDER BY player_id,era').fetchall()
    return json.dumps(rows, separators=(',', ':'), allow_nan=False).replace('<', r'\u003c')
