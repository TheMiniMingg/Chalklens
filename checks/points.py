"""Independent reconciliation against every regular-season box in the signed app."""
from collections import Counter,defaultdict
import csv,gzip,json,math,sqlite3,statistics,sys,zipfile
from pathlib import Path
sys.path.insert(0,str(Path.cwd()))
import era_points as calc

for seq, expected in [([], (None,None,None)), ([None],(None,None,None)), ([-1],(None,None,None)),
                      ([7,None,5],(None,None,None)), ([0],(0,0,None)), ([17],(17,17,None)),
                      ([0,0],(0,0,0)), ([4,4,4],(4,4,0)), ([0,10,20],(20,0,10)),
                      ([0,4],(4,0,math.sqrt(8)))]:
    assert calc.describe(seq)==expected
for e in range(2000,2025,5):
    for y in range(e+1,e+6):
        assert calc.era_for(y)==e
for y in (2000,2026,2020.1,None):
    try: calc.era_for(y)
    except ValueError: continue
    raise AssertionError(y)
print('PASS extrema, zero scores, constant zero SD, sample divisor, missing/invalid, n=0/1, all seasons and boundaries')

root=Path('build/ChalkLens.app/Contents/Resources')
data=json.loads((root/'overlay-data.json').read_bytes())
hist=json.loads((root/'history-index.json').read_bytes())
points=Path('build/era-points.json').read_text()
for filename in ('ChalkLens.html','Chalkboard.html'):
    page=(root/filename).read_text()
    assert page.count('>'+points+'</script>')==1 and 'ERA_POINTS' not in page
db=sqlite3.connect(Path('build/nba.sqlite').resolve().as_uri()+'?mode=ro',uri=True)
rows=json.loads(points)
assert rows==[list(r) for r in db.execute('SELECT * FROM era_points ORDER BY player_id, era')]
assert db.execute('PRAGMA integrity_check').fetchone()==('ok',)
assert db.execute('SELECT COUNT(*) FROM games').fetchone()==(90868,)
db.close()
def by_id(rows):
    result={(p['id'],p['era']):p for p in rows}
    assert len(result)==len(rows)
    return result
roster,idx=by_id(data['roster']),by_id(hist['players'])
assert by_id(data['candidates']).keys()==idx.keys()
assert not roster.keys() & idx.keys()
assert len(roster)==260 and len(idx)==3935
keys=roster.keys()|idx.keys()
scores=defaultdict(list)
byseason=Counter()
tracked={}
po=Counter()
clock=Counter()
with zipfile.ZipFile(root/'league.zip') as z:
    for y in range(2001,2026):
        season=json.loads(gzip.decompress(z.read(str(y)+'.json.gz')))
        for gid,date,home,away,*rest in season['games']:
            era=next(e for e in [2000,2005,2010,2015,2020] if e<y<=e+5)
            for team,lines in zip((home,away),rest[-2:]):
                for pid,pts,secs,_ in lines:
                    k=pid,era
                    if gid.startswith('004'):
                        po[k]+=1
                        continue
                    clock[k]+=secs==0
                    scores[k].append(pts)
                    byseason[k,y]+=1
                    if k in roster:
                        g=k,date,team
                        assert g not in tracked
                        tracked[g]=(pts,secs,y)
assert scores.keys()==keys
assert keys|po.keys()=={(p[0],p[2]) for p in rows} and len(rows)==4198
assert len(set(p[0] for p in rows))==2482
assert po.keys()-keys=={(2748,2015),(101204,2010),(1630492,2020)}
tracked_n=len(tracked)
for k,r in roster.items():
    for game in r['games']:
        if game[11]=='RS':
            assert tracked.pop((k,game[0],game[1]))==(game[4],game[5],game[12])
assert not tracked
totals=Counter()
coverage=Counter()
for row in rows:
    pid,name,e,n,total,high,low,sd,*tail=row
    years=tail[:5]
    zero,excluded,excludedPO,playoffs=tail[5:]
    k=pid,e
    assert po[k]==playoffs and zero==clock[k]
    assert excluded==int(k==(922,2000)) and excludedPO==int(k==(202693,2020))
    if k not in keys:
        assert n==sum(years)==0 and total is high is low is sd is None and playoffs>0
        print('PASS playoff only',k,name,playoffs,'RS unavailable')
        continue
    raw=scores[k]
    v=list(raw)
    if excluded:
        v.remove(0)
        byseason[k,2005]-=1
        assert n==316 and (low,high)==(0,26) and round(sd,2)==6.53
    if excludedPO:assert n==154 and round(sd,2)==4.49
    p=(idx if k in idx else roster)[k]
    assert name==p['name'],(k,name,p['name'])
    assert (n,total,high,low)==(len(v),sum(v),max(v),min(v))
    assert years==[byseason[k,y] for y in range(e+1,e+6)]
    if k in idx:
        assert p['n']==len(raw) and abs(p['ppg']-sum(raw)/len(raw))<=.00005001
    if n>1: assert abs(statistics.stdev(v)-sd)<1e-12
    else: assert sd is None
    totals['SD available']+=sd is not None
    totals['low zero']+=low==0
    totals['SD zero']+=sd==0
    totals['n=1']+=n==1
    coverage[sum(x>0 for x in years)]+=1
for file in ('reports/scorers.csv','reports/candidates.csv'):
    table=list(csv.DictReader(open(file)))
    for p in table:
        k=int(p['player_id']),int(p['era'])
        assert k in scores and len(scores[k])==int(p.get('games') or p['regular_games'])
    print('PASS',file,len(table),'keys and game counts')
print('PASS',len(keys),'player eras',len(set(k[0] for k in keys)),'players',sum(map(len,scores.values())),'RS appearances, including',tracked_n,'in tracked logs')
print('PASS',len(roster),'tracked',len(idx),'on demand. All keys, counts, per-season counts, totals, extrema, sample SD vs statistics.stdev, names, index and both HTML payloads match SQLite')
assert sum(r[3] for r in rows)==622782 and sum(r[13] for r in rows)==97
print('PASS 4198 player eras / 2482 players / 622782 included RS after one disputed DNP / 97 retained 0:00')
print('Measures',dict(totals),'seasons represented',dict(sorted(coverage.items())))
print('Regular games',sum(int(p['games']) for p in csv.DictReader(open('checks/points_coverage.csv'))))
