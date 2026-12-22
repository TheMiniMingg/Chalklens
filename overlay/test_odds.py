import json
import math
import sqlite3
import tempfile
import unittest
from pathlib import Path
from overlay import ladder_book, round_odds, score_fair, score_methods as s, true_minutes

ROOT = Path(__file__).resolve().parent.parent


def card(board, hit, h=.5, est=.5, w=.5, **more):
    return dict(board=board, hit=hit, H=h, Est=est, W=w, full=True, panel=True, picked=False, scored=True, **more)


class ScoreTest(unittest.TestCase):
    def test_metrics_by_hand(self):
        rows = [card('a', True, .8), card('a', False, .4), card('a', False, .8), card('b', True, 1), card('b', True, .2)]
        x = s.score(rows, 'H')
        self.assertEqual((x['n'], x['pairs']), (5, 2))     # board b has no miss to compare
        self.assertAlmostEqual(x['brier'], (.04+.16+.64+0+.64)/5)
        self.assertAlmostEqual(x['logloss'], -(math.log(.8)+math.log(.6)+math.log(.2)+math.log(.99)+math.log(.2))/5)
        self.assertAlmostEqual(x['auc'], .75)               # one win, one tie
        self.assertEqual(s.score([card('a', True, None)], 'H')['n'], 0)

    def test_methods_are_compared_on_the_same_cards(self):
        table = s.compare([card('a', True), card('a', False, est=None), card('a', False)])
        self.assertEqual((table['common'], table['rated']), (2, {'H': 3, 'Est': 2, 'W': 3}))
        self.assertEqual({x['n'] for x in table['scores']}, {2})

    def test_headline_needs_sixty_full_boards_and_both_measures(self):
        def boards(n, w):
            return s.verdict(s.compare([c for i in range(n) for c in (card(i, True, .6, w=w[0]), card(i, False, .4, w=w[1]))]))
        self.assertIn('Keep H', boards(59, (.9, .1)))
        self.assertIn('W beats H', boards(60, (.9, .1)))
        self.assertIn('Keep H', boards(60, (.55, .45)))

    def test_only_complete_boards_count(self):
        cards = s.archive()
        full = [c for c in cards if c['full']]
        self.assertEqual((len(full), len({c['board'] for c in full})), (100, 10))
        self.assertEqual(sum(c['hit'] for c in full), 48)
        # Nine winners plus the lost pick name all ten cards of this one, but
        # only after the reveal. It would flatter every method.
        self.assertFalse(any(c['full'] for c in cards if c['board'] == 'live-20261215-0808/1'))
        self.assertEqual(sum(c['panel'] for c in cards), 203)

    def test_ladder_book_is_read_only_and_needs_ten_results(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/'book.sqlite'
            self.assertEqual(s.book(path), ([], 0))
            self.assertFalse(path.exists())
            db = sqlite3.connect(path)
            db.executescript(ladder_book.SCHEMA)
            for key, known in (('full', 10), ('partial', 9), ('split', 10)):
                db.execute('INSERT INTO rungs(key,round,line,layout,first_seen,last_seen) VALUES(?,1,16.5,"",1,1)', (key,))
                for i in range(10):
                    db.execute('INSERT INTO rung_cards VALUES(?,?,?,?,2005,?,17.2,"Fast","Avg","High")', (key, f't{i}', i+1, i, f'P{i}'))
                    if i < known:
                        for run in ('r1', 'r2'):
                            result = 'cleared' if (i < 4) != (key == 'split' and i == 0 and run == 'r2') else 'missed'
                            db.execute('INSERT INTO card_results VALUES(?,?,?,?,NULL,"entry")', (run, key, f't{i}', result))
            db.commit()
            db.close()
            before = path.read_bytes()
            cards, conflicts = s.book(path)
            self.assertEqual((len(cards), sum(c['hit'] for c in cards), conflicts), (10, 4, 1))
            self.assertEqual({c['board'] for c in cards}, {'book/full'})
            self.assertEqual(path.read_bytes(), before)


class TrueMinutesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows, cls.games = true_minutes.supplied(ROOT), true_minutes.stored(ROOT)

    def test_every_supplied_row_is_a_stored_whole_minute_game(self):
        self.assertEqual(len(self.rows), 1064)
        self.assertFalse([k for k in self.rows if k not in self.games])
        self.assertEqual([k for k in self.rows if self.games[k][1] % 60], [('0020400752', 2418)])
        swapped = true_minutes.swapped(ROOT, self.games)
        found = true_minutes.resolve(swapped, self.games)
        self.assertEqual(sum(len(d) for d in found.values()), 1282)  # 1,215 until 1.14.4
        self.assertEqual(found['2418']['2005-02-13'], [2023, 1680])
        self.assertEqual(json.loads((ROOT/'build/overlay-data.json').read_text())['trueMinutes'], found)

    def test_changes_up_to_two_minutes_are_swapped_in_and_bigger_ones_kept(self):
        # 1.14.3: the game uses exact time and Basketball-Reference agreed with the
        # play-by-play on every OVER row checked, so MOST went from 60 s to 120 s.
        gap = lambda rows: {k: abs(seconds-self.games[k][1]) for k, seconds in rows.items()}
        over = true_minutes.supplied(ROOT, true_minutes.OVER)
        kept = gap(self.rows)
        self.assertEqual({k: v for k, v in kept.items() if v > 60}, {('0020400752', 2418): 343})
        self.assertEqual(sum(v == 60 for v in kept.values()), 7)
        self.assertEqual((len(over), min(gap(over).values()), max(gap(over).values())), (151, 61, 130))
        # The two files share no row and together hold the whole rebuilt list.
        self.assertEqual(len({**self.rows, **over}), 1215)
        swapped = true_minutes.swapped(ROOT, self.games)
        self.assertEqual(sum(1 for v in gap(over).values() if v <= 120), 149)
        self.assertEqual(set(over) - set(swapped), set())
        # Hamilton 40:09 (Basketball-Reference); the play-by-play has 40:10.
        self.assertEqual((self.games['0020400853', 1888], over['0020400853', 1888], swapped['0020400853', 1888]),
                         (('2005-03-03', 2280), 2410, 2409))
        # 1.14.4: the 123 s row (Damon Jones) uses Basketball-Reference's 34:05; the
        # play-by-play has 34:03. Unconfirmed, it would stop the build.
        self.assertEqual((self.games['0020400723', 1800], over['0020400723', 1800], swapped['0020400723', 1800]),
                         (('2005-02-09', 1920), 2043, 2045))
        self.assertEqual(true_minutes.resolve(swapped, self.games)['1800']['2005-02-09'], [1920, 2045])
        for key, seconds in over.items():
            if key in swapped and key not in true_minutes.CONFIRMED:
                self.assertEqual(swapped[key], seconds)

    def test_the_rows_the_first_rebuild_passed_over(self):
        # 1.14.5: 67 more rows from the 1.14.3 Minutes audit's play-by-play, each a
        # stored whole-minute game, within two minutes, moving the Minutes band.
        more = true_minutes.supplied(ROOT, true_minutes.MORE)
        over = true_minutes.supplied(ROOT, true_minutes.OVER)
        self.assertEqual(len(more), 67)
        self.assertFalse(set(more) & (set(self.rows) | set(over)))
        self.assertFalse([k for k in more if k not in self.games or self.games[k][1] % 60])
        gaps = sorted(abs(seconds-self.games[k][1]) for k, seconds in more.items())
        self.assertEqual((gaps[0], gaps[-1], sum(g > 60 for g in gaps)), (1, 103, 16))
        swapped = true_minutes.swapped(ROOT, self.games)
        self.assertEqual({k: swapped[k] for k in more}, more)
        # Two Basketball-Reference checks: Tim Duncan 33:26 on 2005-02-16, Robert Horry 32:46 on 2005-05-30.
        self.assertEqual((self.games['0020400778', 1495], more['0020400778', 1495]), (('2005-02-16', 1920), 2006))
        self.assertEqual((self.games['0040400314', 109], more['0040400314', 109]), (('2005-05-30', 1980), 1966))
        cut = [33*60, 39*60]  # the 2000-05 Minutes cutoffs: Med from 33:00, High from 39:00
        band = lambda s: sum(s >= c for c in cut)
        self.assertFalse([k for k, s in more.items() if band(s) == band(self.games[k][1])])
        with self.assertRaises(ValueError):
            true_minutes.resolve({**swapped, next(iter(more)): self.games[next(iter(more))][1]-121}, self.games)

    def test_play_by_play_gaps_are_left_out_and_stop_the_build(self):
        # Ilgauskas 44:00 and Foster 39:00 lost a quarter to a missed substitution.
        swapped = true_minutes.swapped(ROOT, self.games)
        for key, seconds in ((('0020301050', 980), 1906), (('0020400330', 1902), 1592)):
            self.assertNotEqual(swapped.get(key), seconds)
            with self.assertRaises(ValueError):
                true_minutes.resolve({key: seconds}, self.games)
        # Basketball-Reference has 43:46 and 38:33. Only Foster's changes the hint.
        self.assertNotIn(('0020301050', 980), swapped)
        self.assertEqual(swapped['0020400330', 1902], 2313)
        # Nocioni's row is ordinary rounding, 33:00 to 32:46.
        self.assertEqual(self.games['0020400609', 2804][1]-self.rows['0020400609', 2804], 14)

    def test_unexpected_rows_stop_the_build(self):
        key = next(iter(self.rows))
        with self.assertRaises(ValueError):
            true_minutes.resolve({key: self.games[key][1]-121}, self.games)
        with self.assertRaises(ValueError):
            true_minutes.resolve({('0029999999', 1): 1000}, self.games)


class RoundOddsTest(unittest.TestCase):
    def test_lens_holds_the_table_of_the_recorded_boards(self):
        rows = round_odds.recorded()
        self.assertEqual(score_fair.tuning()['usualBest'], [None, None, *(r['odds'] for r in rows)])
        self.assertEqual([(r['round'], r['boards']) for r in rows], [(2, 19), (3, 12), (4, 11), (5, 7), (6, 4), (7, 3), (8, 4)])

    def test_a_board_needs_ten_cards_with_hints_that_each_name_one_player(self):
        boards, unnamed = round_odds.complete()
        self.assertEqual((len(boards), unnamed), (93, 6))
        for _, cards in boards:
            self.assertEqual(len({c['pid'] for c in cards}), 10)
            self.assertTrue(all(c[k] for c in cards for k in round_odds.HINTS))
        self.assertEqual(round_odds.plain('De\u2019Aaron Fox'), round_odds.plain("De'Aaron Fox"))

    def test_only_the_logs_with_full_cards_are_used(self):
        # The 101 boards of the older list name surnames only and have no hints.
        ledger = json.loads((ROOT/'history/offers.json').read_text())['boards']
        older = [b for b in ledger if b['source'] == 'Series']
        self.assertEqual(len(older), 101)
        self.assertFalse([o for b in older for o in b['offers'] if all(o.get(k) for k in round_odds.HINTS)])
        self.assertLessEqual({b['source'] for b in ledger if len(b['offers']) == 10 and all(o.get(k) for o in b['offers']
                              for k in round_odds.HINTS)}, {'S35', 'P01', 'V11', 'manual', 'notes'})

    def test_the_best_card_and_the_table_by_hand(self):
        rates = lambda *cards: [dict(Realistic=r, n=n) for r, n in cards]
        # The first has too few games. The second could not be dealt.
        self.assertEqual(round_odds.best(rates((.9, 4), (None, 30), (.7, 5), (.6, 10))), .7)
        self.assertIsNone(round_odds.best(rates((.9, 4))))
        rows = round_odds.table([(1, .9), (2, .5), (2, .7), (3, .4), (4, .4), (5, .4), (6, .3), (7, .4), (8, .8), (8, None)])
        self.assertEqual([(r['round'], r['boards']) for r in rows], [(2, 2), (3, 1), (4, 1), (5, 1), (6, 1), (7, 1), (8, 1)])
        self.assertEqual([r['odds'] for r in rows], [.6, .4, .4, .4, .5, .5, .5]) # R1 never counts, R6 to R8 share


class FairTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cards, cls.out = score_fair.archive()

    def test_the_recorded_set(self):
        groups = {g: [c for c in self.cards if c['group'] == g] for g in ('E1', 'E2')}
        self.assertEqual({g: (len(v), sum(c['hit'] for c in v)) for g, v in groups.items()}, {'E1': (97, 56), 'E2': (106, 75)})
        self.assertEqual(len({(c['board'], c['pid']) for c in self.cards}), len(self.cards))
        self.assertEqual(self.out, {'hints known only from the winners list': 16, 'lower cards that lost, hints never shown': 12,
                                    'picks without hints from the board': 14})

    def test_no_card_is_there_because_it_won(self):
        # Below the second card of a short board, hints are on record for winners only.
        with sqlite3.connect((ROOT/'build/nba.sqlite').as_uri()+'?mode=ro', uri=True) as db:
            rows = db.execute("""SELECT run_id||'/'||round,player_id,slot,hint_status='complete',winner_slot IS NOT NULL
                FROM review r WHERE slot>2 AND picked=0 AND winner_count IS NOT NULL AND run_id!='practice-001' AND 10>
                (SELECT count(slot) FROM review x WHERE x.run_id=r.run_id AND x.round=r.round)""").fetchall()
        self.assertEqual({(hints, won) for *_, hints, won in rows}, {(1, 1), (0, 0)})
        self.assertFalse({(b, p) for b, p, *_ in rows} & {(c['board'], c['pid']) for c in self.cards})
        # A winner on a rung that was passed, or on a list that is not complete, never counts.
        lost = {c['board'] for c in self.cards if c['group'] == 'E2' and not c['hit']}
        self.assertFalse({c['board'] for c in self.cards if c['group'] == 'E1'}-lost)

    def test_a_pick_that_a_complete_winners_list_leaves_out_has_missed(self):
        picks = {(c['board'], c['name']): c['hit'] for c in self.cards if c['group'] == 'E2'}
        for key in (('live-20261215-0804/1', 'Jamal Murray'), ('live-20261215-0853/1', 'Kevin Garnett')):
            self.assertIs(picks[key], False)

    def test_the_audited_scores(self):
        scores = {s['method']: s for s in score_fair.report(score_fair.rate(self.cards))['E1 + E2']}
        self.assertEqual({m: s['n'] for m, s in scores.items()}, dict.fromkeys(('H', 'W', 'Flat', 'Realistic'), 203))
        # 1.14.5: the 67 more true-minute rows move H and W by 0.0001 (.2303, .2281 before).
        for method, brier in (('H', .2304), ('W', .2282), ('Flat', .2289)):
            self.assertAlmostEqual(scores[method]['brier'], brier, 4)
        self.assertLess(scores['Realistic']['brier'], scores['Flat']['brier'])

    def test_every_method_scores_the_same_cards(self):
        cards = [dict(board='a/1', group='E1', H=.8, W=None, Realistic=.7, hit=True),
                 dict(board='a/1', group='E1', H=.4, W=.5, Realistic=.6, hit=False),
                 dict(board='a/1', group='E1', H=.4, W=.5, Realistic=None, hit=False),
                 dict(board='a/1', group='E2', H=None, W=None, Realistic=.5, hit=True)]
        scores = {s['method']: s for s in score_fair.report(cards)['E1 + E2']}
        self.assertEqual({s['n'] for s in scores.values()}, {2})
        self.assertAlmostEqual(scores['Flat']['brier'], .25)
        self.assertAlmostEqual(scores['W']['brier'], (.04+.25)/2)
        self.assertAlmostEqual(scores['Realistic']['brier'], (.09+.36)/2)

    def test_ladder_book_counts_lost_rungs_and_picks_once(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/'book.sqlite'
            self.assertEqual(score_fair.book(path), ([], 0))
            self.assertFalse(path.exists())
            db = sqlite3.connect(path)
            db.executescript(ladder_book.SCHEMA)
            # lost: t0 was picked twice and missed. open: one card has no result.
            # passed: only the pick counts. split: two runs disagree.
            for key, outcome, known in (('lost', 'lost', 10), ('open', 'lost', 9), ('passed', 'passed', 10), ('split', 'lost', 10)):
                db.execute('INSERT INTO rungs(key,round,line,layout,first_seen,last_seen) VALUES(?,2,16.5,"",1,1)', (key,))
                for run in ('r1', 'r2'):
                    db.execute('INSERT INTO run_rungs VALUES(?,2,?,?,?,1)', (run+key, key, '["t0"]', outcome))
                for i in range(10):
                    db.execute('INSERT INTO rung_cards VALUES(?,?,?,?,2005,?,17.2,"Fast","Avg","High")', (key, f't{i}', i+1, i, f'P{i}'))
                    for run in ('r1', 'r2')[:2 if i < known else 0]:
                        cleared = (i == 0) if key == 'passed' else 0 < i < 5
                        if key == 'split' and i == 3 and run == 'r2':
                            cleared = False
                        db.execute('INSERT INTO card_results VALUES(?,?,?,?,NULL,"entry")', (run+key, key, f't{i}', 'cleared' if cleared else 'missed'))
            db.commit()
            db.close()
            before = path.read_bytes()
            cards, conflicts = score_fair.book(path)
            self.assertEqual(conflicts, 1)
            tally = {}
            for c in cards:
                tally.setdefault((c['board'], c['group']), []).append(c['hit'])
            self.assertEqual({k: (len(v), sum(v)) for k, v in tally.items()},
                             {('book/lost', 'E1'): (9, 4), ('book/lost', 'E2'): (1, 0), ('book/open', 'E2'): (1, 0), ('book/passed', 'E2'): (1, 1)})
            self.assertEqual(path.read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
