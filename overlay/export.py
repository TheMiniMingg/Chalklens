"""Package the local dashboard. Read the existing logs and sample definitions without changing them."""
import csv
import hashlib
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
OUT = ROOT / 'build'
sys.path.insert(0, str(ROOT))
import research
import era_points
from overlay import history, true_minutes
import subprocess
from zipfile import ZipFile


def records(filename):
    with filename.open(encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


def export():
    # Build only the scoring tables. Session reviews can be unfinished while
    # the overlay is being used, and cannot serve as inputs to an estimate.
    OUT.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=OUT) as tmp:
        previous = research.OUT
        research.OUT = Path(tmp)
        source = research.OUT / 'overlay.sqlite'
        db = sqlite3.connect(source)
        try:
            research.build(db)
        finally:
            db.close()
            research.OUT = previous
        source.replace(OUT / 'overlay.sqlite')
    db = sqlite3.connect((OUT / 'overlay.sqlite').as_uri() + '?mode=ro', uri=True)
    directory = {}
    for row in db.execute("""
            SELECT g.player_id,g.player,g.era,g.date,g.team,g.opponent,g.site,g.points,
                g.seconds,g.pace_est,g.opponent_drtg,
                g.pace,g.defense,g.minutes,g.phase,g.season_end,
                r.game_id IS NOT NULL,f.game_id IS NOT NULL,s.game_id IS NOT NULL,
                g.fgm,g.fga,g.three_pm,g.three_pa,g.ftm,g.fta
            FROM games g
            LEFT JOIN research r USING (game_id,player_id)
            LEFT JOIN finishers f USING (game_id,player_id)
            LEFT JOIN six_minute s USING (game_id,player_id)
            ORDER BY g.player,g.era,g.date DESC"""):
        pid, player, era, *game = row
        assert era < game[12] <= era + 5, 'Game outside roster era'
        entry = directory.setdefault((pid, era), dict(id=pid, name=player, era=era, games=[]))
        entry['games'].append(game)
    sources = list(db.execute("SELECT * FROM shooting_sources ORDER BY season_end"))
    tracked = {(gid, pid): (date, seconds) for gid, pid, date, seconds in
               db.execute('SELECT game_id,player_id,date,seconds FROM games WHERE era=2000')}
    points = era_points.payload(db)
    (OUT / 'era-points.json').write_text(points)
    db.close()
    names = {}
    for (pid, era), player in directory.items():
        names.setdefault((research.norm(player['name']), era), []).append(pid)
    boards = {}
    for c in records(ROOT / 'inputs/cards.csv'):
        era = int(c['start'])
        pid, = names[research.norm(c['name']), era]
        board = boards.setdefault(c['board'], dict(line=float(c['line']), cards=[]))
        assert board['line'] == float(c['line']) and int(c['slot']) == len(board['cards']) + 1
        board['cards'].append(dict(pid=pid, era=era, name=directory[pid, era]['name'],
                                   ppg=float(c['ppg']) if c['ppg'] else None, pace=c['pace'], minutes=c['minutes'],
                                   defense='Avg' if c['defense'] == 'Med' else c['defense']))
    thresholds = {int(row['start']): {key: float(value) for key, value in row.items() if key != 'start'}
                  for row in records(ROOT / 'inputs/nba_bands.csv')}
    assert all(era in thresholds for _, era in directory)
    # A full checkout can also resolve eras outside the published average
    # band. Never publish names the app cannot load in a shallow checkout.
    # A slow Git read must never truncate the previous usable archive.
    with TemporaryDirectory(dir=OUT) as tmp:
        staged = Path(tmp) / 'league.zip'
        try:
            with ZipFile(staged, 'w') as package:
                league = history.census(ROOT, package)
        except subprocess.CalledProcessError:
            print("Full archive unavailable. Only embedded histories will be searchable.", file=sys.stderr)
            league = []
            with ZipFile(staged, 'w'):
                pass
        staged.replace(OUT / 'league.zip')
    index = [p for p in league if (p['id'],p['era']) not in directory]
    print("Lens player eras",len(directory),"embedded +",len(index),"on demand")
    reviews = [{key: r[key] for key in ('player_id', 'date', 'status')}
               for r in records(ROOT / 'inputs/reviews.csv')]
    (OUT / 'history-index.json').write_text(json.dumps(
        dict(players=index, thresholds=thresholds, reviews=reviews,
             defense=json.loads((ROOT / 'inputs/season_defense.json').read_text())), separators=(',', ':')))
    # NBA.com season ratings replace our own for 2020-25 when Lens loads. The
    # game rows above keep our values.
    official = json.loads((ROOT / 'inputs/season_defense_nba_2020.json').read_text())
    # The same for true playing time in 2000-05.
    minutes = true_minutes.resolve(true_minutes.supplied(ROOT),
                                   true_minutes.stored(ROOT) if league else tracked, complete=bool(league))
    data = dict(shootingSources=sources, roster=list(directory.values()), boards=boards, thresholds=thresholds,
                nbaDefense=official, trueMinutes=minutes,
                candidates=[dict(id=p['id'], era=p['era'], name=p['name']) for p in index])
    payload = json.dumps(data, separators=(',', ':')).replace('<', r'\u003c')
    (OUT / 'overlay-data.json').write_text(payload)
    template = (HERE / 'panel.html').read_text()
    for name in ('panel.css', 'model.cjs', 'ladder.cjs', 'realistic.cjs', 'journal.cjs', 'scenario.js','review.js','runs.js', 'book.js', 'panel.js'):
        template = template.replace('%%' + name + '%%', (HERE / name).read_text())
    # Keep manual evaluations completely outside the JSCore scoring payload.
    ledger = json.loads((ROOT/'history/offers.json').read_text())
    ledger['model'] = hashlib.sha256((HERE/'model.cjs').read_bytes()).hexdigest()
    ledger['data'] = hashlib.sha256(payload.encode()).hexdigest()
    ledger['archive'] = hashlib.sha256((OUT/'league.zip').read_bytes()).hexdigest()
    encoded = json.dumps(ledger, separators=(',', ':')).replace('<', r'\u003c')
    (OUT/'evaluations.json').write_text(encoded)
    template = template.replace('%%EVALUATIONS%%', encoded)
    (OUT / 'ChalkLens.html').write_text(template.replace('%%DATA%%', payload).replace('%%ERA_POINTS%%', points))


if __name__ == '__main__':
    export()
