"""Build the offline NBA resources in a new output folder. Requires full Git history."""
import csv, base64, gzip, hashlib, io, json, sqlite3, subprocess, sys, tempfile
from pathlib import Path
from collections import Counter, defaultdict

SRC=Path(__file__).resolve().parent
ROOT=SRC.parent
ERAS=range(2000,2025,5)
REV='5d583a59b8769b236912782bb4553126a1a425a1'
TREE='4a13a4d9899c8259acacf4117001c8e520add90c24709bc24c052521bf8dae9c'
LEAGUE='eeb2dd30b7cd2d4129b27037dd8d7524d1061a9c85fdd65d807c5267bd926d41'
INLINE='panel.css model.cjs ladder.cjs journal.cjs scenario.js review.js panel.js runs.js'.split()
GRADES=[('Slow','Med','Fast'),('Elite','Avg','Weak'),('Low','Med','High')]

def check(ok,message):
    if not ok: raise ValueError(message)

def sha(b):return hashlib.sha256(b).hexdigest()
def compact(d):return json.dumps(d,ensure_ascii=True,separators=(',',':'),allow_nan=False).replace('<',r'\u003c').encode()
def replace1(s,a,b):
    check(s.count(a)==1,'Missing or duplicate template token')
    return s.replace(a,b)
def key(p):return p['id'],p['era']
def identity(p):return {k:p[k] for k in ('id','era','name')}

def archive(root,year,package=None):
    return json.loads(gzip.decompress(root[year]))

def census(root, package=None):
    # A five-year PPG threshold is not a known eligibility test. Index every
    # player-era with an RS appearance, including active players and short runs.
    totals = {}
    for year in range(2001, 2026):
        era = (year - 1) // 5 * 5
        data = archive(root, year, package)
        for game in data['games']:
            if game[0][2] != '2':
                continue
            for side in game[-2:]:
                for pid, points, secs, _ in side:
                    key = pid, era
                    row = totals.setdefault(key, [data['names'][str(pid)], 0, 0, 0, 0])
                    row[1] += points
                    row[2] += 1
                    if secs >= 360:
                        row[3] += points
                        row[4] += 1
    return [dict(id=pid, era=era, name=name, n=n, ppg=round(pts/n, 4),
                 sixPPG=round(six_pts/six, 4) if six else None)
            for (pid, era), (name, pts, n, six_pts, six) in sorted(totals.items())]


def render(src,data,viewer_b64,games):
    panel=(src/'panel.html').read_bytes()
    for n in INLINE:panel=replace1(panel,('%%'+n+'%%').encode(),(src/n).read_bytes())
    ledger=dict(sources={},boards=[],model=sha((src/'model.cjs').read_bytes()),data=sha(data),archive=LEAGUE)
    panel=replace1(replace1(panel,b'%%DATA%%',data),b'%%EVALUATIONS%%',compact(ledger))
    viewer=replace1(replace1((src/'explorer.html').read_bytes(),b'PAYLOAD_HERE',viewer_b64),b'REVIEW_HERE',compact(dict(games=games,records=[])))
    return panel,viewer
