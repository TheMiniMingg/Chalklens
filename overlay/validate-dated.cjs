// Reproducible conditional replay. The archive and any later user transcription
// are separate populations. Do not read winner status as a label.
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const corrected=require('./corrected.cjs');
const {createHash}=require('node:crypto');
const root=path.join(__dirname,'..');
const files=process.argv.includes('--app')?path.join(root,'build/ChalkLens.app/Contents/Resources'):null;
const model=path.join(files||__dirname,'model.cjs');
const payload=path.join(files||path.join(root,'build'),'overlay-data.json');
const C=require(model);
const {roster}=C.prepare(require(payload));
const sha=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const gameKey=(pid,date)=>pid+'/'+date;

// Link runs sharing even one known NBA game before subsetting by score
// availability. A component can contain multiple players or repeat picks.
function linkRuns(rows) {
  const parents=new Map(),games=new Map();
  function find(x){
    if(!parents.has(x))parents.set(x,x);
    if(parents.get(x)!==x)parents.set(x,find(parents.get(x)));
    return parents.get(x);
  }
  for(const {run,game} of rows) {
    if(!game)continue;
    if(games.has(game))parents.set(find(run),find(games.get(game)));
    games.set(game,run);
  }
  return rows.map(r=>({...r,cluster:find(r.run)}));
}

// Hold the set of scored cards fixed for both methods in each draw.
// Unobserved games, shared players and common history can still link clusters.
function paired(rows){
  if(!rows.length)return null;
  const loss=(x,y)=>(x-y)**2;
  const groups=Array.from(Map.groupBy(rows,r=>r.cluster).values(),part=>[
    part.length,part.reduce((s,r)=>s+loss(r.history,r.clear),0),
    part.reduce((s,r)=>s+loss(r.est,r.clear),0)]);
  const sum=i=>groups.reduce((s,g)=>s+g[i],0)/rows.length;
  const seed=20261216;
  let state=seed;
  const draws=[];
  if(groups.length>1)for(let i=0;i<10000;i++){
    let n=0,d=0;
    for(let j=0;j<groups.length;j++){
      state=(Math.imul(1664525,state)+1013904223)>>>0;
      const [count,h,e]=groups[Math.floor(groups.length*state/2**32)];
      n+=count;d+=e-h;
    }
    draws.push(d/n);
  }
  draws.sort((a,b)=>a-b);
  return {cards:rows.length,clears:rows.reduce((s,r)=>s+r.clear,0),
    runs:new Set(rows.map(r=>r.run)).size,clusters:groups.length,
    historyBrier:sum(1),estBrier:sum(2),estMinusHistory:sum(2)-sum(1),
    seed,draws:draws.length,clusterPercentiles95:draws.length?[draws[249],draws[9749]]:null};
}

function summarize(rows){
  const counts={};
  for(const {status} of rows)counts[status]=(counts[status]||0)+1;
  const known=rows.filter(r=>r.clear!=null);
  const exact=known.filter(r=>r.history!=null);
  const common=exact.filter(r=>r.est!=null);
  return {rows:rows.length,known:known.length,distinctGames:new Set(known.map(r=>r.game)).size,
          statuses:counts,historyCards:exact.length,common:paired(common)};
}

