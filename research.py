"""Rebuild the local NBA research store using only the Python standard library."""
import csv, gzip, json, sqlite3, statistics, unicodedata, itertools, base64
from tempfile import TemporaryDirectory
from contextlib import closing
from collections import defaultdict, Counter
from pathlib import Path
import shooting
import era_points
from overlay import true_minutes
from results import record, record_summaries, export_reviews, PLAYTEST_FIRST, PLAYTEST_LAST

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'build'
def read(name):
    with (ROOT / 'inputs' / (name+'.csv')).open(encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))

def write(name, fields, rows):
    with (OUT / (name+'.csv')).open('w',newline='',encoding='utf-8') as f:
        w=csv.writer(f,lineterminator='\n')
        w.writerow(fields.split())
        w.writerows(rows)

def norm(name):
    return unicodedata.normalize('NFKD',name).encode('ascii','ignore').decode().lower()

BANDS={int(r['start']):list(map(float,list(r.values())[1:])) for r in read('nba_bands')}
LABELS=[('Slow','Med','Fast'),('Elite','Avg','Weak'),('Low','Med','High')]
def bands(start, pace, defense, seconds):
    cut=BANDS[start]
    return tuple(LABELS[i][int(v>=cut[2*i])+int(v>=cut[2*i+1])]
                 for i,v in enumerate((pace,defense,seconds/60)))

def line_stats(v, line=17.5):
    hits=sum(i>line for i in v)
    return [hits,len(v)-hits-v.count(line),v.count(line),round(100*hits/len(v),4) if v else None]

def summary(v):
    return [len(v),round(statistics.mean(v),4),statistics.median(v),
            round(statistics.stdev(v),4) if len(v)>1 else None,
            round(statistics.pstdev(v),4),min(v),max(v),*line_stats(v)] if v else [0]+[None]*6+line_stats([])

def review_index(rows):
    reviews={}
    for r in rows:
        key=int(r['player_id']),r['date']
        if key in reviews or not r['evidence'].strip() or r['status'] not in ('injury_exit','other_exit','confirmed_complete'):
            raise ValueError(f'Invalid or duplicate exit review for {key}')
        reviews[key]=r['status'],r['evidence']
    return reviews

