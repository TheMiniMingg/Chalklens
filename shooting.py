"""Validate the pinned roster-only supplement before an offline rebuild."""
import gzip
import hashlib
import json

SOURCE = ('https://raw.githubusercontent.com/sportsdataverse/hoopR-nba-stats-data/'
          '1a1c543ec7270ddf8965ccb2e63cb50f776a29a4/nba_stats/player_boxscores/parquet/')


def load_shooting(root, db):
    path = root / 'history/shooting.json.gz'
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != path.with_suffix('.gz.sha256').read_text().strip():
        raise ValueError('Shooting snapshot checksum mismatch')
    hashes = json.loads((root / 'inputs/sources.json').read_text())
    db.execute('CREATE TABLE shooting_sources(season_end INTEGER PRIMARY KEY, url TEXT, git_blob TEXT, snapshot_sha256 TEXT)')
    rows = {}
    for season in json.loads(gzip.decompress(data)):
        year = season['year']
        name = f'player_boxscores_{year}.parquet'
        if season['file'] != name or season['blob'] != hashes[name]:
            raise ValueError(f'Wrong shooting source for {year}')
        db.execute('INSERT INTO shooting_sources VALUES (?,?,?,?)', (year, SOURCE + name, hashes[name], digest))
        for gid, pid, shots in season['rows']:
            key = year, gid, pid
            if key in rows:
                raise ValueError(f'Duplicate shooting row {key}')
            rows[key] = shots
    if [r[0] for r in db.execute('SELECT season_end FROM shooting_sources ORDER BY 1')] != list(range(2001, 2026)):
        raise ValueError('Incomplete shooting sources')
    return rows


def counts(shots, points, key):
    if shots is None:
        return [None]*6
    if len(shots) == 6 and all(type(x) is int and x >= 0 for x in shots):
        m, a, t, b, f, c = shots
        if t <= b and 0 <= m-t <= a-b and f <= c and 2*m+t+f == points:
            return shots
    raise ValueError(f'Invalid shooting line {key}')
