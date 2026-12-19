"""Offline cross-checks for the research store, archived evidence and exports."""
import base64
import csv
import gzip
import hashlib
import re
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from research import OUT, ROOT, rebuild, review_index


class Audit(unittest.TestCase):
    def test_failed_build_keeps_previous_database_and_reports(self):
        with tempfile.TemporaryDirectory() as folder:
            out=Path(folder)
            for file in ['nba.sqlite','audit.csv']:
                (out/file).write_bytes(b'old')
            def fail(db):
                import research
                research.write('audit','col',[['new']])
                raise ValueError('bad input')
            with patch('research.OUT',out), patch('research.build',fail):
                with self.assertRaisesRegex(ValueError,'bad input'):
                    rebuild()
            self.assertEqual({p.name:p.read_bytes() for p in out.iterdir()},
                             {'nba.sqlite':b'old','audit.csv':b'old'})

    def test_review_ambiguities(self):
        row=dict(player_id='42',date='2021-01-10',status='injury_exit',evidence='source')
        for rows in [[row,row],[dict(row,evidence=' ')],[dict(row,status='other')]]:
            with self.assertRaises(ValueError):
                review_index(rows)

    def test_every_overlay_game_matches_the_research_database(self):
        if not (OUT/'overlay-data.json').exists():
            from overlay.export import export
            export()
        raw=json.loads((OUT/'overlay-data.json').read_text())
        db=sqlite3.connect((OUT/'nba.sqlite').as_uri()+'?mode=ro',uri=True)
        self.addCleanup(db.close)
        keys={(p['id'],p['era']) for p in raw['roster']}
        self.assertEqual(keys,set(db.execute('SELECT DISTINCT player_id,era FROM games')))
        self.assertEqual(len(keys),len(raw['roster']))
        self.assertTrue(keys.isdisjoint((p['id'],p['era']) for p in raw['candidates']))
        for p in raw['roster']:
            rows=db.execute("""SELECT date,team,opponent,site,points,seconds,pace_est,opponent_drtg,
                pace,defense,minutes,phase,season_end,
                seconds>0 AND status NOT IN ('injury_exit','other_exit'),
                status IN ('confirmed_complete','closing_lineup'), phase='RS' AND seconds>=360, fgm, fga, three_pm, three_pa, ftm, fta
                FROM games WHERE player_id=? AND era=? AND player=? ORDER BY date DESC""",
                (p['id'],p['era'],p['name']))
            self.assertEqual(p['games'],[list(r) for r in rows],p['name'])

    def test_explorer_export(self):
        html=(OUT/'Chalkboard.html').read_text()
        encoded=re.search(r"atob\('([A-Za-z0-9+/=]+)'\)",html)
        self.assertIsNotNone(encoded)
        entries=json.loads(gzip.decompress(base64.b64decode(encoded[1],validate=True)))
        db=sqlite3.connect((OUT/'nba.sqlite').as_uri()+'?mode=ro',uri=True)
        self.addCleanup(db.close)
        self.assertEqual(len(entries),db.execute('SELECT count(*) FROM (SELECT DISTINCT player_id,era FROM games)').fetchone()[0])
        for pid,name,era,n,ppg,_,rows in entries:
            regular=[r[3] for r in rows if r[11][2]=='2']
            self.assertEqual(n,len(regular))
            self.assertEqual(ppg,round(sum(regular)/n,4))
            self.assertEqual(len(rows),db.execute('SELECT count(*) FROM games WHERE player_id=? AND era=? AND player=?',
                                                  (pid,era,name)).fetchone()[0])
            if pid==1628983 and era==2020:
                self.assertEqual((n,sum(points>17.5 for points in regular)),(310,283))

    def test_saved_reports_and_cli(self):
        for report in ('audit.csv','coverage.csv','card_audit.csv','scorers.csv'):
            self.assertEqual((OUT/report).read_text(),(ROOT/'reports'/report).read_text(),report)
        command=[sys.executable,str(ROOT/'query.py'),'--player','1628983','--era','2020']
        actual=subprocess.check_output(command+['--split','hints'],text=True)
        self.assertEqual(actual,(ROOT/'reports/shai_2020_2025.csv').read_text())
        for args in [['--line','nan'],['--phase','PO','--sample','six_minute']]:
            result=subprocess.run(command+args,capture_output=True)
            self.assertEqual(result.returncode,2)

    def test_local_recording_manifest(self):
        with (ROOT/'inputs/sessions/playtest-20261215-recordings.csv').open() as source:
            records=list(csv.DictReader(source))
        files=[ROOT/'recordings'/r['recording'] for r in records]
        if not any(path.exists() for path in files):
            self.skipTest('Original recordings only exist on the recording Mac')
        for path,row in zip(files,records):
            self.assertEqual(path.stat().st_size,int(row['bytes']))
            digest=hashlib.sha256()
            with path.open('rb') as stream:
                for chunk in iter(lambda:stream.read(1024*1024),b''):
                    digest.update(chunk)
            self.assertEqual(digest.hexdigest(),row['sha256'])

class Shooting(unittest.TestCase):
    def test_sources_and_coverage(self):
        import shooting
        db=sqlite3.connect((OUT/'nba.sqlite').as_uri()+'?mode=ro',uri=True)
        self.addCleanup(db.close)
        manifest=json.loads((ROOT/'inputs/sources.json').read_text())
        meta=db.execute('SELECT * FROM shooting_sources ORDER BY 1').fetchall()
        self.assertEqual(json.loads((OUT/'overlay-data.json').read_text())['shootingSources'],list(map(list,meta)))
        self.assertEqual(len(meta),25)
        digest=hashlib.sha256((ROOT/'history/shooting.json.gz').read_bytes()).hexdigest()
        for year,url,blob,sha in meta:
            file=f'player_boxscores_{year}.parquet'
            self.assertEqual((url,blob,sha),(shooting.SOURCE+file,manifest[file],digest))
        self.assertEqual(db.execute("""SELECT count(*),count(fga),sum(fga=0),sum(three_pa=0),sum(fta=0),
            sum(2*fgm+three_pm+ftm<>points) FROM games""").fetchone(),(90868,90868,130,15881,11918,0))
        self.assertEqual(db.execute("""SELECT count(*),sum(g.fgm!=r.fgm OR g.fga!=r.fga OR
            g.three_pm!=r.three_pm OR g.three_pa!=r.three_pa OR g.ftm!=r.ftm OR g.fta!=r.fta)
            FROM review r JOIN games g USING(player_id,game_id) WHERE r.fgm IS NOT NULL""").fetchone(),(112,0))
        self.assertEqual(db.execute("""SELECT games,covered,fgm,fga,three_pm,three_pa,ftm,fta
            FROM era_shooting WHERE player='LaMarcus Aldridge' AND era=2010 AND phase='RS'""").fetchone(),
            (350,350,3139,6514,48,168,1458,1788))

    def test_bad_or_missing_counts(self):
        from shooting import counts
        self.assertEqual(counts(None,0,'missing'),[None]*6)
        self.assertEqual(counts([0]*6,0,'zero'),[0]*6)
        for bad in [[1,0,0,0,0,0],[1,1,0,1,0,0],[0,1,1,1,0,0],[None]*6,
                    [0,0,0,0,2,1],[0,0,0,0,-1,1],[1,1,0,0,0,0]]:
            with self.assertRaises(ValueError):
                counts(bad,0,'test')
