"""Exercise the same on-demand path as the Mac app against the full SQL export."""
import json
from pathlib import Path
import unittest

from overlay.history import lookup

ROOT = Path(__file__).resolve().parents[1]


class LocalHistory(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.index = json.loads((ROOT/'build/history-index.json').read_text())
        cls.data = json.loads((ROOT/'build/overlay-data.json').read_text())

    def test_archive_matches_sql_across_all_five_eras(self):
        # Include trades, playoff games, exit reviews and two different SGA windows.
        sample = [(977, 2000), (2755, 2005), (201943, 2010), (1628983, 2015), (1628983, 2020)]
        expected = {(p['id'], p['era']): p for p in self.data['roster']}
        selected = []
        for key in sample:
            p = expected[key]
            scores = [g[4] for g in p['games'] if g[11] == 'RS']
            selected.append(dict(id=p['id'], name=p['name'], era=p['era'],
                                 n=len(scores), ppg=sum(scores)/len(scores)))
        entries = lookup(ROOT, dict(self.index, players=selected), sample)
        # On-demand history only contains the original 16 fields.
        for entry, key in zip(entries, sample):
            tracked = expected[key]
            self.assertEqual(entry, dict(tracked, games=[g[:16] for g in tracked['games']]))
            self.assertTrue(all(len(g) == 22 for g in tracked['games']))

    def test_candidate_appears_only_on_request(self):
        player = next(p for p in self.index['players'] if p['n'] >= 100)
        key = [player['id'], player['era']]
        self.assertFalse(any([p['id'], p['era']] == key for p in self.data['roster']))
        [entry] = lookup(ROOT, self.index, [key, key])
        self.assertEqual(entry['name'], player['name'])
        self.assertEqual(sum(row[11] == 'RS' for row in entry['games']), player['n'])
        self.assertTrue(all(player['era'] < row[12] <= player['era']+5 for row in entry['games']))

    def test_invalid_requests_do_not_read_history(self):
        for keys in ([], [[1, 2021]], [['1', 2005]], [[1, 2020]]*11):
            with self.assertRaises(ValueError):
                lookup(ROOT, self.index, keys)

    def test_all_player_eras_and_eligible_band_coverage(self):
        import gzip
        import zipfile
        from collections import defaultdict
        totals=defaultdict(lambda: [0,0,0,0])
        # Recount from every packed season, independently of the manifest.
        with zipfile.ZipFile(ROOT/'build/league.zip') as bundled:
            self.assertEqual(len(bundled.namelist()),25)
            for year in range(2001,2026):
                for game in json.loads(gzip.decompress(bundled.read(f'{year}.json.gz')))['games']:
                    if game[0][2]!='2':
                        continue
                    for pid, score, seconds, _ in game[-2]+game[-1]:
                        row=totals[pid,(year-1)//5*5]
                        row[0]+=score
                        row[1]+=1
                        row[2]+=score if seconds>=360 else 0
                        row[3]+=int(seconds>=360)
        bundled={(p['id'],p['era']) for p in self.data['roster']}
        candidates={(p['id'],p['era']):p for p in self.index['players']}
        self.assertTrue(bundled.isdisjoint(candidates))
        self.assertEqual(bundled.union(candidates),set(totals))
        self.assertEqual(len(totals),4195)
        self.assertEqual(len({k[0] for k in totals}),2481)
        self.assertEqual(sum(12.5<=s/n<=37.5 for s,n,_,_ in totals.values()),582)
        self.assertEqual(sum(bool(m and 12.5<=a/m<=37.5) for _,_,a,m in totals.values()),611)
        for k,p in candidates.items():
            s,n,_,_=totals[k]
            self.assertEqual((p['n'],p['ppg']),(n,round(s/n,4)))
