"""Read staged provenance and cross-check with the packaged resources. Never append source rows."""
import csv, hashlib, json, gzip, zipfile, sys, subprocess
from pathlib import Path
from collections import Counter
staged=Path('/Users/ericzhou/.codex/visualizations/2026/12/17/01a285d1-cf58-7e20-8134-4da968bfc7ed/public-points-build20')
sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()
assert sha(staged/'SHA256SUMS')=='578c558eef352517204228532225956b4eb7279c5217dbd473cab74a3944eb3f'
for row in (staged/'SHA256SUMS').read_text().splitlines():
    h,name=row.split('  ')
    assert sha(staged/name)==h
res=Path('build/ChalkLens.app/Contents/Resources')
report=json.loads((staged/'audit.json').read_bytes())
for k,v in report['sha256'].items():
    assert sha(res/k)==v
print('PASS 14 staged files, three package resources match staged hashes')
read=lambda name:list(csv.DictReader((staged/name).open()))
assert not read('missing.csv')
assert Counter(r['source_type'] for r in read('outside-scope.csv'))=={'5':640,'6':51}
sources=json.load(open('inputs/sources.json'))
for r in read('sources.csv'):
    assert sources['player_boxscores_'+r['season_end']+'.parquet']==r['git_blob_sha1']
    assert report['sourceRevision'] in r['source_url']
profiles={(int(r['player_id']),int(r['era_start'])):r for r in read('profiles.csv')}
points=json.load(open('build/era-points.json'))
assert len(profiles)==len(points)==4198
for r in points:
    p=profiles[r[0],r[2]]
    assert (r[3]+r[14],r[4] or 0,r[16])==(int(p['rs_games']),int(p['rs_points']),int(p['po_games']))
print('PASS all 4198 raw profile counts and RS sums before DNP exclusion, no missing rows, 640 play-in and 51 Cup finals rows out of scope')
external={(r['game_id'],int(r['player_id'])):r['points_or_status'] for r in read('external.csv')}
assert len(external)==9
with zipfile.ZipFile(res/'league.zip') as league:
    for y in range(2001,2026):
        for gid,day,home,away,length,*rest in json.loads(gzip.decompress(league.read(str(y)+'.json.gz')))['games']:
            for team,lines in zip((home,away),rest[-2:]):
                for pid,pts,seconds,_ in lines:
                    observed=external.pop((gid,pid),None)
                    if observed=='DNP':
                        assert pts==0
                        print(gid,pid,day,team,seconds,'seconds, team minutes with / without disputed row',sum(r[2] for r in lines)/60,sum(r[2] for r in lines if r[0]!=pid)/60,'expected',5*length)
                        if pid==922:assert sum(r[2] for r in lines if r[0]!=pid)==5*length*60
                    elif observed is not None:assert int(observed)==pts
assert not external
assert {(r['game_id'],int(r['player_id'])) for r in read('exceptions.csv') if 'DNP' in r['issue']}=={('0020400396',922),('0042100105',202693)}
print('PASS staged seven score samples and two conflict keys against local boxes. No new independent site checks.')
# Exercise the sealed read-only NBA helper, no Lens launch or user data.
data=subprocess.check_output([sys.executable,'-I','-B',res/'history.py','[[922,2000],[202693,2020]]'])
assert len(json.loads(data))==2
Path('build/exceptions.json').write_bytes(data)
