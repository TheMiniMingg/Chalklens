"""Print one row per player, era and optional split. All filters are intersections."""
import argparse, sqlite3, csv, sys, math
from collections import defaultdict
from research import OUT, norm, summary, line_stats, BANDS

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--player',action='append',default=[],help='Repeat for a group. Exact name or NBA ID.')
    p.add_argument('--era',type=int,choices=BANDS)
    p.add_argument('--line',type=float,default=17.5)
    p.add_argument('--opponent',type=str.upper)
    p.add_argument('--pace',choices=['Slow','Med','Fast'])
    p.add_argument('--defense',choices=['Elite','Avg','Med','Weak'])
    p.add_argument('--minutes',choices=['Low','Med','High'])
    p.add_argument('--phase',choices=['RS','PO','both'],default='RS')
    p.add_argument('--sample',choices=['games','research','finishers','six_minute'],default='games')
    p.add_argument('--split',choices=['season_end','opponent','pace','defense','minutes','hints'])
    a=p.parse_args()
    if not math.isfinite(a.line) or a.line<0: p.error('Use a nonnegative finite line')
    if a.sample=='six_minute' and a.phase!='RS': p.error('six_minute uses regular season only')
    if a.defense=='Med': a.defense='Avg'
    if a.phase=='both': a.phase=None
    if not (OUT/'nba.sqlite').is_file(): p.error('Build the database first with python3 research.py')
    db=sqlite3.connect((OUT/'nba.sqlite').as_uri()+'?mode=ro',uri=True)
    split=['pace','defense','minutes'] if a.split=='hints' else ([a.split] if a.split else [])
    where=[]; vals=[]
    for k in ['era','phase','opponent','pace','defense','minutes']:
        if getattr(a,k) is not None:
            where.append(k+'=?')
            vals.append(getattr(a,k))
    ids=[]
    if a.player:
        names=db.execute('select distinct player_id,player from games').fetchall()
        for name in a.player:
            found=[pid for pid,n in names if str(pid)==name or norm(n)==norm(name)]
            if len(found)!=1: p.error('Check spelling or use a unique NBA ID for '+name)
            ids.extend(found)
        where.append('player_id in ('+','.join('?'*len(ids))+')')
        vals.extend(ids)
    cols=['player_id','player','era']+split
    sql='SELECT '+','.join(cols)+',points FROM '+a.sample+(' WHERE '+' AND '.join(where) if where else '')
    data=defaultdict(list)
    for row in db.execute(sql,vals): data[row[:-1]].append(row[-1])
    out=csv.writer(sys.stdout,lineterminator="\n")
    out.writerow(cols+'games ppg median sample_sd population_sd min max line over under pushes over_pct'.split())
    for key,v in sorted(data.items()):
        out.writerow([*key,*summary(v)[:7],a.line,*line_stats(v,a.line)])
    if not data: print('No matching games',file=sys.stderr)

if __name__=='__main__': main()
