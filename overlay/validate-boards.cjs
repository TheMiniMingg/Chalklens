// Only the validator sees identities, dates, and outcomes of revealed games.
// Estimates are conditional on card grades. Never pass card PPG to a holdout.
const C=require('./model.cjs');
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(__dirname+'/../build/nba.sqlite',{readOnly:true});
const rows=db.prepare(`SELECT r.run_id,r.round,r.line,r.player_id pid,r.player name,r.era,
    r.app_pace pace,CASE r.app_defense WHEN 'Med' THEN 'Avg' ELSE r.app_defense END defense,
    r.app_minutes minutes,r.points,r.game_date date,g.season_end end,
    g.pace logPace,g.defense logDefense,g.minutes logMinutes,g.pace_est,g.opponent_drtg
  FROM review r JOIN games g USING(player_id,game_id) WHERE r.hint_status='complete'
  AND g.phase='RS' AND r.points IS NOT NULL`).all();
const blocked=new Set(db.prepare(`SELECT player_id,date FROM games WHERE game_id IN
  (SELECT game_id FROM review WHERE game_id IS NOT NULL)`).all().map(r=>r.player_id+'/'+r.date));
db.close();
const {roster,thresholds}=C.prepare(require('../build/overlay-data.json'));
const metrics=['exact','PPG blend','integrated','nearby grades'];
function rates(r){
  const a=r.assessment;
  return [r.exact.rate,a.withoutShooting,a.rate,r.adjusted??r.exact.rate];
}
function report(label,cases,names){
  const boards=Map.groupBy(cases,x=>x.board);
  const summary={label,cards:cases.length,rounds:0,pairs:0};
  const scores=names.map(name=>({name,brier:0,correct:0,top:0}));
  for(const {v,hit} of cases)scores.forEach((s,i)=>{
    if(!Number.isFinite(v[i]) || v[i]<0 || v[i]>1)throw Error('invalid rate');
    s.brier+=(v[i]-hit)**2/cases.length;
  });
  for(const board of boards.values()){
    const hits=board.filter(r=>r.hit),misses=board.filter(r=>!r.hit);
    if(!hits.length||!misses.length)continue;
    summary.rounds++;
    for(const h of hits)for(const m of misses){
      summary.pairs++;
      scores.forEach((s,i)=>s.correct+=h.v[i]===m.v[i]?0.5:Number(h.v[i]>m.v[i]));
    }
    scores.forEach((s,i)=>{
      const max=Math.max(...board.map(r=>r.v[i]));
      const best=board.filter(r=>r.v[i]===max);
      s.top+=best.filter(r=>r.hit).length/best.length;
    });
  }
  if(!cases.length || !summary.pairs)throw Error('No comparable pairs');
  console.log(summary,scores);
}
const agreement={},details={};
for(const r of rows){
  const keys=['pace','defense','minutes'];
  const mismatches=keys.filter(k=>r[k]!==r['log'+k[0].toUpperCase()+k.slice(1)]);
  const group=mismatches.join('+')||'all match';
  agreement[group]=(agreement[group]||0)+1;
  for(const k of mismatches){
    const b=C.bands[k], actual=r[k==='pace'?'logPace':'logDefense'];
    const cut=thresholds[r.era];
    const [value,lo,hi]=k==='pace'?[r.pace_est,cut.pace_med,cut.pace_fast]:
      [r.opponent_drtg,cut.def_avg,cut.def_weak];
    const d=details[k]??={adjacent:0,higherOnCard:0,withinOne:0};
    const delta=b.indexOf(r[k])-b.indexOf(actual);
    d.adjacent+=Number(Math.abs(delta)===1);
    d.higherOnCard+=Number(delta>0);
    d.withinOne+=Number(Math.abs(value-(Math.min(b.indexOf(r[k]),b.indexOf(actual))===0?lo:hi))<=1);
  }
}
console.log('Mismatch groups',agreement,details);
for(const mode of ['retrospective','strict','strict + all reveals removed']){
  const common=[],baseline=[];
  let noHistory=0,noMatch=0,thin=0;
  for(const {pid,name,era,pace,defense,minutes,date,end,run_id,round,line,points} of rows){
    const p=C.findPlayer(roster,name,era);
    const card={pid,name,era,pace,defense,minutes};
    const games=p.games.filter(g=>(mode==='retrospective'||(g.date<date && g.end<end)) &&
      (mode==='strict'||!blocked.has(pid+'/'+g.date)));
    const r=C.analyze([{id:pid,name,era,games}],card,line);
    if(mode==='strict'){
      const dated=C.analyzeBefore(roster,card,line,'rs',date);
      if(JSON.stringify(r.assessment)!==JSON.stringify(dated.assessment) && r.base.n)
        throw Error('Panel parity failed');
    }
    if(!r.base.n){noHistory++;continue;}
    if(!r.exact.n){noMatch++;continue;}
    const v=rates(r), board=run_id+'/'+round,hit=Number(points>line);
    baseline.push({board,hit,v:[v[0],v[3]]});
    if(r.assessment.rate==null){thin++;continue;}
    common.push({board,hit,v});
  }
  const label=mode==='strict'?'Primary dated history':
     mode==='retrospective'?'Full era minus revealed rows, future games and stored grades retained':
     'Legacy dated sensitivity, revealed rows removed, stored grades retained. See validate-removal.cjs';
  console.log(label,{total:rows.length,noHistory,noMatch,thin});
  report('common coverage',common,metrics);
  if(baseline.length!==common.length)report('all nonempty pools',baseline,['exact','nearby grades']);
}
