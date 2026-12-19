// Offline replay, step 4: which run each board ends up in, with the reveals and
// results screens between the boards. Every board is scrolled as in scrolled.cjs
// and gets its picks without a result, so only Lens can mark it passed.
// usage: node runs.cjs OVERLAY_DIR FRAMES_DIR SPEC_DIR NEW_BOOK.sqlite [restart]
// restart: Lens is closed after every board. The player continues the run when
// asked and the game did go on, and otherwise says no.
const path=require('node:path'),fs=require('node:fs'),{execFileSync}=require('node:child_process');
const {panel,load,spec,data}=require('./panel.cjs');
const overlay=path.resolve(process.argv[2]),book=path.resolve(process.argv[5]),restart=process.argv[6]==='restart';
if(fs.existsSync(book))throw Error('use a new book');
const python=value=>JSON.parse(execFileSync('python3',['-I',path.join(overlay,'ladder_book.py')],
  {input:JSON.stringify(value),env:{...process.env,CHALK_LADDER_BOOK:book}}));
const id=c=>c.pid+'@'+c.era;
const real=load('DD965B').filter(f=>f.frame>=8930&&f.frame<9080&&f.rows.length);
const slots=new Map();
for(const f of real)for(const r of f.rows)if(r.card.pid&&!slots.has(id(r.card)))slots.set(id(r.card),slots.size);
const scroll=real.filter(f=>f.rows.some(r=>slots.get(id(r.card))>1));
const roster=JSON.parse(fs.readFileSync(data,'utf8')).roster.filter(p=>p.games.length>60);
const pick=(list,n)=>list[n%list.length];
function standIns(n,top){
  const used=new Set(top.map(c=>c.pid)),out=[];
  for(let k=n*37;out.length<8;k+=13){
    const p=pick(roster,k);if(used.has(p.id))continue;
    used.add(p.id);
    out.push({pid:p.id,era:p.era,name:p.name,pace:pick(['Slow','Med','Fast'],k),defense:pick(['Elite','Avg','Weak'],k>>2),
      minutes:pick(['Low','Med','High'],k>>3)});
  }
  return out;
}
(async()=>{
  const boards=[];let total=0,asked=0,prompted=0,wrong=0;
  for(const v of ['604032','DD965B']){
    const list=load(v),marks=spec(v);
    let p,g;
    const open=()=>{p=panel();g=0;p.window.overlayStatus('Connected · Waiting for cards');
      p.window.lensArchive(list.flatMap(f=>f.archive||[]));};
    open();
    const send=f=>{p.window.invalidateLive(++g);p.window.liveFrame(f.rows,f.round,f.reset,f.terms,g,f.top);};
    let sights=[];
    const pump=async()=>{
      do{
        for(const m of p.messages.splice(0))if(m.action==='ladder'){
          const reply=python(m.value);
          if(m.value.op==='sight')sights.push(m.value);
          p.window.ladderReply(m.token,reply);
        }
        await new Promise(r=>setImmediate(r));
      }while(p.messages.length);
    };
    let before=0;
    for(const [i,[start]] of marks.entries()){
      const n=++total,own=list.filter(f=>f.frame>=start&&f.frame<(marks[i+1]?.[0]??Infinity));
      const last=own.findLastIndex(f=>f.frame<marks[i][1]&&f.round&&f.rows.length===2&&f.rows.every(r=>r.card.pid));
      if(last<0){console.log('no full row',v,start);continue;}
      const at=own[last],whole=start===8930,goesOn=at.round===before+1&&before>0;
      before=at.round;
      const top=at.rows.map(r=>r.card),known=c=>JSON.parse(p.run('JSON.stringify(knownPPG('+JSON.stringify(c)+'))'))[0]??null;
      const cards=[...top,...standIns(n,top).map(c=>({...c,ppg:known(c)}))];
      sights=[];
      for(const f of own.slice(0,last+1))send(f);
      if(!whole)for(const f of scroll)send({...f,reset:false,round:at.round,terms:at.terms,rows:f.rows.map(r=>{
        const c=r.card.pid?cards[slots.get(id(r.card))]:null;
        return c?{card:{...c},line:at.rows[0].line,n:0,over:0,rate:null,reason:'0 matches',left:r.left,y:r.y,height:r.height}:{...r,line:at.rows[0].line};
      })});
      await pump();
      if(whole&&!sights.length){for(const f of own.slice(last+1))send(f);await pump();}
      const html=()=>p.el('liveBook').innerHTML;
      const offer=/Continue previous run\?/.test(html());
      if(offer){
        asked++;
        if(goesOn){p.el('liveJoin').onclick();await pump();}else{wrong++;p.el('liveSplit').onclick();}
      }
      if(/Last run's R\d result/.test(html()))prompted++;
      const s=sights.at(-1);
      const run=s&&(python({op:'recent'}).run?.id??s.run.id); // the join may have moved it
      if(s)python({op:'record',board:s.board,run:{id:run},need:s.need,picks:s.board.cards.slice(0,s.need).map(c=>c.pid+'@'+c.era+':'+[c.pace,c.defense==='Med'?'Avg':c.defense,c.minutes].join('/')),outcome:'unknown'});
      boards.push({n,v,start,round:at.round,goesOn,key:s&&s.board,run});
      if(!whole)for(const f of own.slice(last+1))send(f); // the reveal, results and menus
      await pump();
      if(restart)open();
    }
  }
  const rows=boards.map(b=>({...b,outcome:b.key&&python({op:'lookup',board:b.key,run:{id:b.run}}).current?.outcome}));
  const next=b=>rows.find(x=>x.n===b.n+1&&x.v===b.v);
  const should=rows.filter(b=>next(b)?.goesOn),ended=rows.filter(b=>!next(b)?.goesOn);
  console.log(JSON.stringify({restart,boards:rows.length,saved:rows.filter(b=>b.key).length,
    games:rows.filter(b=>!b.goesOn).length,runs:python({op:'stats'}).runs,
    passedBoards:should.length,markedPassed:should.filter(b=>b.outcome==='passed').length,
    lastBoards:ended.length,leftUnknown:ended.filter(b=>b.outcome==='unknown').length,
    asked,askedAfterTheGameEnded:wrong,askedForResult:prompted}));
  for(const b of should)if(b.outcome!=='passed')console.log('  not marked passed: board',b.n,b.v,b.start,'R'+b.round);
  for(const b of ended)if(b.outcome!=='unknown')console.log('  wrongly marked: board',b.n,b.v,b.start,'R'+b.round,b.outcome);
})();