// Compare the entire training membership to a second implementation using
// SQL game IDs and season_end. Targets never supply box scores or PPG.
function replay(row,db,players=roster){
  const {run,round,game,date,pid,name,era,pace,minutes,defense,line,points,source}=row;
  const card={pid,name,era,pace,minutes,defense};
  // Selection and how the score became visible are independent attributes.
  const {observation,board,slot,picked,pickOrder,winnerSlot,scoreSource,scoreReference}=row;
  const out={run,round,game,date,source,observation,board,slot,picked,pickOrder,
    winnerSlot,scoreSource,scoreReference,...card,line,points,clear:null,history:null,est:null};
  if(points==null || !date || !game)return {...out,status:'unrevealed'};
  assert.ok(C.validLine(line) && Number.isInteger(points));
  const target=db.prepare('SELECT * FROM games WHERE player_id=? AND game_id=?').get(pid,game);
  assert.ok(target && target.date===date && target.era===era && target.phase==='RS' && target.points===points,
            'Target identity or score mismatch '+gameKey(pid,date));
  const r=C.analyzeBefore(players,card,line,'rs',date);
  assert.ok(r.exact && r.player.id===pid && r.assessment.ppg===r.minutes.mean);
  const prior=db.prepare(`SELECT date,game_id,points,seconds,pace,defense,minutes FROM games WHERE
    player_id=? AND era=? AND phase='RS' AND season_end<? AND date<? AND game_id<>? ORDER BY date DESC`)
    .all(pid,era,target.season_end,date,game);
  assert.deepEqual(r.player.games.filter(g=>g.phase==='RS').map(g=>g.date),prior.map(g=>g.date));
  const matches=prior.filter(g=>g.seconds>=300 && g.pace===pace && g.defense===defense && g.minutes===minutes);
  assert.deepEqual(r.games.map(g=>g.date),matches.map(g=>g.date));
  assert.equal(r.exact.over,matches.filter(g=>g.points>line).length);
  assert.ok(r.player.games.every(g=>g.end<target.season_end && g.date<date));
  return {...out,clear:Number(points>line),targetSeasonEnd:target.season_end,priorN:prior.length,
          latestEligibleDate:prior[0]?.date??null,over:r.exact.over,n:r.exact.n,
          history:r.exact.rate,est:r.assessment.rate,status:r.assessment.reason||'both'};
}

function archive(){
  const db=corrected();
  try {
    const flow=db.prepare(`SELECT count(*) recordedRows, count(points) visibleScores,
      sum(points IS NULL AND outcome IS NOT NULL) imputed,
      sum(picked=1 AND points IS NULL) unrevealedPicks FROM review`).get();
    assert.equal(flow.imputed,0);
    const input=db.prepare(`SELECT run_id run, round, player_id pid, player name, era, line, points,
      observation_id observation, board, slot, picked, pick_order pickOrder, winner_slot winnerSlot,
      CASE WHEN winner_slot IS NOT NULL THEN 'winnerSheet' ELSE 'direct' END scoreSource,
      source scoreReference,
      app_pace pace, replace(app_defense,'Med','Avg') defense, app_minutes minutes,
      game_date date, game_id game, CASE WHEN picked=1 THEN 'selected'
      WHEN winner_slot IS NOT NULL THEN 'panelOnly' ELSE 'other' END source FROM review
      WHERE points IS NOT NULL AND phase='RS' AND hint_status='complete'
      ORDER BY run_id,round,player_id`).all();
    const rows=linkRuns(input.map(row=>replay(row,db)));
    const selected=rows.filter(r=>r.picked===1);
    const fromSheet=selected.filter(r=>r.scoreSource==='winnerSheet');
    assert.equal(fromSheet.length,5);
    assert.ok(fromSheet.every(r=>r.pickOrder===2 && r.winnerSlot && r.scoreReference));
    assert.deepEqual(fromSheet.filter(r=>r.est!=null).map(r=>r.name),['Jerry Stackhouse','Russell Westbrook']);
    const summary={flow,model:sha(model),payload:sha(payload),
      input:createHash('sha256').update(JSON.stringify(input)).digest('hex'),
      selected:summarize(selected),selectedViaSheet:summarize(fromSheet),
      excludingSelectedViaSheet:summarize(selected.filter(r=>r.scoreSource!=='winnerSheet')),
      panelOnly:summarize(rows.filter(r=>r.source==='panelOnly')),combined:summarize(rows)};
    // Regression anchors for the archived sample. A changed sample needs its own review.
    assert.deepEqual([rows.length,summary.selected.rows,summary.panelOnly.rows,summary.combined.historyCards,
      summary.combined.common.cards],[279,104,175,211,172]);
    assert.equal(summary.combined.common.historyBrier.toFixed(5),'0.19084');
    assert.equal(summary.combined.common.estBrier.toFixed(5),'0.18131'); // 0.18132 until 1.14.5's 16 tracked true-minute games
    console.log(JSON.stringify(summary,null,2));
    if(process.argv.includes('--rows'))
      fs.writeFileSync(path.join(root,'build/dated-replay.json'),JSON.stringify(rows,null,2)+'\n');
  } finally {db.close();}
}
if(require.main===module)archive();
module.exports={linkRuns,paired,replay,summarize};
