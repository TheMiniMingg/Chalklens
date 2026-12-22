// Secondary sensitivity. Remove all archive reveals across players and
// recompute every opponent-season grade. Never used to choose live cards.
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {paired,linkRuns}=require('./validate-dated.cjs');
const base=process.argv.includes('--app')?'../build/ChalkLens.app/Contents/Resources/':null;
const C=require(base?base+'model.cjs':'./model.cjs');
const {roster}=C.prepare(require(base?base+'overlay-data.json':'../build/overlay-data.json'));
const db=new DatabaseSync(path.join(__dirname,'../build/nba.sqlite'),{readOnly:true});
const {blocked,grades}=JSON.parse(execFileSync('python3',['-B',path.join(__dirname,'prior_defense.py'),'--remove-reveals']));
const ids=new Set(blocked);
assert.deepEqual(blocked,db.prepare('SELECT DISTINCT game_id FROM review WHERE game_id IS NOT NULL ORDER BY 1').all().map(r=>r.game_id));
const dates=new Map(db.prepare("SELECT player_id,date,game_id FROM games WHERE phase='RS'").all()
  .map(g=>[g.player_id+'/'+g.date,g.game_id]));
const rows=linkRuns(db.prepare(`SELECT run_id run,game_id game,game_date date,player_id pid,player name,
    era,app_pace pace,replace(app_defense,'Med','Avg') defense,app_minutes minutes,line,points,
    observation_id observation,picked FROM review WHERE phase='RS' AND points IS NOT NULL
    AND hint_status='complete' ORDER BY run_id,round,player_id`).all());
db.close();
const legacy=[],rebuilt=[],changed=[],outside=[],gained=[],lost=[];
for(const r of rows){
  const {name,pid,era,date,pace,minutes,defense,line,points,game,run,cluster,observation,picked}=r;
  const p=C.findPlayer(roster,name,era);
  assert.equal(p.id,pid);
  const key=g=>dates.get(pid+'/'+g.date);
  const target=p.games.find(g=>g.date===date && g.phase==='RS');
  assert.ok(ids.has(game) && key(target)===game && target.points===points);
  const before=p.games.filter(g=>g.phase==='RS' && g.end<target.end && g.date<date);
  assert.ok(before.every(g=>key(g)));
  const prior=before.filter(g=>!ids.has(key(g)));
  // NBA.com's own ratings for 2020-25 cannot be rebuilt without those games.
  const revised=prior.map(g=>{
    if(era===2020)return g;
    const band=grades[g.end][g.opp];
    assert.ok(C.bands.defense.includes(band));
    return {...g,defense:band};
  });
  function compute(games){
    const a=C.analyze([{id:pid,name,era,games}],{name,pid,era,pace,minutes,defense},line,'rs');
    assert.ok(a.assessment.ppg===a.minutes.mean && a.games.every(g=>g.end<target.end && !ids.has(key(g))));
    return {run,cluster,observation,picked,clear:Number(points>line),matches:a.games.map(key).sort(),
      history:a.exact.rate,est:a.assessment.rate};
  }
  const old=compute(prior),updated=compute(revised);
  if(old.est!=null)legacy.push(old);
  if(updated.est!=null)rebuilt.push(updated);
  if(old.est==null && updated.est!=null)gained.push({observation,name,date,picked});
  if(old.est!=null && updated.est==null)lost.push({observation,name,date,picked});
  if(JSON.stringify(old.matches)!==JSON.stringify(updated.matches)){
    const list=old.est!=null?changed:outside;
    list.push({observation,picked,name,date,originallyPaired:old.est!=null,recomputedPaired:updated.est!=null,
      removed:old.matches.filter(g=>!updated.matches.includes(g)),
      added:updated.matches.filter(g=>!old.matches.includes(g))});
  }
}
function summarize(rows){
  return {selected:paired(rows.filter(r=>r.picked===1)),combined:paired(rows)};
}
const same=(a,b)=>a.filter(r=>b.some(s=>s.observation===r.observation));
const a=same(legacy,rebuilt),b=same(rebuilt,legacy);
const summary={removedGames:ids.size,targets:rows.length,storedGrades:summarize(legacy),
    recomputedGrades:summarize(rebuilt),common:{stored:summarize(a),recomputed:summarize(b)},
    changedOfLegacy:changed.length,changedOnCommon:changed.filter(r=>r.recomputedPaired).length,
    changedSelectedOfLegacy:changed.filter(r=>r.picked===1).length,originallyUnpaired:rows.length-legacy.length,
    changedOutsideLegacy:outside.length,changedAll:changed.length+outside.length,gained,lost,changed,outside};
assert.equal(outside.length,3);
assert.equal(outside.filter(r=>r.recomputedPaired).length,1);
assert.deepEqual([ids.size,rows.length,legacy.length,rebuilt.length,a.length,b.length,
    changed.length,summary.changedOnCommon,lost.length,gained.length],[310,279,171,170,169,169,22,20,2,1]);
assert.equal(summary.storedGrades.combined.historyBrier.toFixed(5),'0.19740');
// 1.14.3: 0.18455 before 35 more tracked 2000–05 games went on true playing time; 1.14.5: 0.18454 before 16 more.
assert.equal(summary.storedGrades.combined.estBrier.toFixed(5),'0.18453');
console.log(JSON.stringify(summary,null,2));
