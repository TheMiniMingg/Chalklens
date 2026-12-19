// Offline replay, step 2. Sends the frames from Frames.swift to the real panel
// code and reports what each recorded board would have done in the ladder book.
// usage: node panel.cjs OVERLAY_DIR FRAMES_DIR SPEC_DIR [--json]
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const [overlay,frames,specs]=process.argv.slice(2,5).map(p=>path.resolve(p));
const load=v=>fs.readFileSync(path.join(frames,v+'.jsonl'),'utf8').trim().split('\n').map(l=>JSON.parse(l));
const spec=v=>fs.readFileSync(path.join(specs,'spec-'+v+'.txt'),'utf8').trim().split('\n').map(l=>l.split(' ').map(Number));
const data=path.resolve(__dirname,'../../build/overlay-data.json');
const read=f=>fs.readFileSync(path.join(overlay,f),'utf8');
function panel(){
  const elements={},messages=[];
  const el=id=>elements[id]??={id,textContent:'',innerHTML:'',disabled:false,checked:false,lastChild:{},value:'',hidden:true,
    classList:{remove(){},toggle(){}},add(){},setAttribute(){},toggleAttribute(){},querySelectorAll(){return [];},
    querySelector(q){return el(id+q);},focus(){},showModal(){this.open=true;},close(){this.open=false;}};
  const document={getElementById:id=>['runLog','liveCalculation','eraPoints'].includes(id)?null:el(id),
    body:{classList:{add(){},remove(){},contains:()=>false,toggle(){}}}};
  const window={webkit:{messageHandlers:{lens:{postMessage:m=>messages.push(structuredClone(m))}}},
    localStorage:{length:0,key(){},getItem(){},setItem(){},removeItem(){}},addEventListener(){}};
  el('sample').value='rs';
  el('data').textContent=fs.readFileSync(data,'utf8');
  el('evaluations').textContent=JSON.stringify({boards:[],model:'replay',data:'replay',archive:'replay'});
  const ctx=vm.createContext({document,window,Option:class{},setTimeout:()=>0,clearTimeout(){}});
  for(const f of ['model.cjs','ladder.cjs','realistic.cjs','journal.cjs','panel.js','scenario.js','review.js','runs.js','book.js'])
    vm.runInContext(read(f),ctx,{filename:f});
  window.configureLens('1.14.0',true,true);
  return {window,el,messages,run:c=>vm.runInContext(c,ctx)};
}
module.exports={panel,load,spec,data};
if(require.main!==module)return;
const out=[];
(async()=>{for(const v of ['604032','DD965B']){
  const p=panel(),w=p.window;
  w.overlayStatus('Connected · Waiting for cards');
  const list=load(v);
  const boards=spec(v).map(([start,end])=>({video:v,start,end,frames:0,cards:new Map(),headers:new Set(),
      max:0,sights:[],picks:new Set(),skipped:0,titles:new Map(),first:null,ppg:{}}));
  let g=0;
  for(const f of list){
    if(f.archive.length)w.lensArchive(f.archive);
    w.invalidateLive(++g);
    w.liveFrame(f.rows,f.round,f.reset,f.terms,g,f.top);
    // The book's first call asks for the last run. There is none here.
    const first=p.messages.findIndex(m=>m.value?.op==='recent');
    if(first>=0){w.ladderReply(p.messages.splice(first,1)[0].token,{run:null,rungs:[]});await new Promise(r=>setImmediate(r));}
    const at=boards.filter(b=>f.frame>=b.start&&f.frame<b.end);
    const b=at.at(-1);if(!b)continue;
    b.frames++;
    const s=JSON.parse(p.run('JSON.stringify({n:liveCards.length,line:liveLine,round:liveRound,seen:recent.size,cards:liveCards.map(r=>[r.card.name,r.card.ppg,r.reason||""])})'));
    const title=p.el('liveTitle').textContent;
    b.titles.set(title,(b.titles.get(title)||0)+1);
    if(f.rows.length){
      b.headers.add(f.round+'|'+f.rows[0].line);
      b.first??={frame:f.frame,round:f.round,names:f.rows.map(r=>r.card.name)};
      if(f.round)for(const c of f.terms.picks||[])b.picks.add(c);
    }
    for(const r of f.rows)if(!r.card.pid)b.skipped++;
    if(s.n>=b.max){b.max=s.n;b.final=s;}
    for(const m of p.messages.splice(0))if(m.action==='ladder'&&m.value.op==='sight')
      b.sights.push({frame:f.frame,key:m.value.board.round+'|'+m.value.board.line,ordered:m.value.board.ordered,cards:m.value.board.cards.map(c=>c.name+' '+c.ppg)});
  }
  out.push(...boards);
}
out.forEach((b,i)=>b.board=i+1);
if(process.argv[5]==='--json')console.log(JSON.stringify(out,(k,v)=>v instanceof Map?[...v]:v instanceof Set?[...v]:v));
else{
  for(const b of out)console.log(String(b.board).padStart(2),b.video,b.start,'frames',b.frames,'max',b.max,'hdr',[...b.headers].join(' '),'picks',[...b.picks].join(','),'noID',b.skipped,'sights',b.sights.length,'|',(b.final?.cards||[]).map(c=>c[0]+' '+(c[1]??'–')+(c[2]?'!':'')).join('; '));
  console.log('boards',out.length,'booked',out.filter(b=>b.sights.length).length);
}
})();
