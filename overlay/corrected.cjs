// For the checks: a read-only copy of the stored games with the two load-time
// corrections applied in SQL. It does not use model.cjs, so the two can disagree.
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
  for(const part of fs.readFileSync(path.join(root,'inputs/minutes_overlay_2000_05.txt'),'utf8').trim().split(';')){
    const [game,players]=part.split(':');
    for(const item of players.split(',')){
      const [pid,seconds]=item.split('=');
      time.run(Number(seconds),m.min_med*60,m.min_high*60,game,Number(pid));
    }
  }
  return db;
};
