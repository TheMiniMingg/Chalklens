// For the checks: a read-only copy of the stored games with the two load-time
// corrections applied in SQL (true minutes: see true_minutes.py). It does not use model.cjs, so the two can disagree.
// The stored tables are never written. TEMP tables live in memory.
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const root=path.join(__dirname,'..');
module.exports=function corrected(file='nba.sqlite'){
  const db=new DatabaseSync(path.join(root,'build',file),{readOnly:true});
  const {thresholds}=JSON.parse(fs.readFileSync(path.join(root,'build/overlay-data.json'),'utf8'));
  const ratings=JSON.parse(fs.readFileSync(path.join(root,'inputs/season_defense_nba_2020.json'),'utf8'));
  db.exec(`PRAGMA temp_store=MEMORY;
    CREATE TEMP TABLE games AS SELECT * FROM main.games;
    CREATE INDEX temp.byGame ON games(game_id,player_id);
    CREATE INDEX temp.byPlayer ON games(player_id,era);
    CREATE TEMP TABLE official(season_end INTEGER,opponent TEXT,rating REAL,PRIMARY KEY(season_end,opponent));`);
  const add=db.prepare('INSERT INTO official VALUES(?,?,?)');
  for(const [end,teams] of Object.entries(ratings))for(const [team,rating] of Object.entries(teams))add.run(Number(end),team,rating);
  const d=thresholds[2020],m=thresholds[2000];
  db.prepare(`UPDATE temp.games SET opponent_drtg=o.rating,
      defense=CASE WHEN o.rating<? THEN 'Elite' WHEN o.rating<? THEN 'Avg' ELSE 'Weak' END
    FROM official o WHERE games.era=2020 AND o.season_end=games.season_end AND o.opponent=games.opponent`).run(d.def_avg,d.def_weak);
  const time=db.prepare(`UPDATE temp.games SET seconds=?1,
      minutes=CASE WHEN ?1<?2 THEN 'Low' WHEN ?1<?3 THEN 'Med' ELSE 'High' END
    WHERE game_id=?4 AND player_id=?5 AND era=2000`);
  const rows=name=>fs.readFileSync(path.join(root,'inputs',name),'utf8').trim().split(';').flatMap(part=>{
    const [game,players]=part.split(':');
    return players.split(',').map(item=>{const [pid,seconds]=item.split('=');return {game,pid:Number(pid),seconds:Number(seconds)};});
  });
  for(const r of rows('minutes_overlay_2000_05.txt'))time.run(r.seconds,m.min_med*60,m.min_high*60,r.game,r.pid);
  // 1.14.3: the bigger changes too, up to two minutes from the stored seconds,
  // and Richard Hamilton's 40:09 on 2005-03-03 (Basketball-Reference).
  const stored=db.prepare('SELECT seconds FROM main.games WHERE game_id=? AND player_id=? AND era=2000');
  for(const r of rows('minutes_overlay_2000_05_over60.txt')){
    const was=stored.get(r.game,r.pid)?.seconds;
    if(r.game==='0020400853'&&r.pid===1888)r.seconds=2409;
    else if(was==null||Math.abs(r.seconds-was)>120)continue;
    time.run(r.seconds,m.min_med*60,m.min_high*60,r.game,r.pid);
  }
  // 1.14.5: the 67 rows the first rebuild passed over, all within two minutes.
  for(const r of rows('minutes_overlay_2000_05_more.txt')){
    const was=stored.get(r.game,r.pid)?.seconds;
    if(was!=null&&Math.abs(r.seconds-was)<=120)time.run(r.seconds,m.min_med*60,m.min_high*60,r.game,r.pid);
  }
  return db;
};
