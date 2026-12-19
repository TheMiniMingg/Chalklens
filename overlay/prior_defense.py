"""Validation only. A date's schedule receives grades before any games that day.
Use full-league regular season totals, including games with no tracked player.
"""
import json
import sys
from pathlib import Path
from collections import defaultdict
from itertools import groupby

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from overlay.history import season
from research import bands


def prior_ratings(games,year):
    totals=defaultdict(lambda:[0,0.,0,None])
    seen=set()
    result={}
    regular=sorted((g for g in games if g[0][2]=='2'),key=lambda g:(g[1],g[0]))
    for day,group in groupby(regular,key=lambda g:g[1]):
        rows=list(group)
        for gid,_,home,away,*_ in rows:
            if gid in seen:raise ValueError('Duplicate game ID')
            seen.add(gid)
            for team in (home,away):
                pts,poss,n,latest=totals[team]
                if latest and latest>=day:raise ValueError('Future input')
                grade=bands((year-1)//5*5,0,round(100*pts/poss,8),0)[1] if n else None
                result[day+'/'+team]=[grade,n,latest]
        for gid,_,home,away,length,pace,_,_,h,a in rows:
            if not h or not a or length<48 or pace<=0:raise ValueError(gid)
            for team,opponents in ((home,a),(away,h)):
                row=totals[team]
                row[0]+=sum(p[1] for p in opponents)
                row[1]+=pace*length/48
                row[2]+=1
                row[3]=day
    return result,{t:round(100*pts/poss,8) for t,(pts,poss,_,_) in totals.items()}


def main():
    final=json.loads((ROOT/'inputs/season_defense.json').read_text())
    grades={}
    for year in range(2001,2026):
        ratings,totals=prior_ratings(season(ROOT,year),year)
        if totals!=final[str(year)]:raise ValueError('Final season reconciliation failed')
        grades.update(ratings)
    print(json.dumps(grades,separators=(',',':')))


def remove_reveals():
    """Secondary sensitivity only. Recompute completed-season team grades
    after withholding all known review game IDs for both teams."""
    import sqlite3
    from contextlib import closing
    with closing(sqlite3.connect((ROOT/'build/nba.sqlite').as_uri()+'?mode=ro',uri=True)) as db:
        blocked={k for k, in db.execute('select distinct game_id from review where game_id is not null')}
    original=json.loads((ROOT/'inputs/season_defense.json').read_text())
    result={}
    seen=set()
    for year in range(2001,2026):
        games=season(ROOT,year)
        seen.update(g[0] for g in games if g[0] in blocked and g[0][2]=='2')
        _,totals=prior_ratings([g for g in games if g[0] not in blocked],year)
        if set(totals)!=set(original[str(year)]):raise ValueError('Incomplete team coverage')
        result[year]={t:bands((year-1)//5*5,0,drtg,0)[1] for t,drtg in totals.items()}
    if seen!=blocked:raise ValueError('A reveal was not found in the league archive')
    print(json.dumps({'blocked':sorted(seen),'grades':result}))


if __name__=='__main__':
    if sys.argv[1:]==['--remove-reveals']:remove_reveals()
    else:main()
