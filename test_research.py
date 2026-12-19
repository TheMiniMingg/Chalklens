import gzip,json,sqlite3,unittest
from research import OUT, ROOT, BANDS, LABELS, bands, line_stats, summary, read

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
        with gzip.open(ROOT/'history/roster.json.gz') as f:
            seasons=json.load(f)
        roster={(r['player_id'],r['era']) for r in json.loads((ROOT/'inputs/roster.json').read_text())}
        total=sum(s['counts']['played'] for s in seasons)
        games={g[0] for s in seasons for g in s['games']}
        self.assertEqual(one('select count(*),count(distinct game_id),count(distinct player_id) from games'),
                         (total,len(games),len({pid for pid,_ in roster})))
        self.assertEqual(one('select count(*) from research where seconds<=0 or status like "%exit"'),(0,))
        self.assertEqual(one('select count(*) from games where pace is null or defense is null or minutes is null or seconds>60*game_length'),(0,))
        cond=" where player_id=1628983 and era=2020 and phase='RS'"
        self.assertEqual(one('select count(*),sum(points>17.5) from games'+cond),(310,283))
        self.assertEqual(one('select count(*),sum(points>17.5) from research'+cond),(309,283))
        self.assertEqual(one("select count(*),sum(points>17.5) from games"+cond+" and minutes='High'"),(160,155))
        self.assertEqual(one("select count(*),sum(points) from games where player_id=977 and phase='RS' and era=2000"),(361,9794))
        self.assertEqual(one("select count(*) from games where player like '%Flagg%'"),(0,))
        self.assertEqual(set(db.execute('select distinct player_id,era from games')),roster)
        db.close()

    def test_hints_and_minutes(self):
        db=sqlite3.connect((OUT/'nba.sqlite').as_uri()+'?mode=ro',uri=True)
        self.addCleanup(db.close)
        for card in read('session_cards'):
            hints=tuple(card[k] or None for k in ('minutes','defense','pace'))
            actual=db.execute("""select app_minutes,app_defense,app_pace from review
                                 where board=? and slot=?""",(card['board'],card['slot'])).fetchone()
            self.assertEqual(actual,hints,card)
        for bid in (6,8,9,11,12):
            self.assertEqual(db.execute("""select count(*) from review
                        where board=? and hint_status='complete'""",(bid,)).fetchone(),(10,))
        self.assertEqual(db.execute("""select app_minutes,app_defense,app_pace,minutes_displayed,
            seconds,points from review where board=11 and picked=1""").fetchone(),
            ('High','Weak','Slow',37,2215,32))
        self.assertEqual(db.execute("""select app_minutes,app_defense,app_pace,minutes_displayed,
            minutes_played from review where run_id='live-20261215-0720' and round=2""").fetchone(),
            (None,None,None,None,39.0))

    def test_cashout_summary(self):
        db=sqlite3.connect((OUT/'nba.sqlite').as_uri()+'?mode=ro',uri=True)
        self.addCleanup(db.close)
        run=('live-20261215-0646',)
        self.assertEqual(db.execute("""select status,rounds_won,rounds_available,payout_multiplier,
            points_scored from run_summaries where run_id=?""",run).fetchall(),
            [('cashed_out',3,8,3.25,147)])
        self.assertEqual(db.execute("""select round,display_name,multiplier from summary_picks
            where run_id=? order by round,display_slot""",run).fetchall(),
            [(1,'Stoudemire',1.25),(1,'Powell',1.25),(2,'S. Curry',2),(3,'J. Tatum',3.25)])
        self.assertEqual(db.execute("""select round,points from review
            where run_id=? and picked=1""",run).fetchall(),[(3,33)])

    def test_recorded_cards(self):
        db=sqlite3.connect((OUT/'nba.sqlite').as_uri()+'?mode=ro',uri=True)
        self.addCleanup(db.close)
        self.assertEqual(db.execute('pragma foreign_key_check').fetchall(), [])
        rows=db.execute("""select slot,player,card_ppg,era,picked,points,outcome,game_id
                           from review where run_id='live-20261215-0646' and round=3
                           order by slot""").fetchall()
        self.assertEqual(rows,[
            (1,'LaMarcus Aldridge',22.3,2010,0,None,None,None),
            (2,'Kyle Lowry',18.6,2015,0,None,None,None),
            (3,'Jayson Tatum',27.4,2020,1,33,'clear','0022400307'),
            (4,'Stephon Marbury',21.6,None,0,None,None,None)])
        self.assertEqual(db.execute("""select count(slot),count(card_ppg) from review
                                      where board=4 and slot is not null""").fetchone(),(4,2))

