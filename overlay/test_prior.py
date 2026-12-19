import unittest
from overlay.prior_defense import prior_ratings

class Prior(unittest.TestCase):
    def test_excludes_target_same_day_later_games_and_playoffs(self):
        def game(key,day,points,pace=100):
            return [key,day,'AAA','BBB',48,pace,None,None,[[1,points]],[[2,90]]]
        a=game('00201','2019-10-10',90)
        b=game('00202','2019-11-01',130)
        c=game('00203','2019-11-01',141)
        d=game('00204','2019-12-30',118)
        old,_=prior_ratings([d,c,b,a],2020)
        new,_=prior_ratings([a,game('00401','2019-10-11',159),
            game('00202',b[1],50,58),game('00203',c[1],60),game('00204',d[1],60)],2020)
        self.assertEqual(old[a[1]+'/BBB'],[None,0,None])
        self.assertEqual(old[b[1]+'/BBB'],['Elite',1,a[1]])
        self.assertEqual(old[b[1]+'/BBB'],new[b[1]+'/BBB'])
        self.assertEqual(old[d[1]+'/BBB'],['Weak',3,b[1]])
        self.assertNotEqual(old[d[1]+'/BBB'],new[d[1]+'/BBB'])
        with self.assertRaises(ValueError):prior_ratings([a,a],2020)

class Provenance(unittest.TestCase):
    def test_five_genuine_second_picks_have_winner_sheet_scores(self):
        import csv
        import sqlite3
        from contextlib import closing
        from overlay.prior_defense import ROOT
        with closing(sqlite3.connect((ROOT/'build/nba.sqlite').as_uri()+'?mode=ro',uri=True)) as db:
            db.row_factory=sqlite3.Row
            rows=db.execute('SELECT * FROM review WHERE picked=1 AND winner_slot IS NOT NULL').fetchall()
        self.assertEqual(len(rows),5)
        for row in rows:
            def found(suffix):
                with (ROOT/'inputs/sessions'/(row['run_id']+suffix+'.csv')).open() as f:
                    return [r for r in csv.DictReader(f) if r['board']==str(row['board']) and r['slot']==str(row['slot'])]
            card,=found('')
            winner,=found('-winners')
            self.assertEqual(found('-results'),[])
            self.assertEqual((int(card['pick_order']),row['pick_order']),(2,2))
            for k in ['player','points','game_date','winner_slot']:
                self.assertEqual(card[k],winner[k])
                self.assertEqual(winner[k],str(row[k]))
            self.assertEqual(winner['result_source'],row['source'])
