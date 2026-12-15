import sqlite3,unittest
from research import OUT, BANDS, LABELS, bands, line_stats, summary

class History(unittest.TestCase):
    def test_cutoffs(self):
        for era,c in BANDS.items():
            for j in (0,1):
                self.assertEqual(bands(era,c[j],c[j+2],60*c[j+4]),tuple(x[j+1] for x in LABELS))
                self.assertEqual(bands(era,c[j]-.01,c[j+2]-.01,60*c[j+4]-1),tuple(x[j] for x in LABELS))
    def test_lines(self):
        self.assertEqual(line_stats([17,18,19,20],18),[2,1,1,50])
        self.assertEqual(line_stats([],17.5),[0,0,0,None])
        self.assertIsNone(summary([5])[3])
        self.assertEqual(summary([1,2,3])[3],1)
    def test_snapshot(self):
        db=sqlite3.connect((OUT/'nba.sqlite').as_uri()+'?mode=ro',uri=True)
        def one(sql):return db.execute(sql).fetchone()
        self.assertEqual(one('pragma quick_check'),('ok',))
        self.assertEqual(one('select count(*),count(distinct game_id),count(distinct player_id) from games'),(9376,8014,26))
        self.assertEqual(one('select count(*) from research where seconds<=0 or status like "%exit"'),(0,))
        self.assertEqual(one('select count(*) from games where pace is null or defense is null or minutes is null or seconds>60*game_length'),(0,))
        cond=" where player_id=1628983 and era=2020 and phase='RS'"
        self.assertEqual(one('select count(*),sum(points>17.5) from games'+cond),(310,283))
        self.assertEqual(one('select count(*),sum(points>17.5) from research'+cond),(309,283))
        self.assertEqual(one("select count(*),sum(points>17.5) from games"+cond+" and minutes='High'"),(160,155))
        self.assertEqual(one("select count(*),sum(points) from games where player_id=977 and phase='RS' and era=2000"),(361,9794))
        self.assertEqual(one("select count(*) from games where player like '%Flagg%'"),(0,))
        self.assertEqual(one('select count(*) from (select distinct player_id,era from games)'),(27,))
        db.close()
