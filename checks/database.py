"""Build the offline NBA database, preserving the exact build 21 game logs and saved rounds."""
import csv
from pathlib import Path
import sqlite3
import sys
import tempfile
sys.path.insert(0,str(Path.cwd()))
import research
import era_points

out = Path('build')
with tempfile.TemporaryDirectory(dir=out) as work:
    research.OUT = Path(work)
    path = research.OUT/'nba.sqlite'
    db = sqlite3.connect(path)
    research.build(db)
    assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
    for table in ('era_points','points_coverage'):
        result = db.execute('SELECT * FROM '+table+' ORDER BY 1,3')
        with Path('checks',table+'.csv').open('w',newline='') as f:
            writer = csv.writer(f,lineterminator='\n')
            writer.writerow([c[0] for c in result.description])
            writer.writerows(result)
    points = era_points.payload(db)
    db.close()
    path.replace(out/'nba.sqlite')
(out/'era-points.json').write_text(points)
base = Path('../ChalkLens-1.13.3')
previous = (base/'build/ChalkLens.app/Contents/Resources/Chalkboard.html').read_text()
ledger = previous.split('id=review>')[1].split('</script>')[0]
logs = previous.split("atob('")[1].split("')")[0]
def fill(path):
    return path.read_text().replace('PAYLOAD_HERE',logs).replace('REVIEW_HERE',ledger)
assert previous == fill(base/'explorer.html')
page = fill(Path('explorer.html'))
assert page.count('ERA_POINTS_HERE') == 1
(out/'Chalkboard.html').write_text(page.replace('ERA_POINTS_HERE',points))
