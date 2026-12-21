// NBA controls only. Schedule, identity, era, line and the appearance universe
// are given. No scoring inputs from the target box in the chronological arm.
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const path=require('node:path');
const base=process.argv.includes('--app')?'../build/ChalkLens.app/Contents/Resources/':null;
const C=require(base?base+'model.cjs':'./model.cjs');
const lines=[15.5,16.5,17.5,20.5,25.5,30.5];
const metrics=['history','PPGBlend','Est'];

// Joint modal grades from earlier completed seasons of the same player-era.
// Use fixed category order for ties. No fitting to the free games.
function proxy(games){
  let best=0,result=null;
  for(const pace of C.bands.pace)for(const minutes of C.bands.minutes){
    const n=games.filter(g=>g.minutes===minutes && g.pace===pace).length;
    if(n>best){best=n;result={pace,minutes};}
  }
  return result;
}
function predictor(p,end){
  const {id,name,era}=p;
  const games=p.games.filter(g=>g.phase==='RS' && g.end<end);
  if(!games.length)return null;
  const train={id,name,era,games},cache=new Map(),prior=proxy(games);
  const last=games.reduce((v,g)=>g.date>v?g.date:v,'');
  return function(day,defense,grades=prior){
    assert.ok(last<day);
    if(!defense)return {reason:'noPriorDefense'};
    const {pace,minutes}=grades;
    const key=[pace,minutes,defense].join('/');
    if(!cache.has(key)){
      const card={pid:id,name,era,pace,minutes,defense};
      const scored=lines.map(l=>C.analyze([train],card,l));
      const first=scored[0];
      const reason=!first.exact.n?'noMatches':first.assessment.rate==null?'noEst':null;
      cache.set(key,reason?{reason}:{n:first.exact.n,values:scored.map(x=>[x.exact.rate,x.assessment.withoutShooting,x.assessment.rate])});
    }
    return cache.get(key);
  };
}
// Rank only within season and line. These comparisons reuse appearances.
function concordance(groups){
  const credit=metrics.map(()=>0);
  let pairs=0;
  for(const group of groups.values())for(const [i] of metrics.entries()){
    group.sort((a,b)=>a.v[i]-b.v[i]);
    let below=0;
    for(let j=0;j<group.length;){
      const value=group[j].v[i];
      let yes=0,no=0;
      while(j<group.length && group[j].v[i]===value){
        if(group[j++].hit)yes++;else no++;
      }
      credit[i]+=yes*(below+no/2);
      below+=no;
    }
    if(i===0)pairs+=below*(group.length-below);
  }
  return {pairs,...Object.fromEntries(metrics.map((m,i)=>[m,credit[i]/pairs]))};
}
function accumulator(ranking=false){
  const sum=metrics.map(()=>0);
  const groups=new Map();
  const thin=ranking?accumulator():null;
  const coverage={noPriorPlayer:0,noPriorDefense:0,noMatches:0,noEst:0,scored:0};
  return {
    add(r,points,end){
      if(r.reason){coverage[r.reason]++;return;}
      coverage.scored++;
      if(ranking){
        if(r.n<10)thin.add(r,points);
        r.values.forEach((v,i)=>{
          const key=end+'/'+i;
          if(!groups.has(key))groups.set(key,[]);
          groups.get(key).push({v,hit:points>lines[i]});
        });
      }
      r.values.forEach((v,i)=>v.forEach((p,j)=>{
        assert.ok(Number.isFinite(p) && p>=0 && p<=1);
        sum[j]+=(p-Number(points>lines[i]))**2;
      }));
    },
    report(){
      const comparisons=coverage.scored*lines.length;
      const detail=ranking?{concordance:concordance(groups),thin:thin.report()}:{};
      return {coverage,comparisons,brier:Object.fromEntries(metrics.map((m,i)=>[m,sum[i]/comparisons])),...detail};
    }
  };
}
function main(){
  const {roster}=C.prepare(require(base?base+'overlay-data.json':'../build/overlay-data.json'));
  const defense=JSON.parse(execFileSync('python3',['-B',path.join(__dirname,'prior_defense.py')],{maxBuffer:8000000}));
  const names=['legacyRetrospective','earlierDefenseRealizedPaceMinutes','chronological'];
  const make=(ranking=false)=>names.map(()=>accumulator(ranking));
  const all=make(true),common=make(),pair=make();
  let targets=0,openers=0,gradeChanges=0,predictableChanges=0;
  for(const p of roster){
    for(const [end,rows] of Map.groupBy(p.games.filter(g=>g.phase==='RS'),g=>g.end)){
      const predict=predictor(p,end);
      for(const g of rows){
        targets++;
        const [prior,count,through]=defense[g.date+'/'+g.opp];
        assert.ok(count>0?through<g.date && prior:through===null && prior===null);
        if(!count)openers++;
        if(count && prior!==g.defense){gradeChanges++;if(predict)predictableChanges++;}
        if(!predict){all.forEach(a=>a.add({reason:'noPriorPlayer'}));continue;}
        // The first two are retrospective diagnostics. Only the third is chronological.
        const before=predict(g.date,prior);
        const results=[predict(g.date,g.defense,g),predict(g.date,prior,g),before];
        results.forEach((r,i)=>all[i].add(r,g.points,end));
        if(results.every(r=>!r.reason))results.forEach((r,i)=>common[i].add(r,g.points));
        if(results[0].values && results[1].values)
          results.slice(0,2).forEach((r,i)=>pair[i].add(r,g.points));
      }
    }
  }
  const table=group=>Object.fromEntries(group.map((a,i)=>[names[i],a.report()]));
  const output={lines,targets,openers,gradeChanges,predictableChanges,all:table(all),
    commonDefenseDiagnostic:table(pair.slice(0,2)),commonAllThree:table(common)};
  for(const {coverage} of Object.values(output.all))
    assert.equal(Object.values(coverage).reduce((a,b)=>a+b),targets);
  const old=output.all.legacyRetrospective;
  assert.equal(targets,83697);
  // 1.14.3: 35 more tracked 2000–05 games on true playing time (48852, 0.168487, 155909684, 49035 before).
  // 1.14.5: 16 more (48849, 0.168507, 155895099, 49033 before).
  assert.equal(old.coverage.scored,48848);
  assert.equal(old.brier.Est.toFixed(6),'0.168488');
  assert.equal(old.concordance.pairs,155890989);
  assert.equal(output.all.chronological.coverage.scored,61661);
  assert.equal(output.all.earlierDefenseRealizedPaceMinutes.coverage.scored,49032);
  console.log(JSON.stringify(output,null,2));
}
if(require.main===module)main();
module.exports={predictor,proxy};
