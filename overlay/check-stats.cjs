// Our average over games of 5+ minutes against the PPG printed on every
// recorded card. Tracked players come from the payload, the rest from history.py.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const C=require('./model.cjs');
const root=path.join(__dirname,'..');
const payload=require('../build/overlay-data.json');
const directory=[...payload.roster,...payload.candidates];
const csv=name=>{
  const [head,...rows]=fs.readFileSync(path.join(root,'inputs',name),'utf8').trim().split(/\r?\n/).map(r=>r.split(','));
  return rows.map(r=>Object.fromEntries(head.map((k,i)=>[k,r[i]])));
};
function printed(){
  const seen=new Map();
  for(const file of ['cards.csv','session_cards.csv'])for(const r of csv(file)){
    if(!r.ppg||!r.start)continue; // cut off in the recording
    const era=Number(r.start),p=C.findPlayer(directory,r.name,era);
    assert.ok(p,r.name+' '+era);
    if(r.player_id)assert.equal(p.id,Number(r.player_id),r.name);
    seen.set([p.id,era,Number(r.ppg)].join('/'),{id:p.id,name:p.name,era,ppg:Number(r.ppg)});
  }
  return [...seen.values()];
}
function load(keys){
  const tracked=new Set(payload.roster.map(p=>p.id+'/'+p.era)),extra=[];
  const missing=[...new Set(keys.filter(k=>!tracked.has(k)))].map(k=>k.split('/').map(Number));
  for(let i=0;i<missing.length;i+=10)extra.push(...JSON.parse(execFileSync('python3',['-c',
    `import json,sys
from pathlib import Path
from overlay.history import lookup
print(json.dumps(lookup(Path('.'),json.load(open('build/history-index.json')),json.loads(sys.argv[1]))))`,
    JSON.stringify(missing.slice(i,i+10))],{cwd:root,maxBuffer:5e7})));
  return {roster:C.prepare({...payload,roster:[...payload.roster,...extra]}).roster,loaded:extra.length};
}
function compare(){
  const cards=printed(),{roster,loaded}=load(cards.map(c=>c.id+'/'+c.era));
  const rows=cards.map(c=>{
    const p=roster.find(x=>x.id===c.id&&x.era===c.era),{state,known,gap}=C.ppgCheck(c,p);
    const all=p.games.filter(g=>g.phase==='RS');
    return {...c,mean:p.ppg,known,gap,state,exact:gap<.05,allGames:all.reduce((s,g)=>s+g.points,0)/all.length};
  });
  return {rows,loaded};
}
module.exports={compare,load};
if(process.argv.includes('--list')){
  const {rows,loaded}=compare();
  const count=f=>rows.filter(f).length;
  console.log({cards:rows.length,onDemand:loaded,exact:count(r=>r.exact),withinTenth:count(r=>r.state==='match'),
    near:count(r=>r.state==='near'),check:count(r=>r.state==='check'),allGamesExact:count(r=>r.allGames.toFixed(1)===r.ppg.toFixed(1))});
  for(const r of rows.filter(r=>!r.exact))console.log(`${r.name} ${C.eraLabel(r.era)}: card ${r.ppg.toFixed(1)}, ours ${r.mean.toFixed(2)} (all games ${r.allGames.toFixed(2)})${r.state==='match'?'':'  <-- '+r.state}`);
}