def build(db):
    db.executescript("""
    CREATE TABLE games(game_id TEXT, date TEXT, season_end INTEGER, era INTEGER,
      phase TEXT, player_id INTEGER, player TEXT, team TEXT, opponent TEXT, site TEXT,
      points INTEGER, seconds INTEGER, pace_est REAL, opponent_drtg REAL,
      pace TEXT, defense TEXT, minutes TEXT, status TEXT, evidence TEXT,
      on_final_lineup INTEGER, game_length INTEGER, source_drtg REAL,
      fgm INTEGER, fga INTEGER, three_pm INTEGER, three_pa INTEGER, ftm INTEGER, fta INTEGER, PRIMARY KEY(player_id,game_id)) WITHOUT ROWID;
    CREATE VIEW research AS SELECT * FROM games WHERE status NOT IN ('injury_exit','other_exit','time_unknown');
    CREATE VIEW finishers AS SELECT * FROM research WHERE status IN ('closing_lineup','confirmed_complete');
    CREATE VIEW six_minute AS SELECT * FROM games WHERE phase='RS' AND seconds>=360;
    """)
    boxes=shooting.load_shooting(ROOT,db)
    reviews=review_index(read('reviews'))
    defense_by_year=json.loads((ROOT/'inputs/season_defense.json').read_text())
    audit=[]
    names={}
    with gzip.open(ROOT/'history'/'roster.json.gz') as f:
        seasons=json.load(f)
    assert [d['year'] for d in seasons]==list(range(2001,2026))
    roster=json.loads((ROOT/'inputs'/'roster.json').read_text())
    expected={(r['player_id'],r['era']):r['name'] for r in roster}
    if len(expected)!=len(roster):
        raise ValueError('Duplicate player-era in roster')
    actual={(int(k),(d['year']-1)//5*5) for d in seasons for k in d['names']}
    if actual!=expected.keys() or any(expected[int(k),(d['year']-1)//5*5]!=v
            for d in seasons for k,v in d['names'].items()):
        raise ValueError('Roster changed. Rebuild with python3 refresh_roster.py or npm run refresh')
    for d in seasons:
        assert all(x[1]=='unscored schedule row' for x in d['issues']),d['issues']
        names.update({int(k):v for k,v in d['names'].items()})
    for d in seasons:
        year=d['year']
        era=(year-1)//5*5
        rows=[]
        for gid,date,home,away,length,pace,hd,ad,h,a in d['games']:
            phase={'2':'RS','4':'PO'}[gid[2]]
            for team,opp,site,source_drtg,lines in [(home,away,'H',ad,h),(away,home,'A',hd,a)]:
                defense=defense_by_year[str(year)][opp]
                for pid,pts,secs,end in lines:
                    status='closing_lineup' if end else 'unverified'
                    if not secs: status='time_unknown'
                    status,source=reviews.pop((pid,date),(status,''))
                    if not secs and status=='confirmed_complete':
                        raise ValueError(f'Confirmed completion without playing time for {pid} on {date}')
                    assert status in ('closing_lineup','unverified','time_unknown','injury_exit','other_exit','confirmed_complete')
                    key=year,gid,pid
                    shots=shooting.counts(boxes.pop(key),pts,key)
                    rows.append((gid,date,year,era,phase,pid,names[pid],team,opp,site,pts,secs,
                                 pace,defense,*bands(era,pace,defense,secs),status,source,end,length,source_drtg,*shots))
        assert len(rows)==d['counts']['played']
        db.executemany('INSERT INTO games VALUES ('+','.join('?'*28)+')',rows)
        c=d['counts']
        audit.append([year,len(d['games']),len(rows),c['zero'],c['closing'],c['missing'],
                      ' '.join(x[0] for x in d['issues'])])
    if boxes:
        raise ValueError('Shooting records outside tracked pool')
    assert not reviews,reviews
    db.execute("""CREATE VIEW era_shooting AS SELECT player_id,player,era,phase,
        count(*) games,count(fga) covered,avg(points) ppg,
        sum(fgm) fgm,sum(fga) fga,1.0*sum(fgm)/nullif(sum(fga),0) fg_rate,
        sum(three_pm) three_pm,sum(three_pa) three_pa,1.0*sum(three_pm)/nullif(sum(three_pa),0) three_rate,
        sum(ftm) ftm,sum(fta) fta,1.0*sum(ftm)/nullif(sum(fta),0) ft_rate
        FROM games GROUP BY player_id,player,era,phase""")
    era_points.build(ROOT, db)
    db.execute('CREATE INDEX by_era ON games(era,player_id,phase,date)')
    db.commit()
    write('audit','season_end games appearances zero_clock closing_rows missing_lineup_rows unscored_schedule_ids',audit)

def validate_reveals(db):
    history = record(db, read('rounds'), read('cards') + read('session_cards'), read('reveals'), LABELS, norm)
    with db:
        for row in read('pick_stats'):
            db.execute("""INSERT INTO pick_stats VALUES
                (:observation_id,:team,:team_pts,:opp_pts,:minutes_displayed,:fgm,:fga,
                 :three_pm,:three_pa,:ftm,:fta,:pick_source,:result_source)""",
                 {key:value or None for key,value in row.items()})
        mismatch=db.execute("""SELECT observation_id FROM review
            WHERE points != 2*fgm+three_pm+ftm OR abs(minutes_played-minutes_displayed)>1""").fetchone()
        if mismatch:
            raise ValueError(f'Check player box score {mismatch[0]}')
        extra=db.execute('''SELECT run_id,round FROM review GROUP BY run_id,round
            HAVING sum(picked)>CASE WHEN round=1 THEN 2 ELSE 1 END''').fetchone()
        if extra:
            raise ValueError(f'Too many selected players for {extra}')
    for path in sorted((ROOT/'inputs'/'sessions').glob('*-summary.csv')):
        record_summaries(db,read('sessions/'+path.stem))
    export_reviews(db, write)
    return history

def as_graded(db):
    """What H goes by where it differs from the store: NBA.com's defensive rating in
    2020-25 and true playing time in 2000-05. By player and date: seconds, rating and
    the defense and minutes labels. For the viewer only. Nothing stored or written to
    a CSV changes. model.cjs does the same when Lens loads."""
    official=json.loads((ROOT/'inputs/season_defense_nba_2020.json').read_text())
    tracked={(gid,pid):(date,seconds) for gid,pid,date,seconds in
             db.execute('SELECT game_id,player_id,date,seconds FROM games WHERE era=2000')}
    minutes=true_minutes.resolve(true_minutes.swapped(ROOT,tracked),tracked,complete=False)
    graded={}
    for pid,era,date,end,opp,pace,drtg,seconds in db.execute('''SELECT player_id,era,date,season_end,
            opponent,pace_est,opponent_drtg,seconds FROM games WHERE era IN (2000,2020)'''):
        if era==2020:
            drtg=official[str(end)][opp]
        elif date in minutes.get(str(pid),{}):
            stored,true=minutes[str(pid)][date]
            if stored!=seconds:
                raise ValueError(f'Stored minutes changed for {pid} {date}')
            seconds=true
        graded[pid,date]=(seconds,drtg,*bands(era,pace,drtg,seconds)[1:])
    return graded

def explorer_review(db, graded):
    # Keep paths, raw evidence and recording references out of the portable viewer.
    rows = db.execute("""SELECT run_id, round, line, slot, player_id, player, era, picked,
        pick_order, winner_slot, CASE WHEN points IS NULL THEN NULL
            WHEN winner_slot IS NOT NULL THEN 'winnerSheet' ELSE 'direct' END AS score_channel,
        points, outcome, card_ppg, app_pace, app_defense, app_minutes, game_date,
        team, opponent, result, log_pace, log_defense, log_minutes,
        run_id BETWEEN ? AND ? AS playtest
        FROM review ORDER BY run_id DESC, round DESC, picked DESC, slot IS NULL, slot, player""",
        (PLAYTEST_FIRST, PLAYTEST_LAST))
    fields = [x[0] for x in rows.description]
    records = [dict(zip(fields, row)) for row in rows]
    for r in records:
        if (r['player_id'], r['game_date']) in graded and r['log_defense'] is not None:
            r['log_defense'], r['log_minutes'] = graded[r['player_id'], r['game_date']][2:]
            if r['result'] in ('consistent', 'band_difference'):
                card = r['app_pace'], r['app_defense'], r['app_minutes']
                game = r['log_pace'], r['log_defense'], r['log_minutes']
                same = all(a in (None, b) or (a, b) == ('Med', 'Avg') for a, b in zip(card, game))
                r['result'] = 'consistent' if same else 'band_difference'
    return dict(games=db.execute('SELECT count(DISTINCT game_id) FROM games').fetchone()[0], records=records)

def shown(graded, game):
    if not graded:
        return game
    seconds,drtg,defense,minutes=graded
    return [*game[:4],seconds,game[5],drtg,game[7],defense,minutes,*game[10:]]

def report(db):
    seen=validate_reveals(db)
    graded=as_graded(db)
    players=defaultdict(list)
    names={}
    for pid,name,era,date,team,opp,pts,sec,pace,drtg,p,d,m,status,gid,site,*shots in db.execute(
          'SELECT player_id,player,era,date,team,opponent,points,seconds,pace_est,opponent_drtg,pace,defense,minutes,status,game_id,site,fgm,fga,three_pm,three_pa,ftm,fta FROM games ORDER BY era,player_id,phase,date'):
        names[pid]=name
        players[pid,era].append([date,team,opp,pts,sec,pace,drtg,p,d,m,status,gid,site,*shots])
    fields='games ppg median sample_sd population_sd minimum maximum over_17_5 under_17_5 push_17_5 over_pct_17_5'
    era_stats=[]; cells=[]; checks=[]; payload=[]; watch=[]; coverage=[]
    previous={(norm(r['name']),int(r['start'])) for r in read('earlier_cards')}
    cards=defaultdict(list)
    for r in read('cards') + read('session_cards'):
        if not r['start']:
            continue
        cards[norm(r['name']),int(r['start'])].append(r)
    for (pid,era),games in players.items():
        name=names[pid]
        rs=[x for x in games if x[11][2]=='2']
        pool=[x for x in rs if x[4]>=360]
        a=summary([x[3] for x in rs])
        b=summary([x[3] for x in pool])
        card=cards.get((norm(name),era))
        old=(norm(name),era) in previous
        key=[pid,name,era]
        eligible=[x for x in rs if x[10] in ('closing_lineup','confirmed_complete','unverified')]
        strict=[x for x in eligible if x[10]!='unverified']
        for label,sample in [('appearances',rs),('six_minute',pool),('research',eligible),('finishers',strict)]:
            era_stats.append([*key,label,*summary([x[3] for x in sample])])
        for obs in card or []:
            if not obs['ppg']:
                continue
            checks.append([obs['board'],obs['slot'],*key,obs['ppg'],a[0],a[1],b[0],b[1],int(round(a[1],1)==float(obs['ppg'])),int(round(b[1],1)==float(obs['ppg']))])
        groups=defaultdict(list)
        for x in rs: groups[tuple(x[7:10])].append(x[3])
        for combo in itertools.product(*LABELS):
            cells.append([*key,*combo,*summary(groups.get(combo,[]))])
        freq=Counter(seen[pid,era])
        coverage.append([*key,len(rs),len(pool),len(groups),sum(freq.values()),len(freq),sum(freq.values())-len(freq),
                         sum(n==1 for n in freq.values()),sum(n==2 for n in freq.values())])
        for x in games: watch.append([*key,'RS' if x[11][2]=='2' else 'PO',*x])
        payload.append([*key,a[0],a[1],('Observed card' if card else 'Revealed game' if freq else 'Earlier research' if old else 'Requested example'),
                        [shown(graded.get((pid,x[0])),x) for x in games]])
    assert len(checks)==sum(bool(r['ppg']) for group in cards.values() for r in group)
    checks.sort(key=lambda x:(int(x[0]),int(x[1])))
    write('players','player_id name era sample '+fields,era_stats)
    write('combinations','player_id name era pace defense minutes '+fields,cells)
    write('scorers','player_id name era games ppg source', [x[:6] for x in payload])
    write('coverage','player_id name era regular_games six_minute_games occupied_cells identified_reveals unique_games repeats singletons doubletons',coverage)
    write('card_audit','board slot player_id name era app_ppg games raw_ppg six_min_games six_min_ppg raw_match six_min_match',checks)
    write('watchlist','player_id name era phase date team opponent points seconds pace_est opponent_drtg pace defense minutes status game_id site fgm fga three_pm three_pa ftm fta',watch)
    data=base64.b64encode(gzip.compress(json.dumps(payload,separators=(',',':')).encode(),mtime=0)).decode()
    template=ROOT/'explorer.html'
    if template.exists():
        review=json.dumps(explorer_review(db,graded),separators=(',',':')).replace('<', r'\u003c')
        (OUT/'Chalkboard.html').write_text(template.read_text().replace('PAYLOAD_HERE',data)
                                           .replace('REVIEW_HERE',review).replace('ERA_POINTS_HERE',era_points.payload(db)))
    print('Scorer eras',len(payload),'Players',len(set(x[0] for x in payload)),'Rows',sum(len(x[-1]) for x in payload))
    print('Database',db.execute('SELECT count(*),count(distinct game_id),count(distinct player_id) FROM games').fetchone())

def rebuild():
    # Do not mix new CSVs with a previous database if any input fails validation.
    global OUT
    output=OUT
    output.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=output) as tmp:
        OUT=Path(tmp)
        try:
            database=OUT/'nba.sqlite'
            with closing(sqlite3.connect(database)) as conn:
                build(conn)
                report(conn)
            for path in OUT.iterdir():
                if path!=database:
                    path.replace(output/path.name)
            database.replace(output/'nba.sqlite')
        finally:
            OUT=output

if __name__=='__main__':
    rebuild()