class LensAudit(unittest.TestCase):
    def test_real_card_and_revealed_hints(self):
        db=sqlite3.connect((OUT/'nba.sqlite').as_uri()+'?mode=ro',uri=True)
        self.addCleanup(db.close)
        base=" FROM games WHERE player_id=203081 AND season_end BETWEEN 2016 AND 2020 AND phase='RS'"
        counts="SELECT sum(points>17.5),count(*)"
        self.assertEqual(db.execute(counts+base).fetchone(),(320,369))
        conditions=base+" AND pace_est>=97.2 AND pace_est<102.8 AND seconds>=2100"
        self.assertEqual(db.execute(counts+conditions+" AND source_drtg>=108.1").fetchone(),(61,65))
        self.assertEqual(db.execute(counts+conditions+" AND opponent_drtg>=108.1").fetchone(),(42,46))
        self.assertEqual(db.execute("""SELECT count(*),sum(log_minutes=app_minutes),
            sum(log_pace=app_pace),sum(log_defense=replace(app_defense,'Med','Avg')),
            sum(result='consistent') FROM review WHERE game_id IS NOT NULL
            AND hint_status='complete' AND phase='RS'""").fetchone(),(279,279,203,255,184))
        self.assertEqual(db.execute("""SELECT app_pace,log_pace,pace_est FROM review
            WHERE game_date='2017-10-19' AND player_id=204001""").fetchone(),('Slow','Fast',103.02))

    def test_database_viewer_keeps_hidden_picks_unknown(self):
        import re
        html=(OUT/'Chalkboard.html').read_text()
        archive=json.loads(re.search('<script type=application/json id=review>(.*?)</script>',html)[1])
        self.assertTrue(all(r['outcome'] is None for r in archive['records'] if r['points'] is None))
        self.assertTrue(any(r['picked']==0 and r['points'] is None for r in archive['records']))
        rows=[r for r in archive['records'] if r['playtest']]
        picks=[r for r in rows if r['picked']]
        self.assertEqual((archive['games'],len(rows),len(picks)),(30557,420,96))
        self.assertEqual(sum(r['outcome']=='clear' for r in picks),66)
        self.assertEqual(sum(r['points'] is None and r['outcome'] is None for r in picks),2)
        self.assertNotIn('source',rows[0])

    def test_portable_score_provenance(self):
        import re
        html=(OUT/'Chalkboard.html').read_text()
        data=json.loads(re.search('<script type=application/json id=review>(.*?)</script>',html)[1])
        rows=data['records']
        self.assertEqual(len(rows),591)
        for r in rows:
            self.assertEqual(r['score_channel'],None if r['points'] is None else
                             'winnerSheet' if r['winner_slot'] else 'direct')
            self.assertNotIn('source',r)
        self.assertEqual(sum(r['score_channel']=='winnerSheet' for r in rows),199)
        self.assertEqual(sum(r['score_channel']=='direct' for r in rows),113)
        self.assertEqual({r['player']:(r['pick_order'],r['winner_slot']) for r in rows
                          if r['picked'] and r['score_channel']=='winnerSheet'},
                         {'Jerry Stackhouse':(2,7),'Kyrie Irving':(2,7),'Brandon Ingram':(2,6),
                          'Russell Westbrook':(2,5),'Spencer Dinwiddie':(2,1)})
        eighth={r['player']:r for r in rows if r['round']==8}
        self.assertEqual(eighth['Paul Pierce']['points'],17)
        self.assertEqual(eighth['Paul Pierce']['score_channel'],'direct')
        self.assertEqual(eighth['Chris Paul']['picked'],0)
        for k in ('points','outcome','winner_slot','score_channel'):
            self.assertIsNone(eighth['Chris Paul'][k])
        prose=(ROOT/'reports/Chalkboard_playtest_2026-12-15_review.md').read_text()
        self.assertIn('Chris Paul’s score and outcome are unknown',prose)
        self.assertNotIn('would also have missed',prose)
