from concurrent.futures import ThreadPoolExecutor
import csv
import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from overlay import ladder_book as book

PLAYERS = [(201, 'Andrea Bargnani', 2010, 17.1, 'Slow', 'Med', 'High'), (202, 'David Lee', 2010, 16.8, 'Slow', 'Avg', 'High'),
           (203, 'LeBron James', 2020, 26.7, 'Med', 'Weak', 'High'), (204, "De'Aaron Fox", 2020, 24.8, 'Fast', 'Elite', 'Med'),
           (205, 'P5', 2015, 12.0, 'Fast', 'Avg', 'Low'), (206, 'P6', 2005, 14.0, 'Med', 'Avg', 'Med'),
           (207, 'P7', 2000, 15.0, 'Slow', 'Weak', 'Low'), (208, 'P8', 2000, 19.0, 'Med', 'Elite', 'High'),
           (209, 'P9', 2015, 21.0, 'Fast', 'Weak', 'Med'), (210, 'P10', 2005, 11.0, 'Slow', 'Avg', 'Low')]


def board(rnd, line=16.5, shift=0, players=PLAYERS):
    cards = [dict(pid=p + shift, name=n, era=e, ppg=g, pace=a, defense=d, minutes=m) for p, n, e, g, a, d, m in players]
    return dict(round=rnd, line=line, ordered=True, cards=cards)


def token(i, shift=0):
    p, _, e, _, a, d, m = PLAYERS[i]
    return '%d@%d:%s/%s/%s' % (p + shift, e, a, 'Avg' if d == 'Med' else d, m)


class LadderBookTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, 'book.sqlite')

    def tearDown(self):
        self.dir.cleanup()

    def call(self, **command):
        return book.handle(command, self.path)

    def test_key_ignores_order_and_ppg_and_med_alias(self):
        a = board(1)
        b = board(1)
        b['cards'] = list(reversed(b['cards']))
        b['cards'][0] = dict(b['cards'][0], ppg=None)
        self.assertEqual(book.board(a)[0], book.board(b)[0])
        self.assertNotEqual(book.board(a)[0], book.board(board(1, line=17.5))[0])
        self.assertNotEqual(book.board(a)[0], book.board(board(2))[0])
        hint = board(1)
        hint['cards'][3] = dict(hint['cards'][3], minutes='High')
        self.assertNotEqual(book.board(a)[0], book.board(hint)[0])

    def test_rejects_incomplete_boards(self):
        short = board(1)
        short['cards'].pop()
        self.assertIn('error', self.call(op='sight', board=short, run=dict(id='x')))
        bad = board(1)
        bad['cards'][0] = dict(bad['cards'][0], pace='?')
        self.assertIn('error', self.call(op='sight', board=bad, run=dict(id='x')))
        self.assertIn('error', self.call(op='sight', board=board(1, line=16.3), run=dict(id='x')))

    def test_repeat_seed_returns_the_solved_path(self):
        # Run A: pass R1 with two picks, lose R2, then learn who would have cleared R2.
        r1 = self.call(op='sight', board=board(1), run=dict(id='A'))
        self.assertEqual((r1['seen'], r1['earlier'], r1['answer']), (1, 0, []))
        self.call(op='record', board=board(1), run=dict(id='A'), picks=[token(2), token(3)], outcome='unknown')
        self.call(op='sight', board=board(2, 20.5, 100), run=dict(id='A'))  # reaching R2 passes R1
        lost = self.call(op='record', board=board(2, 20.5, 100), run=dict(id='A'), picks=[token(0, 100)], outcome='lost',
                         results={token(7, 100): 'cleared'}, points={token(7, 100): 27})
        self.assertEqual(lost['avoid'], ['Andrea Bargnani'])
        self.assertEqual(lost['answer'], ['P8'])
        # Run B: the same seed. Each rung reports the answer.
        again = self.call(op='sight', board=board(1), run=dict(id='B'))
        self.assertEqual((again['seen'], again['earlier']), (2, 1))
        self.assertEqual(again['answer'], ['LeBron James', "De'Aaron Fox"])
        self.assertEqual(again['seed']['runs'], 1)
        self.assertEqual(again['seed']['deepest'], 1)  # R2 was lost
        self.assertEqual([(p['round'], p['passed'], p['lost']) for p in again['seed']['path']], [(1, True, False), (2, False, True)])
        r2 = self.call(op='sight', board=board(2, 20.5, 100), run=dict(id='B'))
        self.assertEqual(r2['answer'], ['P8'])
        self.assertEqual(r2['cards'][7]['points'], [27])
        stats = self.call(op='stats')
        self.assertEqual((stats['runs'], stats['rungs'], stats['repeated_rungs'], stats['repeated_seeds']), (2, 2, 2, 1))
        self.assertEqual((stats['rungs_with_answer'], stats['conflicting_cards']), (2, 0))

    def test_resighting_does_not_double_count(self):
        for _ in range(3):
            self.call(op='sight', board=board(1), run=dict(id='A'))
        self.assertEqual(self.call(op='lookup', board=board(1))['seen'], 1)

    def test_corrected_reading_replaces_the_rung(self):
        wrong = board(1)
        wrong['cards'][0] = dict(wrong['cards'][0], pace='Fast')
        self.call(op='sight', board=wrong, run=dict(id='A'))
        self.call(op='sight', board=board(1), run=dict(id='A'))
        self.assertFalse(self.call(op='lookup', board=wrong)['known'])
        self.assertEqual(self.call(op='lookup', board=board(1))['seen'], 1)
        # The misread board is gone and the run is filed under the right seed.
        db = book.connect(self.path)
        counts = [db.execute('SELECT COUNT(*) FROM ' + t).fetchone()[0] for t in ('rungs', 'rung_cards', 'run_rungs', 'run_reads')]
        seeds = [r[0] for r in db.execute('SELECT seed FROM runs')]
        db.close()
        self.assertEqual((counts, seeds), ([1, 10, 1, 1], [book.board(board(1))[0]]))
        # A board that another run has shown stays.
        self.call(op='sight', board=wrong, run=dict(id='B'))
        self.call(op='sight', board=wrong, run=dict(id='C'))
        self.call(op='sight', board=board(1), run=dict(id='C'))
        self.assertEqual(self.call(op='lookup', board=wrong)['seen'], 1)

    def test_a_replaced_board_takes_the_picks_and_marks_along(self):
        wrong = board(1)
        wrong['cards'][2] = dict(wrong['cards'][2], minutes='Low')
        misread = token(2).replace('High', 'Low')
        def start(run, outcome, **more):
            self.call(op='record', board=wrong, run=dict(id=run), picks=[misread, token(3)], outcome=outcome, **more)
        marks = dict(results={misread: 'missed', token(7): 'cleared'}, points={misread: 12})
        start('A', 'lost', **marks)
        out = self.call(op='sight', board=board(1), run=dict(id='A'))
        self.assertEqual((out['current']['picks'], out['current']['outcome']), ([token(2), token(3)], 'lost'))
        self.assertEqual(out['current']['results'], {token(2): dict(result='missed', points=12), token(7): dict(result='cleared', points=None)})
        self.assertFalse(self.call(op='lookup', board=wrong)['known'])
        # Inferred results belong to the right board only.
        start('B', 'passed')
        self.call(op='sight', board=wrong, run=dict(id='C'))
        self.call(op='sight', board=board(1), run=dict(id='B'))
        left = self.call(op='lookup', board=wrong)
        self.assertEqual((left['seen'], left['answer'], [h['run'] for h in left['history']]), (1, [], ['C']))
        db = book.connect(self.path)
        rows = [tuple(r) for r in db.execute("SELECT token, result, source FROM card_results WHERE run='B' ORDER BY token")]
        db.close()
        self.assertEqual(rows, [(token(2), 'cleared', 'pick'), (token(3), 'cleared', 'pick')])
        # A pick that is not on the right board is dropped, and the rung is open again.
        other = board(1)
        other['cards'][3] = dict(other['cards'][3], pid=999)
        self.call(op='record', board=board(1), run=dict(id='D'), picks=[token(2), token(3)], outcome='passed')
        out = self.call(op='sight', board=other, run=dict(id='D'))
        self.assertEqual((out['current']['picks'], out['current']['outcome'], out['answer']), ([token(2)], 'unknown', []))

    def test_a_board_in_doubt_is_never_marked_passed(self):
        picks = [token(2), token(3)]
        outcome = lambda run: next(h['outcome'] for h in self.call(op='lookup', board=board(1))['history'] if h['run'] == run)
        for run, doubt, want in (('A', [1], 'unknown'), ('B', [2, '1', True], 'passed'), ('C', None, 'passed')):
            self.call(op='record', board=board(1), run=dict(id=run), picks=picks, outcome='unknown')
            for op in ('sight', 'record'):
                self.call(op=op, board=board(2, 20.5, 100), run=dict(id=run), doubt=doubt)
            self.assertEqual(outcome(run), want, run)
        # Saving its picks again does not pass it either. Saying so does.
        self.call(op='record', board=board(1), run=dict(id='A'), picks=picks, outcome='unknown', doubt=[1])
        self.assertEqual(outcome('A'), 'unknown')
        self.call(op='record', board=board(1), run=dict(id='A'), picks=picks, outcome='passed', doubt=[1])
        self.assertEqual(outcome('A'), 'passed')

    def test_a_run_can_be_joined_to_the_one_before(self):
        look = lambda rnd, shift, line=16.5: self.call(op='lookup', board=board(rnd, line, shift))
        join = lambda rnd, shift, line=16.5, **more: self.call(op='link', into='A', run=dict(id='B'), board=board(rnd, line, shift), **more)
        rows = lambda: [tuple(r) for r in sqlite3.connect(self.path).execute('SELECT run, round, outcome FROM run_rungs ORDER BY run, round')]
        self.rec('A', [2, 3], 'unknown')
        self.call(op='sight', board=board(2, 20.5, 100), run=dict(id='B'))
        self.rec('B', [], 'unknown', results={})  # run B also shows the same R1, which makes the order wrong
        self.assertEqual(look(1, 0)['seen'], 2)
        self.assertEqual(look(1, 0)['answer'], [])  # two runs, nothing is inferred
        reply = join(2, 100, 20.5)
        self.assertEqual(rows(), [('A', 1, 'passed'), ('A', 2, 'unknown')])
        self.assertEqual((look(1, 0)['answer'], look(1, 0)['seen']), (['LeBron James', "De'Aaron Fox"], 1))
        self.assertEqual((reply['current']['run'], reply['earlier'], reply['unlogged']), ('A', 0, []))
        self.assertEqual(self.call(op='stats')['runs'], 1)
        # A third run on this seed sees one earlier run with the proven answer.
        again = self.call(op='sight', board=board(1), run=dict(id='C'))
        self.assertEqual((again['exact'], self.verified(again)), (True, ['LeBron James', "De'Aaron Fox"]))

    def test_a_join_that_cannot_be_right_changes_nothing(self):
        self.rec('A', [2, 3], 'unknown')
        cases = {'skips a round': board(3, 20.5, 100), 'another board of the same round': board(1, 18.5, 100)}
        for name, b in cases.items():
            self.call(op='sight', board=b, run=dict(id=name))
            self.assertIn('error', self.call(op='link', into='A', run=dict(id=name), board=b), name)
        r2 = board(2, 20.5, 200)
        self.call(op='sight', board=r2, run=dict(id='B'))
        self.assertIn('error', self.call(op='link', into='nobody', run=dict(id='B'), board=r2))
        self.assertIn('error', self.call(op='link', into='B', run=dict(id='B'), board=r2))
        self.assertIn('error', self.call(op='link', into='A', run=dict(id='B'), board=board(2, 21.5, 200)))
        # A round whose recorded board is in doubt is not marked passed by a join.
        self.call(op='link', into='A', run=dict(id='B'), board=r2, doubt=[1])
        self.assertEqual(self.call(op='lookup', board=board(1))['answer'], [])
        self.rec('L', [2, 3], 'lost')
        self.call(op='sight', board=r2, run=dict(id='M'))
        before = self.call(op='stats')
        self.assertIn('error', self.call(op='link', into='L', run=dict(id='M'), board=r2))
        self.assertEqual(self.call(op='stats'), before)

    def test_a_passed_round_is_never_overwritten_by_a_join(self):
        rows = lambda: [tuple(r) for r in sqlite3.connect(self.path).execute(
            'SELECT run, round, picks, outcome FROM run_rungs ORDER BY run, round')]
        join = lambda: self.call(op='link', into='A', run=dict(id='B'), board=board(1))
        for old, picks, outcome, why in (('passed', [0, 1], 'lost', 'passed'), ('passed', [], 'unknown', 'passed'),
                                         ('passed', [2, 3], 'passed', 'passed'), ('unknown', [0, 1], 'unknown', 'other picks'),
                                         ('unknown', [2], 'unknown', 'other picks')):
            self.path = os.path.join(self.dir.name, '%s%s%s.sqlite' % (old, picks, outcome))
            self.rec('A', [2, 3], old)
            self.rec('B', picks, outcome)
            before = rows()
            self.assertIn(why, join()['error'])
            self.assertEqual(rows(), before)
        # The same two picks, or none yet on one side, can be one game.
        for mine, theirs in (([3, 2], [2, 3]), ([], [2, 3]), ([2, 3], [])):
            self.path = os.path.join(self.dir.name, '%s%s.sqlite' % (mine, theirs))
            self.rec('A', theirs, 'unknown')
            self.rec('B', mine, 'unknown')
            self.assertNotIn('error', join())
            self.assertEqual([(r[0], len(json.loads(r[2]))) for r in rows()], [('A', 2)])

    def test_the_best_round_is_the_highest_one_passed(self):
        best = lambda: self.call(op='lookup', board=board(1), run=dict(id='now'))['seed']['deepest']
        self.call(op='sight', board=board(1), run=dict(id='A'))
        self.assertEqual(best(), 0)
        self.rec('B', [2, 3], 'lost')
        self.assertEqual(best(), 0)
        self.call(op='sight', board=board(2, 20.5, 100), run=dict(id='A'))
        self.assertEqual(best(), 1)
        self.call(op='sight', board=board(3, 18.5, 200), run=dict(id='A'))
        self.call(op='record', board=board(3, 18.5, 200), run=dict(id='A'), picks=[token(0, 200)], outcome='lost')
        self.assertEqual(best(), 2)

    def test_conflicting_outcomes_are_flagged(self):
        self.call(op='record', board=board(2), run=dict(id='A'), picks=[token(2)], outcome='passed')
        out = self.call(op='record', board=board(2), run=dict(id='B'), picks=[token(2)], outcome='lost')
        self.assertEqual(out['conflicts'], ['LeBron James'])
        self.assertEqual(out['answer'], [])
        self.assertEqual(self.call(op='stats')['conflicting_cards'], 1)

    def test_explicit_entry_beats_inference(self):
        out = self.call(op='record', board=board(1), run=dict(id='A'), picks=[token(2), token(3)], outcome='lost',
                        results={token(2): 'cleared', token(3): 'missed'})
        self.assertEqual((out['answer'], out['avoid']), (['LeBron James'], ["De'Aaron Fox"]))
        self.assertIn('error', self.call(op='record', board=board(1), run=dict(id='A'), picks=['nope', token(2)], outcome='lost'))

    def solve(self, run='A', board_=None):
        """One finished run whose two R1 picks cleared."""
        b = board_ or board(1)
        return self.call(op='record', board=b, run=dict(id=run), picks=[token(2), token(3)], outcome='passed')

    def verified(self, reply):
        return [c['name'] for c in reply['cards'] if c['verified']]

    def test_exact_needs_the_same_order_and_every_ppg(self):
        first = self.solve()  # its own reading is not a match
        self.assertEqual((first['exact'], first['positions'], first['ppg']), (False, 'same', 'same'))
        same = self.call(op='sight', board=board(1), run=dict(id='B'))
        self.assertEqual((same['exact'], same['same_positions'], same['same_ppg'], same['ppg']), (True, True, True, 'same'))
        self.assertEqual(self.verified(same), ['LeBron James', "De'Aaron Fox"])
        moved, missing, other = board(1), board(1), board(1)
        moved['cards'][0], moved['cards'][1] = moved['cards'][1], moved['cards'][0]
        missing['cards'][5]['ppg'] = None
        other['cards'][5]['ppg'] += 0.1
        for run, b, positions, ppg in (('C', moved, False, 'same'), ('D', missing, True, 'unread'), ('E', other, True, 'differs')):
            near = self.call(op='sight', board=b, run=dict(id=run))
            self.assertEqual((near['exact'], near['same_positions'], near['ppg']), (False, positions, ppg))
            self.assertEqual(near['same_ppg'], ppg == 'same')
            self.assertEqual(self.verified(near), [])
            self.assertEqual(len(near['answer']), 2)  # known, but never trusted here
            again = self.call(op='record', board=b, run=dict(id=run), picks=[], outcome='unknown')
            self.assertFalse(again['exact'])

    def test_answers_from_a_lookalike_board_are_never_verified(self):
        # B has the same players, hints and line, but one PPG differs: another
        # game. Its answer must not reach a later run that shows board A.
        self.call(op='sight', board=board(1), run=dict(id='A'))
        other = board(1)
        other['cards'][5]['ppg'] += 1
        self.solve('B', other)
        c = self.call(op='sight', board=board(1), run=dict(id='C'))
        self.assertTrue(c['exact'])
        self.assertEqual((len(c['answer']), self.verified(c)), (2, []))
        # The other game itself is recognized, even though A was stored first.
        d = self.call(op='sight', board=other, run=dict(id='D'))
        self.assertEqual((d['exact'], len(self.verified(d))), (True, 2))

    def test_a_blank_ppg_in_the_book_matches_the_known_value_read_now(self):
        partial = board(1)
        partial['cards'][5]['ppg'] = None  # P6 averages 14.0
        self.solve('A', partial)
        def read(known, ppg=14.0):
            b = board(1)
            b['cards'][5].update(ppg=ppg, known_ppg=known)
            return self.call(op='lookup', board=b, run=dict(id='B'))
        for known, names in (([14.0], 2), ([14.1], 2), ([13.9], 2), ([14.2], 0), ([], 0)):
            found = read(known)
            self.assertEqual((found['exact'], len(self.verified(found))), (bool(names), names), known)
        self.assertEqual(self.verified(read([14.0], None)), [])

    def test_a_later_sight_fills_a_missing_ppg_and_never_changes_one(self):
        stored = lambda: [r[0] for r in sqlite3.connect(self.path).execute('SELECT ppg FROM rung_cards ORDER BY slot')]
        want = [p[3] for p in PLAYERS]
        partial = board(1)
        for i in (4, 5):
            partial['cards'][i]['ppg'] = None
        self.call(op='sight', board=partial, run=dict(id='A'))
        self.assertEqual(stored(), want[:4] + [None, None] + want[6:])
        # A value that contradicts Lens data could never be corrected, so it stays out.
        later = board(1)
        later['cards'][4].update(ppg=72.0, known_ppg=[12.0])
        later['cards'][5].update(ppg=14.0, known_ppg=[14.1])
        later['cards'][0]['ppg'] = 99.0
        self.call(op='lookup', board=later)
        self.assertEqual(stored()[4:6], [None, None])
        self.call(op='sight', board=later, run=dict(id='B'))
        self.assertEqual(stored(), want[:4] + [None] + want[5:])
        # Nor is a value stored that Lens data has not confirmed.
        self.call(op='sight', board=board(1), run=dict(id='C'))
        self.assertEqual(stored(), want[:4] + [None] + want[5:])
        sure = board(1)
        sure['cards'][4]['known_ppg'] = [12.0]
        self.call(op='sight', board=sure, run=dict(id='D'))
        self.assertEqual(stored(), want)

    def test_a_reading_never_matches_itself(self):
        # Tyrese Maxey averages 20.0 and the card shows 20.1. Norman Powell averages 17.8.
        def reading(maxey=20.1, powell=17.8, maxey_known=(20.0,), powell_known=(17.8,), ordered=True, turned=False):
            b = board(1, 22.5)
            b['round'], b['ordered'] = 8, ordered
            b['cards'][0].update(name='Tyrese Maxey', ppg=maxey, known_ppg=list(maxey_known))
            b['cards'][1].update(name='Norman Powell', ppg=powell, known_ppg=list(powell_known))
            if turned:
                b['cards'].reverse()
            return b
        whole = reading()
        cases = (
            # the earlier run's reading, this one, what is told about order and PPG
            ('Maxey blank, Lens 19.5', whole, reading(maxey=None, maxey_known=[19.5]), ('same', 'unread')),
            ('Powell blank both times', reading(powell=None), reading(powell=None), ('same', 'unread')),
            ('Maxey 20.2, stored 20.1', whole, reading(maxey=20.2), ('same', 'differs')),
            ('Powell blank, no Lens value', whole, reading(powell=None, powell_known=[]), ('same', 'unread')),
            ('Powell stored blank, read 18.9', reading(powell=None), reading(powell=18.9), ('same', 'unread')),
            ('Powell stored blank, read 18.3', reading(powell=None), reading(powell=18.3), ('same', 'unread')),
            ('Powell stored blank, no Lens value', reading(powell=None), reading(powell_known=[]), ('same', 'unread')),
            ('card order proven only now', reading(ordered=None), whole, ('unknown', 'same')),
            ('another card order, proven only now', reading(ordered=None), reading(turned=True), ('unknown', 'same')),
            ('the same reading', whole, whole, None),
            ('Maxey blank, Lens 20.0', whole, reading(maxey=None), None),
            ('Maxey stored blank, Lens 20.0', reading(maxey=None), whole, None),
            ('Powell stored blank, Lens 17.8', reading(powell=None), whole, None),
        )
        path = self.path
        for i, (name, before, now, near) in enumerate(cases):
            with self.subTest(name):
                self.path = os.path.join(self.dir.name, 'case%d.sqlite' % i)
                self.call(op='record', board=before, run=dict(id='A'), picks=[token(2)], outcome='passed')
                # First sight, the next frames, Record, and the same reading in later runs.
                for call in (dict(op='lookup', run=dict(id='B')), dict(op='sight', run=dict(id='B')), dict(op='sight', run=dict(id='B')),
                             dict(op='record', run=dict(id='B'), picks=[], outcome='unknown'), dict(op='lookup', run=dict(id='B'))):
                    reply = self.call(board=now, **call)
                    self.assertEqual(reply['exact'], near is None, call)
                    self.assertEqual(self.verified(reply), [] if near else ['LeBron James'], call)
                    self.assertEqual((reply['positions'], reply['ppg']), near or ('same', 'same'), call)
                # A later run may match B, which has no result. It is still not told A's.
                self.assertEqual(self.verified(self.call(op='sight', board=now, run=dict(id='C'))), [] if near else ['LeBron James'])
        self.path = path

    def test_record_fills_only_missing_ppg(self):
        partial = board(1)
        partial['cards'][5]['ppg'] = None
        self.solve('A', partial)
        self.assertEqual(self.verified(self.call(op='sight', board=board(1), run=dict(id='B'))), [])
        changed = board(1)
        changed['cards'][4]['ppg'] = 99.0
        changed['cards'][5]['known_ppg'] = [14.0]
        self.call(op='record', board=changed, run=dict(id='C'), picks=[], outcome='unknown')
        db = book.connect(self.path)
        ppg = [r[0] for r in db.execute('SELECT ppg FROM rung_cards ORDER BY slot')]
        db.close()
        self.assertEqual(ppg, [p[3] for p in PLAYERS])
        # The stored board is complete now, but run A never read that PPG.
        later = self.call(op='sight', board=board(1), run=dict(id='D'))
        self.assertEqual((later['exact'], self.verified(later)), (True, []))

    def test_a_missed_frame_keeps_the_ppg_this_run_already_read(self):
        self.call(op='sight', board=board(1), run=dict(id='A'))
        blurred = board(1)
        blurred['cards'][5]['ppg'] = None
        self.assertFalse(self.solve('A', blurred)['exact'])
        self.assertEqual(len(self.verified(self.call(op='sight', board=board(1), run=dict(id='B')))), 2)

    def test_a_blank_ppg_matches_only_the_known_value_in_the_book(self):
        self.solve()
        def blank(known, i=2):
            b = board(1)
            b['cards'][i].update(ppg=None, known_ppg=known)
            return b
        # LeBron James is stored at 26.7. Lens data may give two means.
        ok = self.call(op='sight', board=blank([26.6, 26.7]), run=dict(id='B'))
        self.assertEqual((ok['exact'], ok['ppg'], len(self.verified(ok))), (True, 'same', 2))
        # The game rounds some averages the other way: 0.1 is the same PPG.
        for run, known in (('F', [26.6]), ('G', [26.8])):
            self.assertEqual(len(self.verified(self.call(op='sight', board=blank(known), run=dict(id=run)))), 2)
        for run, known in (('C', []), ('D', [26.5, 26.9])):
            near = self.call(op='sight', board=blank(known), run=dict(id=run))
            self.assertEqual((near['exact'], near['ppg'], self.verified(near)), (False, 'unread', []))
        # A value that was read is compared as read, whatever the known value is.
        wrong = blank([26.7])
        wrong['cards'][2]['ppg'] = 26.8
        near = self.call(op='sight', board=wrong, run=dict(id='E'))
        self.assertEqual((near['exact'], near['ppg']), (False, 'differs'))
        # Known values are never stored as if they had been read.
        db = book.connect(self.path)
        reads = [r[0] for r in db.execute("SELECT ppg FROM run_reads WHERE run='B'")]
        db.close()
        self.assertIn('"%s": null' % token(2), reads[0])

    def test_two_blank_ppgs_prove_nothing(self):
        b = board(1)
        b['cards'][5].update(ppg=None, known_ppg=[14.0])
        self.solve('A', b)
        again = self.call(op='sight', board=b, run=dict(id='B'))
        self.assertEqual((again['exact'], again['ppg'], self.verified(again)), (False, 'unread', []))

    def test_an_unproven_order_is_only_a_near_match(self):
        self.solve()
        for run, flag in (('B', None), ('C', False), ('D', 1), ('E', 'true')):
            near = self.call(op='sight', board=dict(board(1), ordered=flag), run=dict(id=run))
            self.assertEqual((near['exact'], near['positions'], self.verified(near)), (False, 'unknown', []))
        # The answer itself came from a run that never proved the order.
        path = self.path
        self.path = os.path.join(self.dir.name, 'other.sqlite')
        self.solve('A', dict(board(1), ordered=None))
        near = self.call(op='sight', board=board(1), run=dict(id='B'))
        self.assertEqual(self.verified(near), [])
        self.path = path

    def test_the_first_proven_order_replaces_a_guess_and_survives_a_partial_reread(self):
        guess = dict(board(1), ordered=None)
        guess['cards'].reverse()
        self.call(op='sight', board=guess, run=dict(id='A'))
        self.solve('A')
        self.call(op='sight', board=guess, run=dict(id='A'))  # scrolled back, top not seen
        names = [c['name'] for c in self.call(op='lookup', board=board(1))['cards']]
        self.assertEqual(names, [p[1] for p in PLAYERS])
        self.assertEqual(len(self.verified(self.call(op='sight', board=board(1), run=dict(id='B')))), 2)
        # A contradiction withdraws the proof.
        self.call(op='sight', board=dict(board(1), ordered=False), run=dict(id='A'))
        self.assertEqual(self.verified(self.call(op='sight', board=board(1), run=dict(id='C'))), [])

    def test_an_older_book_gains_the_column_and_keeps_its_rows(self):
        self.solve()
        db = sqlite3.connect(self.path)
        for table, column, _ in book.ADDED:
            db.execute('ALTER TABLE %s DROP COLUMN %s' % (table, column))
        db.commit()
        dump = lambda: {t: db.execute('SELECT * FROM %s ORDER BY 1,2' % t).fetchall()
                        for t in ('rungs', 'rung_cards', 'runs', 'card_results', 'run_rungs', 'run_reads')}
        before = dump()
        # An answer whose card order was never proven is not listed as solved.
        self.assertEqual(self.call(op='stats')['rungs_with_answer'], 0)
        after = dump()
        for table in {t for t, *_ in book.ADDED}:
            new = sum(t == table for t, *_ in book.ADDED)
            self.assertEqual([r[:-new] for r in after[table]], before.pop(table))
            self.assertEqual({v for r in after.pop(table) for v in r[-new:]}, {None})
        self.assertEqual(after, before)
        db.close()
        # Rows from before the column never proved their order.
        old = self.call(op='sight', board=board(1), run=dict(id='B'))
        self.assertEqual((old['known'], old['exact'], old['positions'], self.verified(old)), (True, False, 'unknown', []))

    def test_unlogged_rounds_and_late_picks(self):
        r1 = self.call(op='sight', board=board(1), run=dict(id='A'))
        self.assertEqual(r1['unlogged'], [])
        r2 = self.call(op='sight', board=board(2, 20.5, 100), run=dict(id='A'))
        self.assertEqual(r2['unlogged'], [1])
        r3 = self.call(op='sight', board=board(3, 18.5, 200), run=dict(id='A'))
        self.assertEqual(r3['unlogged'], [1, 2])
        # Logged late: the run already reached R2, so the picks cleared.
        late = self.call(op='record', board=board(1), run=dict(id='A'), picks=[token(2), token(3)], outcome='unknown')
        self.assertEqual((late['answer'], late['current']['outcome']), (['LeBron James', "De'Aaron Fox"], 'passed'))
        self.assertEqual(self.call(op='sight', board=board(3, 18.5, 200), run=dict(id='A'))['unlogged'], [2])
        self.assertEqual(self.call(op='sight', board=board(3, 18.5, 200), run=dict(id='B'))['unlogged'], [])
        # One of two picks is not enough, also while the round is on screen.
        for rnd, shift in ((1, 0), (2, 100)):
            self.call(op='sight', board=board(rnd, 16.5, shift), run=dict(id='C'))
            part = self.call(op='record', board=board(1), run=dict(id='C'), picks=[token(2)], outcome='unknown')
            self.assertEqual(part['unlogged'], [1])
        both = self.call(op='record', board=board(1), run=dict(id='C'), picks=[token(2), token(3)], outcome='unknown')
        self.assertEqual(both['unlogged'], [])
        # A correction that drops a misread pick asks again.
        self.rec('D', [2, 3], 'unknown')
        other = board(1)
        other['cards'][3]['pid'] = 999
        fixed = self.call(op='sight', board=other, run=dict(id='D'))
        self.assertEqual((len(fixed['current']['picks']), fixed['unlogged']), (1, [1]))
        self.assertEqual(self.call(op='sight', board=board(2, 20.5, 100), run=dict(id='D'))['unlogged'], [1])


    def test_known_answer_that_loses_becomes_conflict(self):
        # Run A passes R1 with two picks. Run B plays the same two picks and loses
        # without marking which one missed. The answer must no longer show as solved.
        self.call(op='record', board=board(1), run=dict(id='A'), picks=[token(2), token(3)], outcome='passed')
        self.assertEqual(self.call(op='lookup', board=board(1))['answer'], ['LeBron James', "De'Aaron Fox"])
        out = self.call(op='record', board=board(1), run=dict(id='B'), picks=[token(2), token(3)], outcome='lost')
        self.assertEqual(out['answer'], [])
        self.assertEqual(out['conflicts'], ['LeBron James', "De'Aaron Fox"])
        # Both outcomes are kept.
        self.assertEqual([h['outcome'] for h in out['history']], ['passed', 'lost'])

    def test_a_lost_answer_stays_a_conflict_everywhere(self):
        def rec(run, picks, outcome, rnd=1, **more):
            return self.call(op='record', board=board(rnd), run=dict(id=run), picks=[token(i) for i in picks], outcome=outcome, **more)
        for rnd, picks in ((1, [2, 3]), (2, [2])):
            names = [PLAYERS[i][1] for i in picks]
            cleared = {token(i): 'cleared' for i in picks}
            rec('A', picks, 'passed', rnd)
            rec('B', picks, 'lost', rnd)
            # Later runs mark the same cards cleared. The losing run cannot.
            for run, outcome in (('C', 'passed'), ('D', 'unknown')):
                out = rec(run, picks, outcome, rnd, results=cleared)
                self.assertEqual((out['answer'], out['conflicts']), ([], names), (rnd, run))
                self.assertEqual(self.verified(out), [])
            self.assertIn('not lost', rec('B', picks, 'lost', rnd, results=cleared)['error'])
            self.assertEqual(self.call(op='lookup', board=board(rnd))['conflicts'], names)
        # The seed path, the stats and the solved list agree.
        seen = self.call(op='sight', board=board(1), run=dict(id='E'))
        self.assertEqual([p['answer'] for p in seen['seed']['path']], [[], []])
        stats = self.call(op='stats')
        self.assertEqual((stats['rungs_with_answer'], stats['conflicting_cards']), (0, 3))

    def test_every_loss_on_known_answers_counts(self):
        for run, picks, outcome in (('A', [2, 3], 'passed'), ('B', [4, 5], 'passed'), ('C', [2, 3], 'lost'),
                                    ('D', [2, 3], 'lost'), ('E', [3, 4], 'lost'), ('F', [5, 6], 'lost')):
            out = self.call(op='record', board=board(1), run=dict(id=run), picks=[token(i) for i in picks], outcome=outcome)
        self.assertEqual(out['conflicts'], ['LeBron James', "De'Aaron Fox", 'P5'])
        self.assertEqual([c.get('lost_with') for c in out['cards']][2:7], [2, 3, 1, None, None])
        self.assertEqual(out['answer'], ['P6'])  # lost beside an unknown pick proves nothing
        self.assertEqual(self.call(op='stats')['rungs_with_answer'], 0)

    def test_a_reply_returns_the_marks_this_run_typed_in(self):
        mark = dict(results={token(2): 'missed', token(7): 'cleared'}, points={token(2): 12})
        self.call(op='record', board=board(1), run=dict(id='A'), picks=[token(2), token(3)], outcome='lost', **mark)
        mine = self.call(op='sight', board=board(1), run=dict(id='A'))['current']['results']
        self.assertEqual(mine, {token(2): dict(result='missed', points=12), token(7): dict(result='cleared', points=None)})
        self.assertEqual(self.call(op='sight', board=board(1), run=dict(id='B'))['current']['results'], {})

    def rec(self, run, picks, outcome, rnd=1, **more):
        return self.call(op='record', board=board(rnd), run=dict(id=run), picks=[token(i) for i in picks], outcome=outcome, **more)

    def test_saving_again_keeps_every_mark_that_was_not_changed(self):
        self.rec('A', [2, 3], 'lost', results={token(2): 'missed', token(7): 'cleared'}, points={token(2): 12, token(7): 30})
        same = self.rec('A', [2, 3], 'lost')['current']['results']
        self.assertEqual(same, {token(2): dict(result='missed', points=12), token(7): dict(result='cleared', points=30)})
        # One card changed, one erased, one new.
        out = self.rec('A', [2, 3], 'lost', results={token(2): 'cleared', token(7): '', token(3): 'missed'}, points={token(2): 25})
        self.assertEqual(out['current']['results'], {token(2): dict(result='cleared', points=25), token(3): dict(result='missed', points=None)})
        # A rejected save changes nothing.
        self.assertIn('error', self.rec('A', [2], 'passed', results={token(2): ''}))
        self.assertEqual(self.call(op='sight', board=board(1), run=dict(id='A'))['current'], out['current'])

    def test_the_pick_count_is_enforced(self):
        for rnd, need, picks, ok in ((1, None, [2], False), (1, 1, [2], False), (1, None, [2, 3], True), (1, 2, [2, 3, 4], False),
                                     (1, 3, [2, 3, 4], True), (2, None, [2], True), (2, 1, [2, 3], False), (2, 2, [2], False),
                                     (2, 2, [2, 3], True), (2, None, [], False), (8, 0, [2], True), (8, 'x', [2], True), (8, True, [2], True)):
            for outcome in ('passed', 'lost'):
                out = self.rec('%s%s%s%d%s' % (rnd, need, picks, ok, outcome), picks, outcome, rnd, need=need)
                self.assertEqual('error' not in out, ok, (rnd, need, picks, outcome, out.get('error')))
        # The error names the count, and nothing was written for that run.
        self.assertIn('R1 needs exactly 2 picks', self.rec('Z', [2], 'lost')['error'])
        self.assertNotIn('Z', [h['run'] for h in self.call(op='lookup', board=board(1))['history']])

    def test_results_are_inferred_only_for_the_picks_that_were_needed(self):
        missed = lambda out: [c['name'] for c in out['cards'] if c['missed']]
        self.assertEqual(missed(self.rec('A', [2, 3], 'lost')), [])
        self.assertEqual(missed(self.rec('B', [2], 'lost', 2)), ['LeBron James'])
        self.assertEqual(missed(self.rec('C', [4, 5], 'lost', 3, need=2)), [])
        # Too many picks on a rung that the next round proves passed.
        self.rec('D', [2, 3], 'unknown', 4)
        self.call(op='sight', board=board(5, 20.5, 100), run=dict(id='D'))
        out = self.call(op='lookup', board=board(4))
        self.assertEqual((out['answer'], out['history'][-1]['outcome']), ([], 'passed'))
        # A later frame can raise the count, never lower it.
        self.call(op='sight', board=board(6), run=dict(id='E'), need=2)
        self.call(op='sight', board=board(6), run=dict(id='E'), need=1)
        db = book.connect(self.path)
        self.assertEqual(db.execute("SELECT need FROM run_rungs WHERE run='E'").fetchone()[0], 2)
        db.close()

    def test_contradictory_outcomes_are_rejected(self):
        self.assertIn('not passed', self.rec('A', [2, 3], 'passed', results={token(3): 'missed'})['error'])
        self.assertIn('not lost', self.rec('A', [2, 3], 'lost', results={token(2): 'cleared', token(3): 'cleared'})['error'])
        self.assertIn('not lost', self.rec('A', [2], 'lost', 2, results={token(2): 'cleared'})['error'])
        self.assertFalse(self.call(op='lookup', board=board(1))['known'])
        # The mark can also be an earlier one of the same run.
        self.rec('B', [2, 3], 'lost', results={token(3): 'missed'})
        self.assertIn('not passed', self.rec('B', [2, 3], 'passed')['error'])
        # A pick marked Missed is not called passed because a next round was seen.
        self.rec('C', [4, 5], 'unknown', results={token(4): 'missed'})
        self.call(op='sight', board=board(2, 20.5, 100), run=dict(id='C'))
        out = self.call(op='lookup', board=board(1), run=dict(id='C'))
        self.assertEqual((out['current']['outcome'], 'P6' in out['answer']), ('unknown', False))

    def test_a_run_never_verifies_its_own_board(self):
        out = self.rec('A', [2, 3], 'passed', results={token(7): 'cleared'})
        self.assertEqual((out['exact'], out['earlier'], self.verified(out)), (False, 0, []))
        self.assertEqual([c['name'] for c in out['cards'] if c['earlier']], [])
        self.assertEqual(self.verified(self.call(op='sight', board=board(1), run=dict(id='A'))), [])
        for op in ('sight', 'lookup'):
            later = self.call(op=op, board=board(1), run=dict(id='B'))
            self.assertEqual(self.verified(later), ['LeBron James', "De'Aaron Fox", 'P8'])
        # Its own loss still contradicts an earlier answer.
        self.assertEqual(self.rec('B', [2, 3], 'lost')['conflicts'], ['LeBron James', "De'Aaron Fox"])

    def test_a_lookup_writes_nothing_and_answers_like_a_sighting(self):
        self.rec('A', [2, 3], 'passed')
        dump = lambda: '\n'.join(sqlite3.connect(self.path).iterdump())
        before = dump()
        found = self.call(op='lookup', board=board(1))
        new = self.call(op='lookup', board=board(3))
        self.assertEqual(dump(), before)
        self.assertEqual((new['known'], new['exact'], new['cards'], new['conflicts'], new['earlier']), (False, False, [], [], 0))
        seen = self.call(op='sight', board=board(1), run=dict(id='B'))
        for field in ('exact', 'cards', 'answer', 'conflicts', 'earlier', 'unlogged'):
            self.assertEqual(found[field], seen[field], field)

    def test_the_newest_run_comes_back_as_it_was_read(self):
        self.assertEqual(self.call(op='recent'), dict(run=None, rungs=[]))
        flipped = board(1)
        flipped['cards'].reverse()
        flipped['cards'][0]['ppg'] = None
        self.rec('A', [2, 3], 'passed')
        self.call(op='sight', board=flipped, run=dict(id='B'))  # the same board, read in another order
        self.call(op='record', board=flipped, run=dict(id='B'), picks=[token(0), token(1)], outcome='unknown')
        self.call(op='sight', board=board(2, 20.5, 100), run=dict(id='B'), need=1)
        self.call(op='doubt', run=dict(id='B'), round=2, on=True)
        # Logging an older run does not make it the newest one.
        self.rec('A', [2, 3], 'passed')
        dump = lambda: '\n'.join(sqlite3.connect(self.path).iterdump())
        before = dump()
        found = self.call(op='recent')
        self.assertEqual(dump(), before)
        self.assertEqual((found['run']['id'], found['run']['outcome']), ('B', 'unknown'))
        first, second = found['rungs']
        strip = lambda b: [(c['pid'], c['era'], c['ppg'], c['pace'], 'Avg' if c['defense'] == 'Med' else c['defense'], c['minutes']) for c in b['cards']]
        self.assertEqual(strip(first['board']), strip(flipped))
        self.assertEqual((first['board']['ordered'], first['need'], first['doubt']), (True, 2, False))
        self.assertEqual((first['reply']['current']['picks'], first['reply']['current']['outcome']), ([token(0), token(1)], 'passed'))
        self.assertEqual(strip(second['board']), strip(board(2, 20.5, 100)))
        self.assertEqual((second['need'], second['doubt'], second['reply']['current']['outcome']), (1, True, 'unknown'))
        self.assertEqual(first['reply'], self.call(op='lookup', board=first['board'], run=dict(id='B')))
        self.call(op='doubt', run=dict(id='B'), round=2, on=False)
        self.assertFalse(self.call(op='recent')['rungs'][1]['doubt'])

    def test_the_solved_list_follows_the_panel(self):
        def solved():
            env = dict(os.environ, CHALK_LADDER_BOOK=self.path)
            return subprocess.run([sys.executable, book.__file__, 'solved'], env=env, capture_output=True, text=True, check=True).stdout
        self.rec('A', [2, 3], 'lost', results={token(2): 'cleared', token(3): 'missed'})
        self.assertEqual(solved(), '')  # R1 needs two
        self.rec('B', [2, 7], 'passed')
        self.assertIn('LeBron James, P8', solved())
        guess = dict(board(2), ordered=None)
        self.call(op='record', board=guess, run=dict(id='C'), picks=[token(4)], outcome='passed')
        blank = board(3)
        blank['cards'][5]['ppg'] = None
        self.call(op='record', board=blank, run=dict(id='D'), picks=[token(4)], outcome='passed')
        self.assertEqual(solved().count('cleared:'), 1)  # order or PPG never proven
        self.rec('E', [2, 7], 'lost')
        self.assertEqual(solved(), '')

    def test_calls_at_the_same_time_wait_for_each_other(self):
        env = dict(os.environ, CHALK_LADDER_BOOK=self.path)
        jobs = []
        for i in range(48):
            command = dict(op='sight', board=board(1 + i % 8), run=dict(id='run%d' % (i // 8)))
            jobs.append(json.dumps(command))
        def one(text):
            out = subprocess.run([sys.executable, '-I', book.__file__], input=text, env=env, capture_output=True, text=True)
            return out.returncode, out.stderr[-200:], 'error' in (out.stdout or 'error')
        with ThreadPoolExecutor(12) as pool:
            done = list(pool.map(one, jobs))
        self.assertEqual([d for d in done if d != (0, '', False)], [])
        stats = self.call(op='stats')
        self.assertEqual((stats['rungs'], stats['runs']), (8, 6))
        self.assertEqual([self.call(op='lookup', board=board(r))['seen'] for r in range(1, 9)], [6] * 8)


class GameScreensTest(unittest.TestCase):
    """1.14.2: results, picks and run endings read from the game's own screens."""
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, 'book.sqlite')

    def tearDown(self):
        self.dir.cleanup()

    def call(self, **command):
        return book.handle(command, self.path)

    def rows(self, sql, *args):
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        try:
            return [dict(r) for r in db.execute(sql, args)]
        finally:
            db.close()

    def play(self, run, rounds, shift=100):
        """Boards R1..rounds of one run, each seen live. Later rounds use other players."""
        for n in range(1, rounds + 1):
            self.assertNotIn('error', self.call(op='sight', board=board(n, 16.5 + n, shift * (n - 1)), run=dict(id=run)))

    def outcomes(self, run):
        return {r['round']: r['outcome'] for r in self.rows('SELECT round, outcome FROM run_rungs WHERE run=? ORDER BY round', run)}

    def test_a_pick_card_logs_the_pick_and_its_result(self):
        self.play('A', 2)
        r2 = board(2, 18.5, 100)
        out = self.call(op='screen', board=r2, run=dict(id='A'), picks=[token(3, 100)],
                        results={token(3, 100): dict(result='missed', points=15, date='2005-12-26', matchup='WAS vs LAL',
                                                     box={'min': '39', 'fg': '7/21'}, **{'from': 'pick'})})
        self.assertNotIn('error', out)
        self.assertEqual(out['current']['picks'], [token(3, 100)])
        self.assertEqual(out['current']['results'][token(3, 100)], dict(result='missed', points=15, screen=True))
        self.assertEqual(self.outcomes('A'), {1: 'passed', 2: 'lost'})
        self.assertEqual(self.rows('SELECT outcome FROM runs')[0]['outcome'], 'lost')
        row = self.rows('SELECT * FROM card_results WHERE source=?', 'screen')[0]
        self.assertEqual((row['game_date'], json.loads(row['detail'])),
                         ('2005-12-26', {'matchup': 'WAS vs LAL', 'box': {'min': '39', 'fg': '7/21'}, 'from': 'pick'}))
        self.assertIsNotNone(row['time'])

    def test_r1_needs_both_cards_before_it_is_passed(self):
        self.play('A', 1)
        one = self.call(op='screen', board=board(1, 17.5), run=dict(id='A'), picks=[token(2)],
                        results={token(2): dict(result='cleared', points=26)})
        self.assertEqual(self.outcomes('A'), {1: 'unknown'})
        self.call(op='screen', board=board(1, 17.5), run=dict(id='A'), picks=[token(3)],
                  results={token(3): dict(result='cleared', points=24)})
        self.assertEqual(self.outcomes('A'), {1: 'passed'})
        self.assertEqual(json.loads(self.rows('SELECT picks FROM run_rungs')[0]['picks']), [token(2), token(3)])
        # A third card can never be a pick of R1.
        third = self.call(op='screen', board=board(1, 17.5), run=dict(id='A'), picks=[token(4)],
                          results={token(4): dict(result='cleared', points=30)})
        self.assertIn('picks', third['kept'])
        self.assertEqual(json.loads(self.rows('SELECT picks FROM run_rungs')[0]['picks']), [token(2), token(3)])
        self.assertNotIn('error', one)

    def test_see_who_won_marks_every_card(self):
        self.play('A', 1)
        cleared = {token(i): dict(result='cleared', points=20 + i, date='2014-03-01') for i in (0, 4, 8)}
        missed = {token(i): dict(result='missed') for i in range(10) if i not in (0, 4, 8)}
        out = self.call(op='screen', board=board(1, 17.5), run=dict(id='A'), results={**cleared, **missed})
        self.assertNotIn('error', out)
        states = {c['token']: c['status'] for c in out['cards']}
        self.assertEqual([t for t, v in states.items() if v == 'cleared'], [token(0), token(4), token(8)])
        self.assertEqual(sum(v == 'missed' for v in states.values()), 7)
        self.assertEqual(self.outcomes('A'), {1: 'unknown'})  # no pick known yet

    def test_a_screen_never_overrides_what_was_typed(self):
        self.play('A', 1)
        self.call(op='record', board=board(1, 17.5), run=dict(id='A'), picks=[], outcome='unknown',
                  results={token(5): 'cleared'}, points={token(5): 22})
        out = self.call(op='screen', board=board(1, 17.5), run=dict(id='A'), results={token(5): dict(result='missed', points=12)})
        self.assertEqual(out['kept'], [token(5)])
        self.assertEqual(out['current']['results'][token(5)], dict(result='cleared', points=22))

    def test_screens_that_do_not_fit_are_refused(self):
        self.play('A', 2)
        r2 = board(2, 18.5, 100)
        # Points on the wrong side of the line.
        self.assertIn('error', self.call(op='screen', board=r2, run=dict(id='A'), results={token(1, 100): dict(result='cleared', points=12)}))
        # Another board for this round.
        self.assertIn('error', self.call(op='screen', board=board(2, 19.5, 100), run=dict(id='A'), results={}))
        # A card that is not on the board.
        self.assertIn('error', self.call(op='screen', board=r2, run=dict(id='A'), picks=[token(1)]))
        # R1 was passed, so a missed pick there is a misread.
        bad = self.call(op='screen', board=board(1, 17.5), run=dict(id='A'), picks=[token(2), token(3)],
                        results={token(2): dict(result='missed', points=10)})
        self.assertIn('error', bad)
        self.assertEqual(self.rows("SELECT COUNT(*) n FROM card_results WHERE source='screen'")[0]['n'], 0)

    def test_a_loss_ends_the_run_and_passes_the_rounds_won(self):
        self.play('A', 3)
        picks = {'1': [token(2), token(3)], '2': [token(4, 100)], '3': [token(0, 200)]}
        out = self.call(op='ended', run=dict(id='A'), won=2, outcome='lost', payout=0, picks=picks)
        self.assertEqual(out['rungs'], {'1': 'passed', '2': 'passed', '3': 'lost'} if isinstance(next(iter(out['rungs'])), str)
                         else {1: 'passed', 2: 'passed', 3: 'lost'})
        run = self.rows('SELECT * FROM runs')[0]
        self.assertEqual((run['outcome'], run['won'], run['payout']), ('lost', 2, 0.0))
        self.assertEqual([json.loads(r['picks']) for r in self.rows('SELECT picks FROM run_rungs ORDER BY round')],
                         [picks['1'], picks['2'], picks['3']])
        # R2 passed with its one pick: that card cleared. R3 lost with its one pick: missed.
        inferred = {r['token']: r['result'] for r in self.rows("SELECT token, result FROM card_results WHERE source='pick'")}
        self.assertEqual(inferred, {token(2): 'cleared', token(3): 'cleared', token(4, 100): 'cleared', token(0, 200): 'missed'})
        # The same screen again changes nothing.
        self.assertNotIn('error', self.call(op='ended', run=dict(id='A'), won=2, outcome='lost', payout=0, picks=picks))
        # A run that was lost cannot be continued.
        self.play('B', 1, 1000)
        refused = self.call(op='link', into='A', run=dict(id='B'), board=board(1, 17.5, 0))
        self.assertIn('error', refused)

    def test_a_cash_out_leaves_the_next_board_unplayed(self):
        self.play('A', 4)
        out = self.call(op='ended', run=dict(id='A'), won=3, outcome='cashed', payout=27.5)
        self.assertNotIn('error', out)
        self.assertEqual(self.outcomes('A'), {1: 'passed', 2: 'passed', 3: 'passed', 4: 'unknown'})
        run = self.rows('SELECT * FROM runs')[0]
        self.assertEqual((run['outcome'], run['won'], run['payout']), ('cashed', 3, 27.5))
        recent = self.call(op='recent')
        self.assertEqual(recent['run']['outcome'], 'cashed')

    def test_free_play_cash_out_keeps_the_multiplier(self):
        # 1.14.4: free play pays the rung's multiplier ("2X" after R2), stored as 2 with free=1.
        self.play('A', 3)
        self.assertIn('error', self.call(op='ended', run=dict(id='A'), won=2, outcome='cashed', payout=1.25, free=True))
        out = self.call(op='ended', run=dict(id='A'), won=2, outcome='cashed', payout=2, free=True)
        self.assertNotIn('error', out)
        self.assertTrue(out['free'])
        run = self.rows('SELECT * FROM runs')[0]
        self.assertEqual((run['outcome'], run['won'], run['payout'], run['free']), ('cashed', 2, 2.0, 1))
        self.assertEqual(self.outcomes('A'), {1: 'passed', 2: 'passed', 3: 'unknown'})
        # All eight won pays 100X; a free loss pays nothing and is not marked free.
        self.play('B', 8, 1000)
        self.assertNotIn('error', self.call(op='ended', run=dict(id='B'), won=8, outcome='cashed', payout=100, free=True))
        self.play('C', 2, 2000)
        self.assertNotIn('error', self.call(op='ended', run=dict(id='C'), won=1, outcome='lost', payout=0, free=True))
        self.assertEqual({r['id']: r['free'] for r in self.rows('SELECT id, free FROM runs')}, {'A': 1, 'B': 1, 'C': None})

    def test_the_count_that_cleared_is_kept_without_the_list(self):
        # 1.14.4: "+N See who won" on a miss (N+3) or "No other players cleared" (0):
        # how many of the board cleared, saved even when the list is never opened.
        self.play('A', 2)
        r2 = board(2, 18.5, 100)
        miss = {token(3, 100): dict(result='missed', points=15)}
        out = self.call(op='screen', board=r2, run=dict(id='A'), picks=[token(3, 100)], results=miss, winners=5)
        self.assertNotIn('error', out)
        self.assertEqual(self.rows('SELECT winners FROM run_rungs WHERE round=2')[0]['winners'], 5)
        # The first count stays; another one is noted and kept out.
        again = self.call(op='screen', board=r2, run=dict(id='A'), results={}, winners=4)
        self.assertIn('winners', again['kept'])
        self.assertEqual(self.rows('SELECT winners FROM run_rungs WHERE round=2')[0]['winners'], 5)
        # R1 has none yet; a count can't be over ten, negative or not a whole number.
        self.assertIsNone(self.rows('SELECT winners FROM run_rungs WHERE round=1')[0]['winners'])
        for bad in (11, -1, 2.5, True, '5'):
            self.assertIn('error', self.call(op='screen', board=board(1, 17.5), run=dict(id='A'), results={}, winners=bad), bad)
        # Fewer than the cards known to have cleared, or more than could have: misread.
        self.play('B', 1, 1000)
        r1 = board(1, 17.5, 0)
        both = {token(i): dict(result='cleared', points=20) for i in (1, 2)}
        self.call(op='screen', board=r1, run=dict(id='B'), picks=[token(1), token(2)], results=both)
        self.assertIn('winners', self.call(op='screen', board=r1, run=dict(id='B'), results={}, winners=1)['kept'])
        nine = {token(i): dict(result='missed') for i in range(3, 10)}
        self.call(op='screen', board=r1, run=dict(id='B'), results=nine)
        self.assertIn('winners', self.call(op='screen', board=r1, run=dict(id='B'), results={}, winners=4)['kept'])
        self.assertIsNone(self.rows("SELECT winners FROM run_rungs WHERE run='B'")[0]['winners'])
        self.assertNotIn('winners', self.call(op='screen', board=r1, run=dict(id='B'), results={}, winners=3)['kept'])
        self.assertEqual(self.rows("SELECT winners FROM run_rungs WHERE run='B'")[0]['winners'], 3)
        # The runs export has it, then partial and unplaced (1.14.5) as the last columns.
        db = book.connect(self.path)
        try:
            out = io.StringIO()
            book.export_runs(db, out)
        finally:
            db.close()
        rows = list(csv.reader(io.StringIO(out.getvalue())))
        self.assertEqual(rows[0][-3:], ['winners', 'partial', 'unplaced'])
        self.assertEqual(sorted(r[-3] for r in rows[1:]), ['', '3', '5'])

    def test_a_later_round_passes_every_earlier_one(self):
        # 1.14.4 keeps a run whole when Lens never read a round's board: R4 passes R1 and R2 too.
        for n in (1, 2, 4):
            self.assertNotIn('error', self.call(op='sight', board=board(n, 16.5 + n, 100 * (n - 1)), run=dict(id='A')))
        self.assertEqual(self.outcomes('A'), {1: 'passed', 2: 'passed', 4: 'unknown'})

    def test_real_odds_count_every_round_with_a_result_since_the_first_ended_run(self):
        # Before any run has an end (Lens before 1.14.2 saved no loss), nothing counts.
        self.play('old', 3, 10)
        out = self.call(op='rounds')
        self.assertIsNone(out['since'])
        self.assertEqual([r['games'] for r in out['rounds']], [0] * 8)
        self.assertEqual(out['minimum'], book.REAL_ODDS_MIN)
        # Then: A lost R3, B cashed out after R2 (R3 never played), C still open at R2.
        book.REAL_ODDS_MIN, minimum = 2, book.REAL_ODDS_MIN
        try:
            self.play('A', 3, 1000)
            self.assertNotIn('error', self.call(op='ended', run=dict(id='A'), won=2, outcome='lost', payout=0))
            self.play('B', 3, 2000)
            self.assertNotIn('error', self.call(op='ended', run=dict(id='B'), won=2, outcome='cashed', payout=10))
            self.play('C', 2, 3000)
            live = self.call(op='rounds')
            # Then D starts: C was left at R2 with no result.
            self.play('D', 1, 4000)
            out = self.call(op='rounds')
        finally:
            book.REAL_ODDS_MIN = minimum
        rounds = {r['round']: r for r in out['rounds']}
        self.assertEqual([(rounds[n]['passed'], rounds[n]['lost']) for n in (1, 2, 3)], [(3, 0), (2, 0), (0, 1)])
        self.assertEqual((rounds[1]['rate'], rounds[2]['rate'], rounds[3]['rate']), (1.0, 1.0, None))
        self.assertEqual((rounds[1]['reach'], rounds[3]['reach'], rounds[4]['reach']), (1.0, 1.0, None))
        self.assertEqual(live['rounds'], out['rounds'])
        # While C's R2 is on screen it is not done, so not left out (UI audit 1.14.4);
        # once D starts it has no result. D's R1 on screen is not left out; B's unplayed
        # R3 never is; the old run is before.
        self.assertEqual((live['left_out'], out['left_out']), (0, 1))
        self.assertIsNone(out['all8'])

    def test_a_payout_counting_up_turns_the_loss_into_a_cash_out(self):
        self.play('A', 3)
        self.call(op='ended', run=dict(id='A'), won=2, outcome='lost', payout=0)
        self.assertEqual(self.outcomes('A')[3], 'lost')
        out = self.call(op='ended', run=dict(id='A'), won=2, outcome='cashed', payout=10)
        self.assertNotIn('error', out)
        self.assertEqual(self.outcomes('A'), {1: 'passed', 2: 'passed', 3: 'unknown'})
        self.assertEqual(self.rows('SELECT outcome FROM runs')[0]['outcome'], 'cashed')
        # But not back, and never another count of rounds.
        self.assertIn('error', self.call(op='ended', run=dict(id='A'), won=2, outcome='lost', payout=0))
        self.assertIn('error', self.call(op='ended', run=dict(id='A'), won=3, outcome='cashed', payout=16.25))

    def test_an_end_screen_that_does_not_fit_the_run_is_refused(self):
        self.play('A', 4)
        self.assertIn('error', self.call(op='ended', run=dict(id='A'), won=1, outcome='lost', payout=0))  # R4 was on screen
        self.assertIn('error', self.call(op='ended', run=dict(id='A'), won=3, outcome='lost', payout=5))  # a loss pays $0
        self.assertIn('error', self.call(op='ended', run=dict(id='A'), won=0, outcome='cashed', payout=5))
        self.assertIn('error', self.call(op='ended', run=dict(id='nobody'), won=3, outcome='lost', payout=0))
        self.call(op='record', board=board(2, 18.5, 100), run=dict(id='A'), picks=[token(1, 100)], outcome='lost')
        self.assertIn('error', self.call(op='ended', run=dict(id='A'), won=3, outcome='lost', payout=0))  # R2 was lost
        self.assertEqual(self.rows('SELECT won FROM runs')[0]['won'], None)

    def test_a_ladder_pick_never_replaces_a_logged_one(self):
        self.play('A', 2)
        self.call(op='record', board=board(2, 18.5, 100), run=dict(id='A'), picks=[token(1, 100)], outcome='unknown')
        self.call(op='ended', run=dict(id='A'), won=1, outcome='lost', payout=0, picks={'2': [token(5, 100)], '1': [token(2)]})
        self.assertEqual([json.loads(r['picks']) for r in self.rows('SELECT picks FROM run_rungs ORDER BY round')],
                         [[], [token(1, 100)]])  # R1 needs two picks; R2 keeps the logged one

    def test_a_cash_out_is_refused_when_the_next_round_was_played(self):
        # Audit 1142: GAME OVER read as $0, then its last still frame misread as $6.
        self.play('A', 3)
        r3 = board(3, 19.5, 200)
        self.call(op='screen', board=r3, run=dict(id='A'), picks=[token(0, 200)],
                  results={token(0, 200): dict(result='missed', points=12)})
        self.assertNotIn('error', self.call(op='ended', run=dict(id='A'), won=2, outcome='lost', payout=0))
        self.assertIn('error', self.call(op='ended', run=dict(id='A'), won=2, outcome='cashed', payout=6))
        run = self.rows('SELECT * FROM runs')[0]
        self.assertEqual((run['outcome'], run['won'], run['payout']), ('lost', 2, 0.0))
        self.assertEqual(self.outcomes('A'), {1: 'passed', 2: 'passed', 3: 'lost'})
        # The same with only See who won read for R3, and with R3 typed in as lost.
        self.play('B', 3, 1000)
        self.call(op='screen', board=board(3, 19.5, 2000), run=dict(id='B'),
                  results={token(4, 2000): dict(result='cleared', points=30)})
        self.assertIn('error', self.call(op='ended', run=dict(id='B'), won=2, outcome='cashed', payout=10))
        self.play('C', 3, 3000)
        self.call(op='record', board=board(3, 19.5, 6000), run=dict(id='C'), picks=[token(1, 6000)], outcome='lost')
        self.assertIn('error', self.call(op='ended', run=dict(id='C'), won=2, outcome='cashed', payout=10))
        # A board only seen, never played, can still be cashed out from.
        self.play('D', 3, 4000)
        self.assertNotIn('error', self.call(op='ended', run=dict(id='D'), won=2, outcome='cashed', payout=10))

    def test_the_ladder_completes_r1_when_one_pick_card_was_read(self):
        self.play('A', 1)
        self.call(op='screen', board=board(1, 17.5), run=dict(id='A'), picks=[token(3)],
                  results={token(3): dict(result='missed', points=11)})
        self.call(op='ended', run=dict(id='A'), won=0, outcome='lost', payout=0, picks={'1': [token(2), token(3)]})
        self.assertEqual(json.loads(self.rows('SELECT picks FROM run_rungs')[0]['picks']), [token(3), token(2)])
        # A ladder that does not name the logged pick changes nothing.
        self.play('B', 1)
        self.call(op='screen', board=board(1, 17.5), run=dict(id='B'), picks=[token(3)],
                  results={token(3): dict(result='missed', points=11)})
        self.call(op='ended', run=dict(id='B'), won=0, outcome='lost', payout=0, picks={'1': [token(2), token(4)]})
        self.assertEqual(json.loads(self.rows("SELECT picks FROM run_rungs WHERE run='B'")[0]['picks']), [token(3)])

    def test_doubted_rounds_are_not_passed_by_the_end_screen(self):
        self.play('A', 2)
        self.call(op='doubt', run=dict(id='A'), round=2, on=True)
        self.call(op='sight', board=board(3, 19.5, 200), run=dict(id='A'), doubt=[2])
        self.call(op='ended', run=dict(id='A'), won=2, outcome='lost', payout=0, doubt=[2])
        self.assertEqual(self.outcomes('A'), {1: 'passed', 2: 'unknown', 3: 'lost'})

    def test_odds_are_kept_beside_the_board(self):
        self.play('A', 1)
        shown = dict(cards={token(2): dict(typical=0.6512, h=0.712, est=None, w=0.55, w_games=8.24, n=14, over=10, mark='top', cushion=4.5),
                            token(3): dict(typical=0.62, h=0.66, n=9, over=6, mark='near', cushion=-2),
                            token(4): dict(typical=0.5, cushion=4.3), token(5): dict(typical=0.5, cushion=True),
                            token(6): dict(typical=0.5, cushion=250), token(7): dict(typical=0.5, cushion='3')},
                     metric='Typical', both=0.4)
        self.assertEqual(self.call(op='odds', board=board(1, 17.5), run=dict(id='A'), odds=shown), {})
        kept = json.loads(self.rows('SELECT odds FROM rung_odds')[0]['odds'])
        self.assertEqual(kept['cards'][token(2)], dict(typical=0.6512, h=0.712, est=None, w=0.55, w_games=8.2, n=14, over=10, mark='top',
                                                       cushion=4.5))
        # The tie-break line is kept in half points; anything else is dropped.
        self.assertEqual([kept['cards'][token(i)]['cushion'] for i in range(3, 8)], [-2.0, None, None, None, None])
        self.assertEqual((kept['metric'], kept['both']), ('Typical', 0.4))
        self.assertIn('error', self.call(op='odds', board=board(1, 18.5), run=dict(id='A'), odds=shown))
        # A corrected reading of the rung drops the odds of the misread one.
        fixed = board(1, 17.5)
        fixed['cards'][9] = dict(fixed['cards'][9], minutes='High')
        self.call(op='sight', board=fixed, run=dict(id='A'))
        self.assertEqual(self.rows('SELECT COUNT(*) n FROM rung_odds')[0]['n'], 0)

    def test_the_player_log_counts_picks_by_player_and_era(self):
        # Two runs on the same two boards (R2 uses other players). Run A passes R1
        # and loses R2 on a tie it broke against the star; run B loses R1.
        def odds(rnd, shift, typical, h, star=None, cushion={}):
            return dict(cards={token(i, shift): dict(typical=typical.get(i, 0.4), h=h.get(i, 0.45), mark='top' if i == star else '',
                                                     cushion=cushion.get(i)) for i in range(10)}, metric='Typical', both=None)
        for run in ('A', 'B'):
            self.play(run, 1)
            self.call(op='odds', board=board(1, 17.5), run=dict(id=run), odds=odds(1, 0, {2: 0.7, 3: 0.6}, {}, 2))
        self.call(op='screen', board=board(1, 17.5), run=dict(id='A'), picks=[token(2), token(3)],
                  results={token(2): dict(result='cleared', points=26), token(3): dict(result='cleared', points=24)})
        self.call(op='sight', board=board(2, 18.5, 100), run=dict(id='A'))
        self.call(op='odds', board=board(2, 18.5, 100), run=dict(id='A'),
                  odds=odds(2, 100, {4: 0.672, 5: 0.668}, {4: 0.6, 5: 0.75}, 5, {4: 1.5, 5: 3}))
        self.call(op='screen', board=board(2, 18.5, 100), run=dict(id='A'), picks=[token(4, 100)],
                  results={token(4, 100): dict(result='missed', points=12), token(5, 100): dict(result='cleared', points=25)})
        self.call(op='screen', board=board(1, 17.5), run=dict(id='B'), picks=[token(2), token(9)],
                  results={token(2): dict(result='missed', points=11)})
        log = self.call(op='players')
        who = {p['pid']: p for p in log['players']}  # the R2 board's players have pid + 100
        bron = who[203]
        self.assertEqual((bron['name'], bron['era'], bron['boards'], bron['picked'], bron['passed'], bron['failed'], bron['typical']),
                         ('LeBron James', 2020, 2, 2, 1, 1, 70.0))
        self.assertEqual((who[210]['picked'], who[210]['open']), (1, 1))  # R1 lost with two picks: P10's result unknown
        self.assertEqual((who[204]['boards'], who[204]['picked'], who[204]['passed'], who[204]['skipped']), (2, 1, 1, 1))
        self.assertEqual(log['players'][0]['pid'], 203)
        self.assertEqual((who[305]['picked'], who[305]['failed'], who[305]['skipped']), (1, 1, 0))
        self.assertEqual((who[306]['skipped'], who[306]['skipped_cleared']), (1, 1))
        # 67.2% and 66.8% both show 67% on the badge: a tie. You took P5 (left, lower PPG, usually 1.5 over
        # the line) over the starred P6 (usually 3 over).
        self.assertEqual(log['tie_breaks'], dict(boards=1, star=0, star_shown=1, higher_h=0, h_differs=1, higher_ppg=0,
                                                 ppg_differs=1, higher_cushion=0, cushion_differs=1, left=1, passed=0, failed=1))
        tie = next(e for e in log['ties'] if e['tied'])
        self.assertEqual([(c['name'], c['cushion'], c['picked']) for c in tie['cards'] if c['typical'] == tie['top']],
                         [('P5', 1.5, True), ('P6', 3.0, False)])
        # Run B's second R1 pick (P10, 40%) was below the top two badges.
        self.assertEqual(log['below_top'], 1)
        self.assertEqual((log['rungs'], log['rungs_with_odds']), (3, 3))
        out = subprocess.run([sys.executable, '-I', os.path.join(os.path.dirname(book.__file__), 'ladder_book.py'), 'players'],
                             capture_output=True, text=True, env=dict(os.environ, CHALK_LADDER_BOOK=self.path))
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertTrue(out.stdout.startswith('name,era,pid,boards,picked,passed,failed'))
        self.assertIn('LeBron James,2020-24,203,2,2,1,1,0', out.stdout)

    def test_screen_results_move_with_a_joined_run(self):
        self.play('A', 1)
        self.call(op='sight', board=board(2, 18.5, 100), run=dict(id='B'))
        self.call(op='screen', board=board(2, 18.5, 100), run=dict(id='B'), picks=[token(6, 100)],
                  results={token(6, 100): dict(result='cleared', points=25, date='2018-04-01')})
        out = self.call(op='link', into='A', run=dict(id='B'), board=board(2, 18.5, 100))
        self.assertNotIn('error', out)
        row = self.rows("SELECT * FROM card_results WHERE source='screen'")[0]
        self.assertEqual((row['run'], row['game_date']), ('A', '2018-04-01'))


def part(rnd, line, keep, shift=0):
    """1.14.5: a board of which only the cards at these indexes were read."""
    b = board(rnd, line, shift)
    b['cards'] = [b['cards'][i] for i in keep]
    b['ordered'] = None
    b['partial'] = True
    return b


class PartialBoardTest(GameScreensTest):
    """1.14.5: a round that ended before all ten cards were read at once."""
    def test_a_partly_read_board_keeps_its_round_and_result(self):
        r1 = part(1, 17.5, range(8))
        out = self.call(op='sight', board=r1, run=dict(id='A'))
        self.assertNotIn('error', out)
        key = book.board(r1)[0]
        self.assertTrue(key.endswith('|partial'))
        self.assertEqual(self.rows('SELECT partial, ordered FROM rungs')[0], dict(partial=1, ordered=None))
        self.assertEqual(self.rows('SELECT COUNT(*) n FROM rung_cards')[0]['n'], 8)
        self.assertEqual(out['exact'], False)
        # Without the mark, fewer than ten cards are still refused; so are none,
        # or the same player twice.
        plain = dict(r1)
        plain.pop('partial')
        self.assertIn('error', self.call(op='sight', board=plain, run=dict(id='X')))
        self.assertIn('error', self.call(op='sight', board=part(1, 17.5, []), run=dict(id='X')))
        twice = part(1, 17.5, (0, 1))
        twice['cards'][1] = dict(twice['cards'][1], pid=twice['cards'][0]['pid'])
        self.assertIn('error', self.call(op='sight', board=twice, run=dict(id='X')))
        # The whole board read under the same round is another key.
        self.assertNotEqual(key, book.board(board(1, 17.5))[0])
        # The pick card: R1 lost, and so is the run.
        miss = self.call(op='screen', board=r1, run=dict(id='A'), picks=[token(2)], results={token(2): dict(result='missed', points=12)})
        self.assertNotIn('error', miss)
        self.assertEqual(self.outcomes('A'), {1: 'lost'})
        self.assertEqual(self.rows("SELECT outcome FROM runs WHERE id='A'")[0]['outcome'], 'lost')
        # Another run with the same cards read learns nothing from this one.
        again = self.call(op='sight', board=r1, run=dict(id='B'))
        self.assertEqual((again['earlier'], again['answer'], again['avoid'], again['exact'], again.get('seed')), (0, [], [], False, None))
        self.assertEqual([h['run'] for h in again['history']], ['B'])
        self.assertEqual(self.call(op='stats')['rungs_with_answer'], 0)
        db = book.connect(self.path)
        try:
            self.assertEqual(book.solved_names(db, key), [])
        finally:
            db.close()

    def test_a_pick_whose_card_was_not_read(self):
        self.play('A', 1)
        r2 = part(2, 18.5, (0, 1, 2, 3, 4), 100)
        self.call(op='sight', board=r2, run=dict(id='A'))
        out = self.call(op='screen', board=r2, run=dict(id='A'), picks=[], results={},
                        unplaced=[dict(name='Kobe Bryant', result='missed', points=12, date='2006-01-22', **{'from': 'pick'})])
        self.assertNotIn('error', out)
        self.assertEqual(self.outcomes('A'), {1: 'passed', 2: 'lost'})
        self.assertEqual(json.loads(self.rows('SELECT unplaced FROM run_rungs WHERE round=2')[0]['unplaced']),
                         [dict(name='Kobe Bryant', result='missed', points=12, date='2006-01-22', **{'from': 'pick'})])
        # The same name with another result: the first stays and the other is noted.
        same = self.call(op='screen', board=r2, run=dict(id='A'), unplaced=[dict(name='kobe  bryant', result='cleared', points=30)])
        self.assertEqual(same['kept'], ['kobe  bryant'])
        self.assertEqual([u['result'] for u in json.loads(self.rows('SELECT unplaced FROM run_rungs WHERE round=2')[0]['unplaced'])], ['missed'])
        self.assertEqual(self.outcomes('A'), {1: 'passed', 2: 'lost'})
        # A board read whole never takes one.
        self.play('C', 1)
        self.assertIn('error', self.call(op='screen', board=board(1, 17.5), run=dict(id='C'), unplaced=[dict(name='Kobe Bryant', result='missed')]))
        # Points on the wrong side of the line, or no name: refused.
        self.call(op='sight', board=part(1, 17.5, (5, 6)), run=dict(id='D'))
        for bad in ([dict(name='Kobe Bryant', result='missed', points=30)], [dict(name='', result='missed')], [dict(result='cleared')], 'Kobe'):
            self.assertIn('error', self.call(op='screen', board=part(1, 17.5, (5, 6)), run=dict(id='D'), unplaced=bad), bad)
        # R1 asks for two: a pick on the board and one that is not, both cleared.
        self.call(op='screen', board=part(1, 17.5, (5, 6)), run=dict(id='D'), picks=[token(5)], results={token(5): dict(result='cleared', points=20)})
        self.assertEqual(self.outcomes('D'), {1: 'unknown'})
        both = self.call(op='screen', board=part(1, 17.5, (5, 6)), run=dict(id='D'), unplaced=[dict(name='Kobe Bryant', result='cleared', points=31)])
        self.assertNotIn('error', both)
        self.assertEqual(self.outcomes('D'), {1: 'passed'})
        # A third pick can't join them.
        third = self.call(op='screen', board=part(1, 17.5, (5, 6)), run=dict(id='D'), unplaced=[dict(name='Tim Duncan', result='cleared', points=25)])
        self.assertIn('picks', third['kept'])
        self.assertEqual(len(json.loads(self.rows("SELECT unplaced FROM run_rungs WHERE run='D'")[0]['unplaced'])), 1)
        # No sheet asks to log picks on a partly read board.
        self.call(op='sight', board=part(1, 17.5, (7,)), run=dict(id='E'))
        nxt = self.call(op='sight', board=board(2, 18.5, 100), run=dict(id='E'))
        self.assertEqual(nxt['unlogged'], [])
        # The runs export marks the board and names the picks not read.
        db = book.connect(self.path)
        try:
            out = io.StringIO()
            book.export_runs(db, out)
        finally:
            db.close()
        rows = [r for r in csv.DictReader(io.StringIO(out.getvalue()))]
        a2 = next(r for r in rows if r['run'] == 'A' and r['round'] == '2')
        self.assertEqual((a2['partial'], a2['unplaced'], a2['rung']), ('1', 'Kobe Bryant missed', 'lost'))
        a1 = next(r for r in rows if r['run'] == 'A' and r['round'] == '1')
        self.assertEqual((a1['partial'], a1['unplaced']), ('', ''))

    def test_the_whole_board_replaces_a_partial_one(self):
        self.play('A', 1)
        r2 = part(2, 18.5, (1, 3, 5), 100)
        self.call(op='sight', board=r2, run=dict(id='A'))
        self.call(op='screen', board=r2, run=dict(id='A'), picks=[token(3, 100)], results={token(3, 100): dict(result='cleared', points=22)})
        self.assertEqual(self.outcomes('A'), {1: 'passed', 2: 'passed'})
        out = self.call(op='sight', board=board(2, 18.5, 100), run=dict(id='A'))
        self.assertEqual((out['current']['picks'], out['current']['outcome']), ([token(3, 100)], 'passed'))
        self.assertEqual(out['current']['results'], {token(3, 100): dict(result='cleared', points=22, screen=True)})
        self.assertEqual(self.rows('SELECT COUNT(*) n FROM rungs WHERE partial=1')[0]['n'], 0)
        self.assertEqual(self.rows("SELECT COUNT(*) n FROM run_reads WHERE key LIKE '%|partial'")[0]['n'], 0)

    def test_a_pick_kept_by_name_finds_its_card_on_the_whole_board(self):
        # Short-board audit B, S1: the pick's card was not read on the partial
        # board, so the game's result was kept by name. Once the whole board is
        # read, it is a pick of that card, with the result the game showed.
        self.play('A', 1)
        r2 = part(2, 18.5, (1, 3, 5), 100)
        self.call(op='sight', board=r2, run=dict(id='A'))
        self.call(op='screen', board=r2, run=dict(id='A'),
                  unplaced=[dict(name='L. James', result='cleared', points=30, date='2020-01-05', **{'from': 'pick'})])
        self.assertEqual(self.outcomes('A'), {1: 'passed', 2: 'passed'})
        out = self.call(op='sight', board=board(2, 18.5, 100), run=dict(id='A'))
        self.assertEqual((out['current']['picks'], out['current']['outcome']), ([token(2, 100)], 'passed'))
        self.assertEqual(out['current']['results'][token(2, 100)]['result'], 'cleared')
        row = self.rows("SELECT picks, unplaced FROM run_rungs WHERE run='A' AND round=2")[0]
        self.assertEqual((json.loads(row['picks']), row['unplaced']), ([token(2, 100)], None))
        said = self.rows("SELECT result, points, source, game_date FROM card_results WHERE run='A' AND token=?", token(2, 100))
        self.assertEqual([dict(r) for r in said], [dict(result='cleared', points=30, source='screen', game_date='2020-01-05')])
        self.assertIn('LeBron James', [p['name'] for p in self.call(op='players')['players']])
        # The WINNER card read again on the whole board agrees and is not refused.
        again = self.call(op='screen', board=board(2, 18.5, 100), run=dict(id='A'), picks=[token(2, 100)],
                          results={token(2, 100): dict(result='cleared', points=30)})
        self.assertNotIn('error', again)
        # A name that fits no card of the whole board stays by name.
        self.play('B', 1)
        r2 = part(2, 18.5, (1, 3, 5), 400)
        self.call(op='sight', board=r2, run=dict(id='B'))
        self.call(op='screen', board=r2, run=dict(id='B'), unplaced=[dict(name='Kobe Bryant', result='cleared', points=30)])
        self.call(op='sight', board=board(2, 18.5, 400), run=dict(id='B'))
        row = self.rows("SELECT picks, unplaced FROM run_rungs WHERE run='B' AND round=2")[0]
        self.assertEqual((json.loads(row['picks']), [u['name'] for u in json.loads(row['unplaced'])]), ([], ['Kobe Bryant']))

    def test_a_part_read_board_takes_a_winners_count_up_to_ten(self):
        # Round-label audit B (seen in passing): "+7 See who won" on a board of
        # which six cards were read is the game's count of ten, not a misread.
        self.play('A', 1)
        r2 = part(2, 18.5, range(6), 100)
        self.call(op='sight', board=r2, run=dict(id='A'))
        out = self.call(op='screen', board=r2, run=dict(id='A'), picks=[token(4, 100)],
                        results={token(4, 100): dict(result='missed', points=12)}, winners=7)
        self.assertNotIn('error', out)
        row = self.rows("SELECT picks, outcome, winners FROM run_rungs WHERE run='A' AND round=2")[0]
        self.assertEqual((json.loads(row['picks']), row['outcome'], row['winners']), ([token(4, 100)], 'lost', 7))
        # Above ten, or above what may have cleared, is still a misread.
        self.assertIn('error', self.call(op='screen', board=r2, run=dict(id='A'), winners=11))
        self.play('B', 1)
        self.call(op='sight', board=r2, run=dict(id='B'))
        self.call(op='screen', board=r2, run=dict(id='B'), picks=[token(4, 100)],
                  results={token(4, 100): dict(result='missed', points=12)}, winners=10)
        self.assertIsNone(self.rows("SELECT winners FROM run_rungs WHERE run='B' AND round=2")[0]['winners'])
        # A whole board keeps its own limit.
        self.play('C', 1)
        self.assertIn('error', self.call(op='screen', board=board(2, 18.5, 100), run=dict(id='C'), winners=11))

    def test_the_end_screen_names_a_pick_that_was_not_read(self):
        r1 = part(1, 17.5, (0, 1, 2, 3, 4, 5, 6))
        self.call(op='sight', board=r1, run=dict(id='A'))
        self.call(op='sight', board=board(2, 18.5, 100), run=dict(id='A'))
        out = self.call(op='ended', run=dict(id='A'), won=1, outcome='lost', payout=0,
                        picks={'1': [token(2)], '2': [token(4, 100)]}, unplaced={'1': ['Kobe Bryant', 'kobe bryant']})
        self.assertNotIn('error', out)
        row = self.rows('SELECT picks, unplaced, outcome FROM run_rungs WHERE round=1')[0]
        self.assertEqual((json.loads(row['picks']), json.loads(row['unplaced']), row['outcome']),
                         ([token(2)], [dict(name='Kobe Bryant', result=None, points=None, date=None, **{'from': 'end'})], 'passed'))
        # Too many names for the rung: none of them is kept.
        self.call(op='sight', board=part(1, 17.5, (8,)), run=dict(id='B'))
        self.call(op='ended', run=dict(id='B'), won=0, outcome='lost', payout=0, unplaced={'1': ['Kobe Bryant', 'Tim Duncan', 'Ray Allen']})
        self.assertIsNone(self.rows("SELECT unplaced FROM run_rungs WHERE run='B'")[0]['unplaced'])

    def test_partly_read_rounds_count_in_real_odds_but_not_the_player_log(self):
        self.call(op='sight', board=part(1, 17.5, range(9)), run=dict(id='A'))
        self.call(op='screen', board=part(1, 17.5, range(9)), run=dict(id='A'), picks=[token(2), token(3)],
                  results={token(2): dict(result='cleared', points=20), token(3): dict(result='cleared', points=21)})
        self.call(op='sight', board=board(2, 18.5, 100), run=dict(id='A'))
        self.call(op='ended', run=dict(id='A'), won=1, outcome='lost', payout=0)
        rounds = self.call(op='rounds')['rounds']
        self.assertEqual([(r['passed'], r['lost']) for r in rounds[:2]], [(1, 0), (0, 1)])
        self.assertEqual(self.call(op='players')['players'], [])
        # After a relaunch the run comes back with its partly read board.
        back = self.call(op='recent')
        self.assertEqual([len(r['board']['cards']) for r in back['rungs']], [9, 10])
        self.assertEqual([r['board'].get('partial') for r in back['rungs']], [True, None])
        self.assertNotIn('error', back['rungs'][0]['reply'])


if __name__ == '__main__':
    unittest.main()