def examples(warm):
    # Two different leading scorers per era. No game card, reported PPG or offer input.
    taken=set()
    players=[]
    for era in ERAS:
        for p in (p for p in warm if p['era']==era):
            if p['id'] in taken or len(p['name'])>20: continue
            players.append(p)
            taken.add(p['id'])
            if len(players)==2*(1+(era-2000)//5):break
    check(len(players)==10,'Example roster')
    result={}
    for i,line in enumerate((17.5,20.5,15.5),1):
        cards=[]
        for j,p in enumerate(players):
            pts=[g[4] for g in p['games'] if g[11]=='RS']
            cards.append(dict(pid=p['id'],name=p['name'],era=p['era'],ppg=round(sum(pts)/len(pts),1),
                    pace=('Slow','Fast','Med')[j%3],defense=('Weak','Avg','Elite')[(j+i)%3],minutes='Med' if i==1 else 'High'))
        result[str(i)]={'line':line,'cards':cards}
    return result

def rebuild(res):
    src=SRC
    raw={}
    tree=hashlib.sha256()
    for y in range(2001,2026):
        name=f'{y}.json.gz'
        blob=subprocess.check_output(['git','--no-replace-objects','cat-file','blob',REV+':history/'+name],
            cwd=ROOT,env={'PATH':'/usr/bin:/bin','GIT_NO_LAZY_FETCH':'1','GIT_TERMINAL_PROMPT':'0'})
        oid=hashlib.sha1(b'blob %d\0'%len(blob)+blob).hexdigest()
        tree.update(f'100644 blob {oid}\t{name}\n'.encode())
        raw[y]=blob
    check(tree.hexdigest()==TREE,'Season blob identity')
    players=census(raw)
    keys=set(map(key,players))
    check(len(keys)==len(players)==4195,'Census')
    for p in players:
        if key(p)==(2397,2005):p['name']='Yao Ming'
    with (ROOT/'inputs/nba_bands.csv').open(encoding='utf-8-sig') as f:
        thresholds={r['start']:{k:float(v) for k,v in r.items() if k!='start'} for r in csv.DictReader(f)}
    index=dict(thresholds=thresholds,defense=json.loads((ROOT/'inputs/season_defense.json').read_bytes()))
    statuses={(int(r['player_id']),r['date']):r['status'] for r in json.loads((src/'exits.json').read_bytes())}
    check(sha((src/'shooting.csv').read_bytes())=='b214b5167e59c2810f0ddce34e7b0850d8cfd1e8920bc3d225ec1b3371cc2b41','Shooting pin')
    with (src/'shooting.csv').open() as f:
        shots={(gid,int(pid)):list(map(int,values)) for gid,pid,*values in list(csv.reader(f))[1:]}
    check(len(shots)==90868,'Shooting inventory')
    db=sqlite3.connect(res/'candidate-games.sqlite')
    db.execute('CREATE TABLE entries(pid INTEGER,era INTEGER,payload BLOB NOT NULL,digest BLOB NOT NULL,PRIMARY KEY(pid,era)) WITHOUT ROWID')
    stats=Counter(); allgames=set(); warm=[]; fingerprint=hashlib.sha256()
    encoded=io.BytesIO()
    with gzip.GzipFile(fileobj=encoded,mode='wb',compresslevel=4,mtime=0) as stream:
        stream.write(b'[')
        for era in ERAS:
            records=defaultdict(list)
            cuts=index['thresholds'][str(era)]
            limits=[(cuts[a],cuts[b]) for a,b in [('pace_med','pace_fast'),('def_avg','def_weak'),('min_med','min_high')]]
            for year in range(era+1,era+6):
                season=archive(raw,year)
                for gid,date,home,away,_,pace,_,_,h,a in season['games']:
                    for team,opp,site,lines in ((home,away,'H',h),(away,home,'A',a)):
                        drtg=index['defense'][str(year)][opp]
                        for pid,pts,sec,end in lines:
                            if (pid,era) not in keys:continue
                            status=statuses.pop((pid,date),('closing_lineup' if end else 'unverified') if sec else 'time_unknown')
                            box=shots.pop((gid,pid),[None]*6)
                            if box[0] is not None:
                                m,a,t,b,f,c=box
                                check(0<=t<=b and 0<=m-t<=a-b and 0<=f<=c and 2*m+t+f==pts,'Shooting counts')
                            labels=[labels[(x>=lo)+(x>=hi)] for labels,x,(lo,hi) in zip(GRADES,(pace,drtg,sec/60),limits)]
                            records[pid].append([date,team,opp,pts,sec,pace,drtg,*labels,status,gid,site,*box])
                            allgames.add(gid)
            ranking=[]
            for meta in (p for p in players if p['era']==era):
                k=key(meta); pid=k[0]
                vr=sorted(records.pop(pid),key=lambda g:(g[11][2],g[0]))
                rs=[g[3] for g in vr if g[11][2]=='2']
                check(len(rs)==meta['n'] and round(sum(rs)/len(rs),4)==meta['ppg'],'PPG')
                viewer=[pid,meta['name'],era,len(rs),sum(rs)/len(rs),'NBA history',vr]
                if stats['eras']:stream.write(b',')
                stream.write(compact(viewer))
                games=[]
                for date,team,opp,pts,sec,pace,drtg,p,d,m,status,gid,site,*shot in sorted(vr,key=lambda g:g[0],reverse=True):
                    rs_game=gid[2]=='2'
                    game=[date,team,opp,site,pts,sec,pace,drtg,p,d,m,'RS' if rs_game else 'PO',2001+int(gid[3:5]),
                          int(status not in ('injury_exit','other_exit','time_unknown')),int(status in ('closing_lineup','confirmed_complete')),
                          int(rs_game and sec>=360)]
                    if shot[0] is not None: stats['with_shots']+=1
                    else:stats['unknown_shots']+=1
                    games.append(game+shot)
                entry=dict(**identity(meta),games=games)
                b=compact(entry)
                digest=hashlib.sha256(b).digest()
                fingerprint.update(digest)
                db.execute('INSERT INTO entries VALUES(?,?,?,?)',(*k,b,digest))
                ranking.append((-sum(rs),pid,entry))
                stats.update(eras=1,rows=len(games))
            check(not records,'Unexpected player')
            warm.extend(p for _,_,p in sorted(ranking)[:10])
            print('Approved rows through era',era,dict(stats),flush=True)
        stream.write(b']')
    db.commit();db.close()
    check(not statuses and not shots and stats==Counter(eras=4195,rows=665554,with_shots=90868,unknown_shots=574686),'Archive parity')
    seed=set(map(key,warm))
    candidates=[identity(p) for p in players if key(p) not in seed]
    data=compact(dict(roster=warm,candidates=candidates,boards=examples(warm),thresholds=index['thresholds']))
    panel,viewer=render(src,data,base64.b64encode(encoded.getvalue()),len(allgames))

    check(fingerprint.hexdigest()=='42868253ecf2a4f9e25288361aa053f5724f32b14ba38cedfb5c4335fa30e6d6','Build 20 full game digest')
    check(len(allgames)==32095,'Game coverage')
    for name,content in [('ChalkLens.html',panel),('Chalkboard.html',viewer),('overlay-data.json',data),
                         ('model.cjs',(src/'model.cjs').read_bytes()),('Data-Credits.txt',(src/'Data-Credits.txt').read_bytes())]:
        (res/name).write_bytes(content)
    print('Full database verified',fingerprint.hexdigest())

if __name__=='__main__':
    target=Path(sys.argv[1]).absolute()
    check(not target.exists() and not target.is_symlink(),'Choose a new destination')
    target.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        stage=Path(tmp)/'resources'
        stage.mkdir()
        rebuild(stage)
        stage.rename(target)
