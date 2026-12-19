// Offline replay, step 3: what if the player had scrolled every board?
// The top two cards are the real recorded frames. The scroll is the one real
// full scroll in the recordings (DD965B from frame 8930): which rows each frame
// read and where. Its lower eight cards are replaced by stand-ins.
// usage: node scrolled.cjs OVERLAY_DIR FRAMES_DIR SPEC_DIR BOOK.sqlite PASS
// PASS first: an empty book; records picks 1 (and 2) as cleared on every board.
// PASS again: the same boards once more. Any other PASS changes each board a
// little; none of those may show SOLVED.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {panel,load,spec,data}=require('./panel.cjs');
const overlay=path.resolve(process.argv[2]),book=path.resolve(process.argv[5]),pass=process.argv[6];
const python=value=>JSON.parse(execFileSync('python3',['-I',path.join(overlay,'ladder_book.py')],
  {input:JSON.stringify(value),env:{...process.env,CHALK_LADDER_BOOK:book}}));
const id=c=>c.pid+'@'+c.era;
// The real scroll, as slots on the board.
const real=load('DD965B').filter(f=>f.frame>=8930&&f.frame<9080&&f.rows.length);
const slots=new Map();
for(const f of real)for(const r of f.rows)if(r.card.pid&&!slots.has(id(r.card)))slots.set(id(r.card),slots.size);
if(slots.size!==10)throw Error('expected one full scroll, got '+slots.size+' cards');
const scroll=real.filter(f=>f.rows.some(r=>slots.get(id(r.card))>1));
// Stand-ins: real players with a known PPG and fixed hints, different on every board.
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
const result=[];let total=0,done=Promise.resolve();
for(const v of ['604032','DD965B']){
  const p=panel(),w=p.window,list=load(v),boards=spec(v);
  w.overlayStatus('Connected · Waiting for cards');
  let g=0,sights=[],marks=0;
  const send=f=>{
    if(f.archive?.length)w.lensArchive(f.archive);
    w.invalidateLive(++g);
    w.liveFrame(f.rows,f.round,f.reset,f.terms,g,f.top&&pass!=='no-top');
  };
  const pump=async()=>{
    do{
      for(const m of p.messages.splice(0)){
        if(m.action==='bookMarks')marks+=m.cards.length?1:0;
        if(m.action==='ladder'){const reply=python(m.value);if(m.value.op==='sight')sights.push({...m.value,reply});w.ladderReply(m.token,reply);}
      }
      await new Promise(r=>setImmediate(r));
    }while(p.messages.length);
  };
  done=done.then(async()=>{
    for(const [start,end] of boards){
      const n=++total,own=list.filter(f=>f.frame>=start&&f.frame<end);
      const last=own.findLastIndex(f=>f.round&&f.rows.length===2&&f.rows.every(r=>r.card.pid));
      const row={board:n,booked:false,ordered:null,solved:false,near:'',blank:[]};result.push(row);
      sights=[];marks=0;
      for(const f of own.slice(0,last+1))send(f);
      await pump();
      const whole=start===8930;
      if(whole)for(const f of own.slice(last+1))send(f);
      else if(last>=0){
        const at=own[last],top=at.rows.map(r=>r.card),low=standIns(n,top);
        const known=c=>JSON.parse(p.run('JSON.stringify(knownPPG('+JSON.stringify(c)+'))'))[0]??null;
        let cards=[...top,...low.map(c=>({...c,ppg:known(c)}))];
        if(pass==='ppg')cards[6]={...cards[6],ppg:Math.round((cards[6].ppg+.3)*10)/10};
        if(pass==='player'){const other=standIns(n+500,cards).find(c=>!cards.some(k=>k.pid===c.pid));cards[7]={...cards[7],...other,ppg:known(other)};}
        if(pass==='hint')cards[5]={...cards[5],minutes:cards[5].minutes==='Low'?'High':'Low'};
        if(pass==='order')[cards[4],cards[5],cards[6],cards[7]]=[cards[6],cards[7],cards[4],cards[5]];
        const line=at.rows[0].line+(pass==='line'?.5:0);
        // A changed line is a different board from its first frame on.
        if(pass==='line'){send({rows:[],round:0,reset:true,terms:{},top:false});send({...at,rows:at.rows.map(r=>({...r,line}))});}
        for(const f of scroll)send({...f,archive:[],reset:false,round:at.round,terms:at.terms,rows:f.rows.map(r=>{
          const c=r.card.pid?cards[slots.get(id(r.card))]:null;
          return c?{card:{...c},line,n:0,over:0,rate:null,reason:'0 matches',left:r.left,y:r.y,height:r.height}:{...r,line};
        })});
      }
      await pump();
      const s=sights.at(-1),html=p.el('liveBook').innerHTML;
      if(!s)continue;
      Object.assign(row,{booked:!s.reply.error,ordered:s.board.ordered,solved:/SOLVED/.test(html)||marks>0,
        near:(html.match(/Near match · verify<\/b> · ([^<]*)/)||[])[1]||'',
        blank:s.board.cards.filter(c=>c.ppg==null).map(c=>c.name+(c.known_ppg.length?' (known '+c.known_ppg+')':''))});
      if(pass==='first'){
        const tokens=s.reply.cards.slice(0,s.board.round===1?2:1).map(c=>c.token);
        python({op:'record',board:s.board,run:s.run,picks:tokens,outcome:'passed'});
      }
    }
  });
}
done.then(()=>{
  const count=f=>result.filter(f).length,near={};
  for(const r of result)if(r.near)near[r.near]=(near[r.near]||0)+1;
  console.log(JSON.stringify({pass,boards:result.length,booked:count(r=>r.booked),orderProven:count(r=>r.ordered===true),
    solved:count(r=>r.solved),near,notBooked:result.filter(r=>!r.booked).map(r=>r.board),
    notSolved:pass==='again'?result.filter(r=>!r.solved).map(r=>r.board+': '+r.blank.join(', ')):undefined}));
});
