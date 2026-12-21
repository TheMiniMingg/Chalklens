// Ladder book view against the real ladder_book.py with a temporary SQLite file.
// DOM stubs only. No WebKit, screen access or the user's book.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),clock=require('./check-clock.cjs');
const read=name=>fs.readFileSync(__dirname+'/'+name,'utf8');
const hints=[['Slow','Avg','High'],['Slow','Avg','High'],['Med','Weak','High'],['Fast','Elite','Med'],['Fast','Avg','Low'],
  ['Med','Avg','Med'],['Slow','Weak','Low'],['Med','Elite','High'],['Fast','Weak','Med'],['Slow','Avg','Low']];
const cards=(shift=0)=>hints.map(([pace,defense,minutes],i)=>({pid:300+i+shift,era:2010,name:'Player '+(i+1+shift),ppg:15+i,pace,defense,minutes}));
const everyone=[0,50,100,150].flatMap(cards).map(c=>({id:c.pid,era:c.era,name:c.name}));
function panel(saved={},lens=true){
  const elements={},messages=[];
  const el=id=>elements[id]??={
    id,textContent:'',innerHTML:'',disabled:false,checked:false,lastChild:{},value:'',hidden:true,
    classList:{set:new Set(),add(...k){k.forEach(x=>this.set.add(x));},remove(...k){k.forEach(x=>this.set.delete(x));},contains(k){return this.set.has(k);},
      toggle(k,on=!this.set.has(k)){on?this.set.add(k):this.set.delete(k);return on;}},add(){},setAttribute(k,v){this[k]=v;},
    toggleAttribute(k,v){this[k]=v;},querySelectorAll(){return [];},
    // The record sheet looks up its inputs by attribute, such as [data-pick="2"].
    querySelector(q){return el(id+q);},
    focus(){},showModal(){this.open=true;},close(){this.open=false;}
  };
  const document={getElementById:id=>['runLog','liveCalculation'].includes(id)?null:el(id),
    body:{classList:{add(){},remove(){},contains:()=>false,toggle(){}}}};
  const values=new Map(Object.entries(saved));
  const localStorage={get length(){return values.size},key:i=>[...values.keys()][i],getItem:k=>values.get(k),
    setItem(k,v){values.set(k,v);},removeItem(k){values.delete(k);}};
  const window={webkit:lens?{messageHandlers:{lens:{postMessage:m=>messages.push(structuredClone(m))}}}:undefined,
    localStorage,addEventListener(){}};
  el('sample').value='rs';
  el('data').textContent=JSON.stringify({roster:[],boards:{},candidates:everyone,thresholds:{}});
  el('evaluations').textContent=JSON.stringify({boards:[],model:'synthetic',data:'synthetic',archive:'synthetic'});
  const {tick,...timers}=clock();
  const ctx=vm.createContext({document,window,Option:class{},...timers});
  for(const f of ['model.cjs','ladder.cjs','realistic.cjs','journal.cjs','panel.js','scenario.js','review.js','runs.js','book.js'])
    vm.runInContext(read(f),ctx,{filename:f});
  window.configureLens('1.14.0',true,true);
  const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'book-')),'book.sqlite');
  return {window,tick,el,messages,marks:[],tips:[],file,run:code=>vm.runInContext(code,ctx),
    book:window.Book,live:()=>el('liveBook').innerHTML};
}
// Boards written straight to the book are in proven board order unless they say otherwise.
const python=(file,value)=>JSON.parse(execFileSync('python3',['-I',path.join(__dirname,'ladder_book.py')],
  {input:JSON.stringify(value.board?{...value,board:{ordered:true,...value.board}}:value),env:{...process.env,CHALK_LADDER_BOOK:file}}));
const stats=p=>python(p.file,{op:'stats'});
// Answer every pending bridge request with the real helper, as Lens.swift does.
async function pump(p){
  do{
    while(p.messages.length){
      const m=p.messages.shift();
      if(m.action==='bookMarks')p.marks.push(m);
      if(m.action==='cashTip')p.tips.push(m);
      if(m.action==='ladder')p.window.ladderReply(m.token,python(p.file,m.value));
    }
    await new Promise(r=>setImmediate(r));
  }while(p.messages.length);
}
// The first call asks for the last run and holds the others back. Tests that
// answer by hand let that one through first.
async function ready(p){
  const i=p.messages.findIndex(m=>m.value?.op==='recent');
  if(i<0)return;
  const [m]=p.messages.splice(i,1);
  p.window.ladderReply(m.token,python(p.file,m.value));
  await new Promise(r=>setImmediate(r));
}
const token=c=>c.pid+'@'+c.era+':'+[c.pace,c.defense,c.minutes].join('/');
// Fill in and save the sheet that a Record or Log button opened.
async function save(p,button,{picks=[],cleared=[],outcome}={}){
  p.el(button).onclick();
  for(let i=0;i<10;i++){
    p.el('sheet[data-pick="'+i+'"]').checked=picks.includes(i);
    p.el('sheet[data-result="'+i+'"]').value=cleared.includes(i)?'cleared':'';
    p.el('sheet[data-points="'+i+'"]').valueAsNumber=NaN;
  }
  if(outcome)p.el('bookOutcome').value=outcome;
  p.el('bookSave').onclick();
  await pump(p);
}
// A book in which an earlier run solved R1 (Player 3 + Player 4).
async function solved(change={}){
  const p=panel(),board={round:1,line:16.5,cards:cards().map((c,i)=>({...c,...change[i]}))};
  python(p.file,{op:'record',board,run:{id:'earlier'},picks:[token(cards()[2]),token(cards()[3])],outcome:'passed'});
  return p;
}
async function see(p,list,line=16.5,round=1,picks=[],ordered=true){p.book.sightLive(list,line,round,picks,ordered);await pump(p);}
// Frames without a board: the results screen, or one that could not be read.
const live=p=>p.window.overlayStatus('Connected · Waiting for cards');
const results=p=>{live(p);p.window.liveFrame([],0,true);};
const blank=p=>{live(p);p.window.liveFrame([],0,false);};
const flags=p=>cards().map(c=>p.book.tag(c,'live')).join('');
// WINNER pick cards for the cards at these places on the board (1.14.5).
const winner=(p,list,line,round,places)=>places.forEach(i=>p.book.screen({kind:'pick',name:list[i].name,points:Math.ceil(line)+3,verdict:'cleared',round,line}));

test('only an identical board shows SOLVED, names and per-card flags',async()=>{
  const p=await solved();
  await see(p,cards());
  assert.match(p.live(),/SOLVED<\/b> · pick Player 3 \+ Player 4/);
  assert.match(p.live(),/Seen 1× before · seed played 1×/);
  assert.match(p.book.tag(cards()[2],'live'),/Cleared/);
  assert.equal(p.book.tag(cards()[0],'live'),'');
  assert.deepEqual(p.marks.map(m=>[m.round,m.line,m.cards.map(c=>c.pid)]),[[1,16.5,[302,303]]]);
  assert.equal(p.marks[0].cards[0].ppg,17);
});
test('card order, an unread PPG or another PPG is only a near match',async()=>{
  const swapped=cards();[swapped[0],swapped[1]]=[swapped[1],swapped[0]];
  const change=(i,fields)=>cards().map((c,k)=>k===i?{...c,...fields}:c);
  for(const [list,why] of [[swapped,'card order differs'],[change(5,{ppg:null}),'PPG not read'],
    [change(5,{ppg:20.1}),'PPG differs'],[[...change(5,{ppg:null})].reverse(),'card order differs · PPG not read']]){
    const p=await solved();
    await see(p,list);
    assert.ok(p.live().includes('Near match · verify</b> · '+why),p.live());
    // The note names a card to look at again, never an answer.
    assert.doesNotMatch(p.live().replace(" · Player 6's PPG not read",''),/SOLVED|solved|Player|seed played/);
    assert.equal(flags(p),'');
    assert.equal(p.marks.length,0);
    // The correct reading of the same board then earns the flag.
    await see(p,cards());
    assert.match(p.live(),/SOLVED/);
    // Losing a PPG afterwards takes it away again at once.
    p.book.sightLive(change(5,{ppg:20.1}),16.5,1,[],true);
    assert.doesNotMatch(p.live(),/SOLVED/);
    assert.equal(flags(p),'');
    await pump(p);
    assert.doesNotMatch(p.live(),/SOLVED/);
  }
  // The earlier run itself never read every PPG.
  const p=await solved({5:{ppg:null}});
  await see(p,cards());
  assert.match(p.live(),/Near match/);
  assert.doesNotMatch(p.live(),/SOLVED|Player/);
  // This board was seen first, but the answer belongs to a lookalike game.
  const twin=panel();
  python(twin.file,{op:'sight',board:{round:1,line:16.5,cards:cards()},run:{id:'first'}});
  python(twin.file,{op:'record',board:{round:1,line:16.5,cards:change(5,{ppg:20.1})},run:{id:'twin'},
    picks:[token(cards()[2]),token(cards()[3])],outcome:'passed'});
  await see(twin,cards());
  assert.match(twin.live(),/Near match · verify<\/b> · answer came from a different reading/);
  assert.doesNotMatch(twin.live(),/SOLVED|Player/);
  assert.equal(flags(twin),'');
  assert.equal(twin.marks.length,0);
  // Another line, round, hint or player is simply a new board.
  for(const [list,line,round] of [[cards(),17.5,1],[cards(),16.5,2],[change(0,{minutes:'Low'}),16.5,1],[change(0,{pid:999}),16.5,1]]){
    const q=await solved();
    await see(q,list,line,round);
    assert.match(q.live(),/New board · Board saved · picks not logged/);
    assert.doesNotMatch(q.live(),/SOLVED|Near match|Player/);
  }
});
test('a conflict withholds every answer on that board',async()=>{
  const p=await solved();
  python(p.file,{op:'record',board:{round:1,line:16.5,cards:cards()},run:{id:'other'},picks:[token(cards()[2]),token(cards()[6])],outcome:'lost',
    results:{[token(cards()[2])]:'missed'}});
  await see(p,cards());
  assert.match(p.live(),/Conflict<\/b> · Player 3/);
  assert.doesNotMatch(p.live(),/SOLVED|Player 4/);
  assert.equal((flags(p).match(/bookTag/g)||[]).length,1);
  assert.match(flags(p),/! Both/);
  assert.equal(p.marks.length,0);
});
// The answer is withdrawn everywhere: banner, card flags and overlay badges.
function withdrawn(p,names,why=''){
  assert.match(p.live(),/Conflict<\/b>/,why);
  for(const n of names)assert.ok(p.live().includes(n+' ✓'),why+p.live());
  assert.match(p.live(),/no answer is shown/,why);
  assert.doesNotMatch(p.live(),/SOLVED|Partly solved|pick Player/,why);
  assert.doesNotMatch(flags(p),/Cleared|Missed/,why);
  assert.equal(p.marks.at(-1)?.cards.length??0,0,why);
}
// A board on which Player 3 (and in R1 Player 4) cleared in an earlier run.
async function shown(round){
  const p=panel(),picks=round===1?[2,3]:[2];
  python(p.file,{op:'record',board:{round,line:16.5,cards:cards()},run:{id:'earlier'},picks:picks.map(i=>token(cards()[i])),outcome:'passed'});
  await see(p,cards(),16.5,round);
  assert.match(p.live(),/SOLVED/);
  assert.equal(p.marks.at(-1).cards.length,picks.length);
  return {p,picks,names:picks.map(i=>'Player '+(i+1))};
}
test('SOLVED picks logged as lost become a conflict with no SOLVED or badge',async()=>{
  for(const round of [1,2]){
    const {p,picks,names}=await shown(round);
    await save(p,'liveRecord',{picks,outcome:'lost'});
    withdrawn(p,names,'R'+round);
    for(const n of names)assert.ok(p.live().includes(n+' ✓1 ✗1'),p.live());
    // Read again, then in a new run of the same board.
    await see(p,cards(),16.5,round);
    withdrawn(p,names,'R'+round+' again');
    p.book.sightLive([],null,0);p.book.interrupted();
    await see(p,cards(),16.5,round);
    withdrawn(p,names,'R'+round+' next run');
    // That run marks the same players as cleared. The loss still stands.
    await save(p,'liveRecord',{picks,cleared:picks,outcome:'passed'});
    withdrawn(p,names,'R'+round+' cleared later');
    for(const n of names)assert.ok(p.live().includes(n+' ✓2 ✗1'),p.live());
  }
});
test('a loss withdraws SOLVED even if the board was read again behind the sheet',async()=>{
  const flicker=cards().map((c,i)=>i===5?{...c,ppg:null}:c);
  for(const round of [1,2])for(const [why,between] of [
    ['a PPG flickered',async p=>{await see(p,flicker,16.5,round);await see(p,cards(),16.5,round);}],
    ['the board came back in a new run',async p=>{p.book.sightLive([],null,0);p.book.interrupted();await see(p,cards(),16.5,round);}]]){
    const {p,picks,names}=await shown(round);
    const sheet=p.el('liveRecord').onclick;
    await between(p);
    assert.match(p.live(),/SOLVED/);
    p.el('liveRecord').onclick=sheet;
    await save(p,'liveRecord',{picks,outcome:'lost'});
    withdrawn(p,names,'R'+round+' '+why);
  }
  // Recorded from the review while the same board is also live.
  const {p,picks,names}=await shown(1);
  p.book.sightBoard(cards(),16.5,1,[],true);await pump(p);
  await save(p,'boardRecord',{picks,outcome:'lost'});
  withdrawn(p,names,'review');
  assert.equal(p.el('boardBook').hidden,true); // no review is open in the panel
  // And from an open Stop & review, which keeps its own banner.
  const q=await connected(),list=cards(),board=()=>q.el('boardBook').innerHTML;
  for(let i=0;i<10;i+=2)scroll(q,list.slice(i,i+2),i,{top:i===0});
  await pump(q);
  q.el('reviewLive').onclick();q.window.overlayEnded();await pump(q);
  assert.equal(q.el('boardBook').hidden,false);
  assert.match(board(),/SOLVED/);
  await save(q,'boardRecord',{picks:[2,3],outcome:'lost'});
  assert.equal(q.el('boardBook').hidden,false);
  assert.match(board(),/Conflict<\/b> · Player 3 ✓1 ✗1 · Player 4 ✓1 ✗1/);
  assert.doesNotMatch(board(),/SOLVED|pick Player/);
});
test('a reply from before the loss cannot bring SOLVED back',async()=>{
  const p=await solved();
  p.book.sightLive(cards(),16.5,1,[],true);
  const first=p.messages.find(m=>m.action==='ladder'),old=python(p.file,first.value);
  p.messages.length=0;
  await save(p,'liveRecord',{picks:[2,3],outcome:'lost'});
  p.window.ladderReply(first.token,old);await pump(p);
  withdrawn(p,['Player 3','Player 4']);
});
test('saving a logged loss again keeps its marks and the conflict',async()=>{
  const p=await solved(),list=cards(),box=i=>p.el('sheet[data-result="'+i+'"]');
  await see(p,list);
  const run=python(p.file,{op:'sight',board:{round:1,line:16.5,cards:list},run:{id:'other'}}).history.find(h=>!['earlier','other'].includes(h.run)).run;
  // Player 4 missed, next to a pick the book knows nothing about.
  python(p.file,{op:'record',board:{round:1,line:16.5,cards:list},run:{id:run},picks:[token(list[3]),token(list[6])],outcome:'lost',
    results:{[token(list[3])]:'missed'},points:{[token(list[3])]:12}});
  await see(p,list.map((c,i)=>i===5?{...c,ppg:null}:c));await see(p,list);
  withdrawn(p,['Player 4']);
  for(let i=0;i<10;i++){box(i).value='';p.el('sheet[data-pick="'+i+'"]').checked=[3,6].includes(i);p.el('sheet[data-points="'+i+'"]').valueAsNumber=NaN;}
  p.el('liveRecord').onclick();
  assert.deepEqual([box(3).value,p.el('sheet[data-points="3"]').value,p.el('bookOutcome').value],['missed',12,'lost']);
  p.el('bookSave').onclick();await pump(p);
  withdrawn(p,['Player 4'],'saved again');
});
test('picks needed default to two in R1 and one after it',async()=>{
  // A misread "Make 1 pick" never lowers R1. 1.14.5: one read beside "Make 2
  // picks" is misread; read alone it is never R1 (see the next check).
  for(const [round,picks,need] of [[1,[],2],[1,[-1],2],[1,[2],2],[1,[1,2],2],[1,[2,-1,1],2],[2,[],1],[8,[-1],1],[2,[1],1],[2,[2],2],[2,[1,2],2]]){
    const p=panel(),list=cards();
    python(p.file,{op:'record',board:{round,line:16.5,cards:list},run:{id:'a'},picks:[],outcome:'unknown',results:{[token(list[2])]:'cleared'}});
    await see(p,list,16.5,round,picks);
    if(need===1)assert.match(p.live(),/SOLVED<\/b> · pick Player 3/);
    else assert.match(p.live(),/Partly solved<\/b> · Player 3 cleared · need 2/);
    assert.equal(p.marks.length,need===1?1:0);
  }
  const p=await solved();
  await see(p,cards(),16.5,1,[]);
  assert.match(p.live(),/SOLVED/);
});
test('a "Make 1 pick" board under Round 1 is never R1 (1.14.5)',async()=>{
  // Dec 20, 1:53 PM: "ROUND 0 CLEARED", then the R2 board as "Round 1 for 1.25x ·
  // Make 1 pick". It is the next round of the open run, not a new game.
  // Both R1 pick cards read WINNER first, as at 1:53 PM (round-label audit A, S2).
  const p=panel(),r1=cards(),r2=cards(50),r3=cards(100);
  await see(p,r1,16.5,1,[2]);
  winner(p,r1,16.5,1,[0,1]);await pump(p);
  results(p);
  for(let i=0;i<3;i++)await see(p,r2,20.5,1,[1]); // every frame of that board
  assert.deepEqual([stats(p).runs,stats(p).rungs],[1,2]);
  const r2Now=python(p.file,{op:'lookup',board:{round:2,line:20.5,cards:r2}});
  assert.equal(r2Now.known,true);
  assert.equal(python(p.file,{op:'lookup',board:{round:1,line:20.5,cards:r2}}).known,false);
  // Reaching it passed R1, and the run goes on to R3.
  assert.deepEqual(r2Now.history.map(h=>h.run),python(p.file,{op:'lookup',board:{round:1,line:16.5,cards:r1}}).history.map(h=>h.run));
  results(p);
  await see(p,r3,18.5,3,[1]);
  assert.deepEqual([stats(p).runs,stats(p).rungs],[1,3]);
  // Through the panel, after R1's picks were logged and its results shown: the
  // frame's round header alone made that run end in 1.14.4.
  const s=panel();
  await ready(s);
  live(s);
  s.window.liveFrame(rows(r1,16.5),1,false,{picks:[2]});await pump(s);
  await save(s,'liveRecord',{picks:[2,3]});
  winner(s,r1,16.5,1,[2,3]);await pump(s);
  results(s);
  for(let i=0;i<2;i++){s.window.liveFrame(rows(r2,20.5),1,false,{picks:[1]});await pump(s);}
  assert.deepEqual([stats(s).runs,stats(s).rungs],[1,2]);
  assert.equal(python(s.file,{op:'lookup',board:{round:1,line:16.5,cards:r1}}).history[0].outcome,'passed');
  // With no run open such a board has no round, so the book leaves it out.
  const q=panel();
  await see(q,r2,20.5,1,[1]);
  assert.deepEqual([stats(q).runs,stats(q).rungs],[0,0]);
  assert.doesNotMatch(q.live(),/Board saved/);
  // After a loss it starts nothing either.
  const lost=panel();
  await see(lost,r1,16.5,1,[2]);
  await save(lost,'liveRecord',{picks:[0,1],outcome:'lost'});
  results(lost);
  await see(lost,r2,20.5,1,[1]);
  assert.deepEqual([stats(lost).runs,stats(lost).rungs],[1,1]);
  // Round-label audit A, S2: the game's ending was never read, so the run is
  // still open at R2, never decided on screen. The next game's R1 read as
  // "1 pick" is not R3 of that run, and R2 is not marked passed.
  const gap=panel();
  await see(gap,r1,16.5,1,[2]);
  winner(gap,r1,16.5,1,[0,1]);await pump(gap);
  results(gap);
  await see(gap,r2,20.5,2,[1]);
  results(gap);
  for(let i=0;i<3;i++)await see(gap,r3,18.5,1,[1]);
  assert.deepEqual([stats(gap).runs,stats(gap).rungs],[1,2]);
  assert.equal(python(gap.file,{op:'lookup',board:{round:2,line:20.5,cards:r2}}).history[0].outcome,'unknown');
  // ROUND N CLEARED is proof too.
  const shown=panel();
  await see(shown,r1,16.5,1,[2]);
  await see(shown,r2,20.5,2,[1]);
  shown.book.cleared({round:2,ladder:[]});
  for(let i=0;i<2;i++)await see(shown,r3,18.5,1,[1]);
  assert.deepEqual([stats(shown).runs,stats(shown).rungs],[1,3]);
  assert.equal(python(shown.file,{op:'lookup',board:{round:3,line:18.5,cards:r3}}).known,true);
  // N1: one R1 WINNER card read, then the game's own ROUND 0 CLEARED: proof too.
  const zero=panel();
  await see(zero,r1,16.5,1,[2]);
  winner(zero,r1,16.5,1,[0]);await pump(zero);
  zero.book.cleared({round:0,ladder:[]});
  for(let i=0;i<2;i++)await see(zero,r2,20.5,1,[1]);
  assert.deepEqual([stats(zero).runs,stats(zero).rungs],[1,2]);
  // N2: one WINNER card read under two spellings is one card, not proof.
  for(const names of [['Player 3','Player 3...'],['Kobe Bry...','Kobe Bry....']]){
    const one=panel();
    await see(one,r1,16.5,1,[2]);
    for(const name of names)one.book.screen({kind:'pick',name,points:20,verdict:'cleared',round:1,line:16.5});
    await pump(one);
    for(let i=0;i<2;i++)await see(one,r2,20.5,1,[1]);
    assert.deepEqual([stats(one).runs,stats(one).rungs],[1,1],names.join(' / '));
  }
  // S1: the R1 board itself, its count unread before, read again under "Make 1
  // pick": the same ten players are that board, R1, not R2 of a new run.
  const same=panel();
  await see(same,r1,16.5,1,[]);
  for(let i=0;i<3;i++)await see(same,r1,16.5,1,[1]);
  assert.deepEqual([stats(same).runs,stats(same).rungs],[1,1]);
  assert.equal(python(same.file,{op:'lookup',board:{round:2,line:16.5,cards:r1}}).known,false);
  // Round-label audit B, S1: one WINNER card read, so no proof R1 was passed.
  // Through the panel, that board has no round and is left out, but the run
  // stays open, so the game's GAME OVER still settles it.
  const open=panel();
  await ready(open);
  live(open);
  for(let i=0;i<3;i++){open.window.liveFrame(rows(r1,16.5),1,false,{picks:[2]});await pump(open);}
  open.book.screen({kind:'pick',name:r1[2].name,points:20,verdict:'cleared',line:16.5});await pump(open);
  results(open);
  for(let i=0;i<3;i++){open.window.liveFrame(rows(r2,20.5),1,false,{picks:[1]});await pump(open);}
  assert.deepEqual([stats(open).runs,stats(open).rungs],[1,1]);
  open.book.screen({kind:'pick',name:r2[4].name,points:12,verdict:'missed',line:20.5,round:2,winners:3});await pump(open);
  open.book.gameOver();
  open.book.ladder([{round:1,names:[r1[2].name,r1[3].name]}]);await pump(open);
  open.book.ended({screen:1,won:1,cashed:false,payout:0,free:true});await pump(open);
  assert.deepEqual(sql(open,'SELECT round,outcome FROM run_rungs').map(r=>[r.round,r.outcome]),[[1,'passed']]);
  assert.equal(sql(open,'SELECT outcome FROM runs')[0].outcome,'lost');
  // Round-label recheck N3: ROUND 0 CLEARED with no open run (before any board,
  // or after a loss) is left alone.
  const none=panel();
  none.book.cleared({round:0,ladder:[]});
  await see(none,r1,16.5,1,[2]);
  await save(none,'liveRecord',{picks:[0,1],outcome:'lost'});
  results(none);
  none.book.cleared({round:0,ladder:[]});
  await see(none,r2,20.5,1,[1]);
  assert.deepEqual([stats(none).runs,stats(none).rungs],[1,1]);
});
test('a board shown one round low after the banner fell behind is the next round (round-label audit B, S2)',async()=>{
  // Dec 19, 6:25 PM: "Round 6 · ROUND 5 CLEARED · Current payout 10X", then the R7
  // board as "Round 6 for 20x · Make 1 pick", then "Round 8 for 100x". Here at R2.
  const r1=cards(),r2=cards(50),r3=cards(100),r4=cards(150);
  const frame=async(p,list,line,round,picks=[1])=>{p.window.liveFrame(rows(list,line),round,false,{picks});await pump(p);};
  const start=async()=>{
    const p=panel();await ready(p);live(p);
    for(let i=0;i<2;i++)await frame(p,r1,16.5,1,[2]);
    winner(p,r1,16.5,1,[0,1]);p.book.cleared({round:1,ladder:[]});await pump(p);results(p);
    for(let i=0;i<2;i++)await frame(p,r2,20.5,2);
    winner(p,r2,20.5,2,[3]);await pump(p);
    return p;
  };
  const p=await start();
  p.book.cleared({round:2,behind:true,ladder:[]});await pump(p);results(p);
  for(let i=0;i<3;i++)await frame(p,r3,22.5,2); // the R3 board, shown as Round 2
  assert.deepEqual([stats(p).runs,stats(p).rungs],[1,3]);
  assert.equal(python(p.file,{op:'lookup',board:{round:3,line:22.5,cards:r3}}).known,true);
  assert.equal(python(p.file,{op:'lookup',board:{round:2,line:22.5,cards:r3}}).known,false);
  for(let i=0;i<2;i++)await frame(p,r3,22.5,2); // read again: still R3, still one run
  winner(p,r3,22.5,2,[5]);p.book.cleared({round:3,ladder:[]});await pump(p);results(p);
  for(let i=0;i<2;i++)await frame(p,r4,18.5,4); // the game is right again
  assert.deepEqual([stats(p).runs,stats(p).rungs],[1,4]);
  assert.deepEqual(sql(p,'SELECT round,outcome FROM run_rungs ORDER BY round').map(r=>r.outcome),['passed','passed','passed','unknown']);
  // A normal ROUND 2 CLEARED proves nothing about another board under Round 2.
  const q=await start();
  q.book.cleared({round:2,ladder:[]});await pump(q);results(q);
  for(let i=0;i<3;i++)await frame(q,r3,22.5,2);
  assert.equal(python(q.file,{op:'lookup',board:{round:3,line:22.5,cards:r3}}).known,false);
  // A board that shares a player with the round's board is not the next one.
  const one=await start();
  one.book.cleared({round:2,behind:true,ladder:[]});await pump(one);results(one);
  for(let i=0;i<3;i++)await frame(one,[r2[0],...r3.slice(1)],22.5,2);
  assert.equal(python(one.file,{op:'lookup',board:{round:3,line:22.5,cards:[r2[0],...r3.slice(1)]}}).known,false);
});
test('the same R1 again is a new run, reviewing it is not',async()=>{
  const p=panel();
  await see(p,cards());
  // Stop & review opens the same board from the snapshot.
  p.book.sightLive([],null,0);p.book.interrupted();
  p.book.sightBoard(cards(),16.5,1,[]);await pump(p);
  assert.equal(stats(p).runs,1);
  // Lost, then the same seed comes back after the results screen.
  await see(p,cards());
  assert.equal(stats(p).runs,2);
  await save(p,'liveRecord',{picks:[0,1],outcome:'lost'});
  results(p);
  await see(p,cards());
  const after=stats(p);
  assert.deepEqual([after.runs,after.rungs,after.repeated_seeds],[3,1,1]);
  // Repeated frames of one board do not add runs.
  for(let i=0;i<3;i++)await see(p,cards());
  assert.equal(stats(p).runs,3);
});
test('R1 after results or a gap is a new run even when nothing was recorded',async()=>{
  for(const [gap,runs] of [[[results],2],[[blank,blank],2],[[blank],1],[[],1]]){
    const p=panel();
    await see(p,cards());
    for(const f of gap)f(p);
    await see(p,cards());
    assert.equal(stats(p).runs,runs,gap.length+' frames');
    // Beyond R1 the same board after results is still the same run.
    results(p);
    await see(p,cards(50),20.5,2);
    results(p);
    await see(p,cards(50),20.5,2);
    assert.equal(stats(p).runs,runs);
  }
});
test('a repeated R1 after a loss is the second run',async()=>{
  const p=panel();
  await see(p,cards());
  await save(p,'liveRecord',{picks:[0,1],outcome:'lost'});
  p.book.sightLive([],null,0);
  await see(p,cards());
  assert.equal(stats(p).runs,2);
});
test('picks can be logged after the round advanced, on their own board',async()=>{
  const p=panel();
  await see(p,cards());
  p.book.sightLive([],null,0);
  await see(p,cards(50),20.5,2);
  assert.equal(stats(p).runs,1);
  assert.match(p.live(),/New board/);
  assert.match(p.live(),/Log R1 picks/);
  await save(p,'liveLog1',{picks:[2,3]});
  assert.equal(p.el('bookOutcome').value,'passed');
  assert.doesNotMatch(p.live(),/Log R1 picks/);
  const r1=python(p.file,{op:'lookup',board:{round:1,line:16.5,cards:cards()}});
  assert.deepEqual(r1.answer,['Player 3','Player 4']);
  assert.deepEqual(python(p.file,{op:'lookup',board:{round:2,line:20.5,cards:cards(50)}}).answer,[]);
  // R3 asks only for the round still missing.
  p.book.sightLive([],null,0);
  await see(p,cards(100),18.5,3);
  assert.match(p.live(),/Log R2 picks/);
  assert.doesNotMatch(p.live(),/Log R1 picks/);
});
// Through the real liveFrame handler, so the panel hooks are covered too.
// Two cards per row. first: the screen position of the first card in list.
const rows=(list,line,first=0)=>list.map((card,i)=>({card,line,n:0,over:0,rate:null,reason:'0 matches',
  left:(first+i)%2?.75:.27,y:.6+.3*(Math.floor((first+i)/2)-Math.floor(first/2)),height:.02}));
test('one bad frame after Record keeps the run, so the picks are marked cleared',async()=>{
  const one=rows(cards(100).slice(0,1),16.5),hint=cards().map((c,i)=>i?c:{...c,pace:'Fast'});
  const bad={
    'another round number'(p){p.window.liveFrame(rows(cards(),16.5),7,false);},
    'the next round number'(p){p.window.liveFrame(rows(cards(),16.5),2,false);},
    'another line'(p){p.window.liveFrame(rows(cards(),18.5),1,false);},
    'a wrong hint'(p){p.el('clearLive').onclick();p.window.liveFrame(rows(hint,16.5),1,false);},
    'one wrong name'(p){p.window.liveFrame([...rows(cards().slice(0,3),16.5),...one],1,false);},
    'only a wrong name'(p){p.window.liveFrame(one,1,false);},
  };
  for(const [name,frame] of Object.entries(bad)){
    const p=panel(),board=()=>python(p.file,{op:'lookup',board:{round:1,line:16.5,cards:cards()}});
    live(p);p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
    await save(p,'liveRecord',{picks:[2,3]});
    frame(p);await pump(p);
    assert.equal(board().history[0].picks.length,2,name);
    assert.equal(stats(p).rungs,1,name); // the misread board is not stored
    // The right reading again, then the next round.
    p.el('clearLive').onclick();
    p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
    p.window.liveFrame(rows(cards(50),20.5),2,false);await pump(p);
    assert.deepEqual([stats(p).runs,board().answer,board().history[0].outcome],[1,['Player 3','Player 4'],'passed'],name);
  }
  // At R3, one frame that reads as R1 is not a new run. Two are.
  for(const [times,runs] of [[1,1],[2,2]]){
    const p=panel();live(p);
    for(const [i,shift] of [0,50,100].entries()){p.window.liveFrame(rows(cards(shift),16.5),i+1,false);await pump(p);}
    for(let i=0;i<times;i++)p.window.liveFrame(rows(cards(100).slice(0,2),16.5),1,false);
    p.window.liveFrame(rows(cards(100),16.5),3,false);await pump(p);
    assert.equal(stats(p).runs,runs);
  }
  // The round was misread the first time: the same board under another round,
  // twice in a row, is believed and starts a new run.
  const p=panel();live(p);
  p.window.liveFrame(rows(cards(),16.5),5,false);await pump(p);
  for(const runs of [1,2,2]){p.window.liveFrame(rows(cards(),16.5),3,false);await pump(p);assert.equal(stats(p).runs,runs);}
  assert.match(p.live(),/New board · Board saved · picks not logged/);
});
test('picks are only inferred as cleared on one unbroken ladder',async()=>{
  const gaps={
    none(){},
    'a new R1 was seen but never complete'(p){p.window.liveFrame([],0,true);p.window.liveFrame(rows(cards(100).slice(0,4),18.5),1,false);},
    'the overlay was reconnected'(p){p.window.overlayStatus('Waiting for a visible Chalkboard window.');p.window.overlayStatus('Connected · Waiting for cards');},
    'another R1 replaced it without a cleared frame'(p){p.window.liveFrame(rows(cards(100).slice(0,4),18.5),1,false);},
  };
  for(const [name,gap] of Object.entries(gaps)){
    const p=panel();
    p.window.overlayStatus('Connected · Waiting for cards');
    p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
    assert.match(p.live(),/New board/,name);
    await save(p,'liveRecord',{picks:[2,3]});
    gap(p);
    p.window.liveFrame(rows(cards(50),20.5),2,false);await pump(p);
    const answer=python(p.file,{op:'lookup',board:{round:1,line:16.5,cards:cards()}}).answer;
    assert.deepEqual(answer,name==='none'?['Player 3','Player 4']:[],name);
    assert.equal(stats(p).runs,name==='none'?1:2,name);
  }
});
test('a changed frame takes SOLVED down until the board is read again',async()=>{
  const p=await solved(),w=p.window;
  w.overlayStatus('Connected · Waiting for cards');
  w.liveFrame(rows(cards(),16.5),1,false,{},0,true);await pump(p);
  assert.equal(p.el('liveBook').hidden,false);
  assert.match(p.live(),/SOLVED/);
  assert.match(p.el('liveRows').innerHTML,/✓ Cleared/);
  assert.equal(p.marks.at(-1).generation,0);
  w.invalidateLive(1);
  assert.equal(p.el('liveBook').hidden,true);
  assert.equal(flags(p),'');
  const sent=p.marks.length;
  // Part of the same board, scrolled: confirmed and marked for this frame.
  w.liveFrame(rows(cards().slice(1,4),16.5,1),1,false,{},1);await pump(p);
  assert.equal(p.el('liveBook').hidden,false);
  assert.equal(p.marks.length,sent+1);
  assert.equal(p.marks.at(-1).generation,1);
  // Another line, an unknown card or an empty frame never brings it back.
  for(const frame of [rows(cards().slice(1,4),17.5,1),rows(cards(50).slice(0,2),16.5),[]]){
    w.liveFrame(frame,1,false,{},1);await pump(p);
    assert.equal(p.el('liveBook').hidden,true);
    assert.equal(flags(p),'');
    assert.deepEqual([p.marks.length,p.marks.at(-1).cards.length],[sent+2,0]); // withdrawn once
  }
});
// One frame: the cards on screen, how many times, and whether the top shows.
const scroll=(p,list,first,{top=false,line=16.5,round=1,extra=[]}={})=>
  p.window.liveFrame([...rows(list,line,first),...extra],round,false,{},undefined,top);
async function connected(book=solved){const p=await book();p.window.overlayStatus('Connected · Waiting for cards');return p;}
const title=p=>p.el('liveTitle').textContent;
test('the list asks for a scroll until all ten cards are read, then says saved',async()=>{
  const p=await connected(panel),list=cards();
  for(let i=0;i<8;i+=2){
    scroll(p,list.slice(i,i+2),i,{top:i===0});await pump(p);
    assert.equal(p.el('liveBook').hidden,false);
    assert.ok(p.live().includes((i+2)+' of 10 cards read · scroll down to save this board'),p.live());
    assert.match(title(p),new RegExp('^'+(i+2)+' / 10.* · scroll down to save this board'));
    assert.equal(p.el('liveMove').textContent,'R1'); // the round has its own pill (1.14.3)
  }
  assert.equal(stats(p).rungs,0);
  scroll(p,list.slice(8),8);
  // 1.14.3: saving is quiet. The title says only what needs the player.
  assert.match(title(p),/^10 \/ 10/);assert.doesNotMatch(title(p),/sav/);
  await pump(p);
  assert.match(p.live(),/New board · Board saved · picks not logged<\/small>/);
  assert.equal(p.el('liveBook').classList.contains('quiet'),true);
  assert.doesNotMatch(title(p),/saved|logged/);
  assert.equal(stats(p).rungs,1);
  // No prompt without a round, and none over a paused or blocked list.
  const q=await connected(panel);
  scroll(q,list.slice(0,2),0,{round:0});
  assert.equal(q.el('liveBook').hidden,true);
  assert.doesNotMatch(title(q),/record/);
  scroll(q,list.slice(0,2),0,{top:true});q.window.invalidateLive(1);
  assert.equal(q.el('liveBook').hidden,true);
  // Started below the top: say how to fix it.
  const r=await connected(panel);
  scroll(r,list.slice(2,4),2);
  assert.match(r.live(),/2 of 10 cards read · scroll to the top, then down, to save/);
});
// Player 10 with a name that matches nobody, in its place on the board.
const nameless=()=>rows([{...cards()[9],name:'Mo Willliams',pid:null}],16.5,9);
const solvedNow=p=>[p.el('liveBook').hidden===false&&/SOLVED/.test(p.live()),(flags(p).match(/Cleared/g)||[]).length,p.marks.at(-1)?.cards.length||0];
const up=[true,2,2],down=[false,0,0];
test('a misread board that was recorded can be replaced, with its picks',async()=>{
  const misread=cards().map((c,i)=>i===3?{...c,pace:'Slow'}:c); // Player 4 is Fast
  const right={round:1,line:16.5,cards:cards()},wrong={...right,cards:misread};
  const start=async()=>{
    const p=await connected(panel);
    scroll(p,misread,0,{top:true});await pump(p);
    await save(p,'liveRecord',{picks:[2,3],cleared:[7]});
    p.el('clearLive').onclick();
    scroll(p,cards(),0,{top:true});await pump(p);
    return p;
  };
  const p=await start();
  assert.equal(p.el('liveBook').hidden,false);
  assert.match(p.live(),/Differs from the board you recorded.*Re-record this board/);
  assert.match(title(p),/differs from the recorded board$/);
  assert.equal(python(p.file,{op:'lookup',board:right}).known,false); // not before the button
  p.el('liveRerecord').onclick();await pump(p);
  assert.match(p.live(),/New board · picks logged/);
  assert.doesNotMatch(title(p),/differs|logged/);
  const now=()=>python(p.file,{op:'lookup',board:right}).history;
  assert.deepEqual(now().map(h=>[h.picks,h.outcome]),[[[token(cards()[2]),token(cards()[3])],'unknown']]);
  assert.deepEqual([stats(p).runs,stats(p).rungs,python(p.file,{op:'lookup',board:wrong}).known],[1,1,false]);
  // The same board on later frames keeps the picks, and R2 marks them cleared.
  scroll(p,cards(),0,{top:true});await pump(p);
  p.window.liveFrame(rows(cards(50),20.5),2,false);await pump(p);
  assert.deepEqual(now().map(h=>h.outcome),['passed']);
  assert.deepEqual(python(p.file,{op:'lookup',board:right}).answer,['Player 3','Player 4','Player 8']);
  assert.equal(stats(p).runs,1);

  // Without the button the misread board is never marked passed, at any round.
  const q=await start();
  for(const [shift,round] of [[50,2],[100,3]]){q.window.liveFrame(rows(cards(shift),20.5),round,false);await pump(q);}
  const kept=python(q.file,{op:'lookup',board:wrong});
  assert.deepEqual([kept.history.map(h=>h.outcome),kept.answer],[['unknown'],['Player 8']]); // the typed mark only
  assert.doesNotMatch(q.live(),/Log R1 picks/);
  // The recorded reading seen again settles it: this one was the misread frame.
  const r=await start();
  r.el('clearLive').onclick();scroll(r,misread,0,{top:true});await pump(r);
  assert.doesNotMatch(r.live(),/Differs/);
  r.window.liveFrame(rows(cards(50),20.5),2,false);await pump(r);
  assert.deepEqual(python(r.file,{op:'lookup',board:wrong}).history.map(h=>h.outcome),['passed']);
  // The note leaves with the frame that showed it.
  const s=await start();
  s.window.invalidateLive(1);
  assert.equal(s.el('liveBook').hidden,true);
});
test('the same R1 board after a frame without it is a new run once recorded',async()=>{
  const look=p=>python(p.file,{op:'lookup',board:{round:1,line:16.5,cards:cards()}});
  const again={
    'the whole board'(p){p.window.liveFrame(rows(cards(),16.5),1,false);},
    'only part of it'(p){p.window.liveFrame(rows(cards().slice(0,4),16.5),1,false);},
  };
  for(const [name,frame] of Object.entries(again))for(const gap of [p=>p.window.liveFrame([],0,false),p=>p.window.liveFrame(rows(cards().slice(0,2),16.5),0,false)]){
    const p=await connected(panel);
    p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
    await save(p,'liveRecord',{picks:[2,3]}); // game 1: lost, but neither logged nor seen
    gap(p);frame(p);await pump(p);
    p.window.liveFrame(rows(cards(50),20.5),2,false);await pump(p);
    const first=look(p).history.find(h=>h.picks.length);
    assert.deepEqual([look(p).answer,first.outcome,stats(p).runs],[[],'unknown',2],name);
    assert.equal(/Log R1 picks/.test(p.live()),name==='the whole board',name);
  }
  // Without a Record there is nothing to misplace, and from R2 on the board
  // after a gap is the same rung.
  const p=await connected(panel);
  p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
  blank(p);p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
  p.window.liveFrame(rows(cards(50),20.5),2,false);await pump(p);
  await save(p,'liveRecord',{picks:[4]});
  blank(p);p.window.liveFrame(rows(cards(50),20.5),2,false);await pump(p);
  p.window.liveFrame(rows(cards(100),18.5),3,false);await pump(p);
  assert.deepEqual([stats(p).runs,python(p.file,{op:'lookup',board:{round:2,line:20.5,cards:cards(50)}}).answer],[1,['Player 55']]);
});
test('SOLVED stays through a short bad read of one card and no longer',async()=>{
  const list=cards(),nine=list.slice(0,9);
  const start=async()=>{const p=await connected();scroll(p,list,0,{top:true});await pump(p);assert.deepEqual(solvedNow(p),up);return p;};
  const bad=async(p,extra=nameless())=>{scroll(p,nine,0,{extra:extra.map(r=>({...r,y:1.8}))});await pump(p);};
  const clean=async p=>{scroll(p,list,0);await pump(p);};
  const p=await start(),titles=new Set(),banners=new Set();
  let empty=0;
  for(let i=0;i<20;i++){
    await (i%2?clean:bad)(p);
    assert.deepEqual(solvedNow(p),up,'frame '+i);
    titles.add(title(p));banners.add(p.live());
  }
  empty=p.marks.filter(m=>!m.cards.length).length;
  assert.deepEqual([titles.size,banners.size,empty],[1,1,0]);
  // Three in a row, then it goes, and only a clean read brings it back.
  for(const want of [up,up,up,down,down]){await bad(p);assert.deepEqual(solvedNow(p),want);}
  await clean(p);assert.deepEqual(solvedNow(p),up);
  // On a still screen no further frame arrives.
  await bad(p);p.tick(900);await pump(p);assert.deepEqual(solvedNow(p),up);
  p.tick(200);await pump(p);assert.deepEqual(solvedNow(p),down);
  assert.doesNotMatch(p.el('liveRows').innerHTML,/Cleared/);
  await bad(p);assert.deepEqual(solvedNow(p),down);
  await clean(p);p.tick(5000);await pump(p);assert.deepEqual(solvedNow(p),up);
  // Anything else that differs withdraws it on the same frame.
  const change=(i,fields)=>list.map((c,k)=>k===i?{...c,...fields}:c);
  const other={...cards(50)[9]};
  const frames={
    'a different tenth card':q=>scroll(q,[...nine,other],0),
    'a different tenth card alone':q=>scroll(q,[other],9),
    'a hint':q=>scroll(q,change(5,{pace:'Slow'}).slice(0,9),0,{extra:nameless()}),
    'a PPG':q=>scroll(q,change(5,{ppg:20.1}).slice(0,9),0,{extra:nameless()}),
    'the line':q=>scroll(q,nine,0,{line:17.5}),
    'the round':q=>scroll(q,nine,0,{round:2,extra:nameless()}),
    'no round':q=>scroll(q,nine,0,{round:0,extra:nameless()}),
    'the card order':q=>scroll(q,[list[1],list[0],...list.slice(2,9)],0,{extra:nameless()}),
    'two unreadable cards':q=>scroll(q,list.slice(0,8),0,{extra:[...nameless(),...nameless()]}),
    'an eleventh card':q=>scroll(q,list,0,{extra:nameless()}),
    'an unreadable card with another line':q=>scroll(q,nine,0,{extra:nameless().map(r=>({...r,line:17.5}))}),
    'a blank frame':q=>q.window.liveFrame([],0,false),
    'results':q=>q.window.liveFrame([],0,true),
    'a new picture':q=>q.window.invalidateLive(1),
  };
  await Promise.all(Object.entries(frames).map(async([name,frame])=>{
    const q=await start();
    await bad(q);assert.deepEqual(solvedNow(q),up,name);
    frame(q);await pump(q);
    assert.deepEqual(solvedNow(q).slice(0,2),down.slice(0,2),name);
    if(name!=='a new picture')assert.equal(q.marks.at(-1).cards.length,0,name); // Lens hides the badges itself
  }));
});
test('the banner says saved until Record is used, then picks logged',async()=>{
  const p=await connected(panel);
  scroll(p,cards(),0,{top:true});await pump(p);
  assert.match(p.live(),/Board saved · picks not logged/);
  assert.doesNotMatch(title(p),/saved|logged/);
  assert.doesNotMatch(p.live()+title(p),/recorded/);
  p.run('menuState()');assert.equal(p.el('liveRecordMenu').textContent,'Record picks…');
  await save(p,'liveRecord',{picks:[2,3]});
  scroll(p,cards(),0);await pump(p);
  assert.match(p.live(),/New board · picks logged/);
  assert.doesNotMatch(title(p),/logged/);
  assert.doesNotMatch(p.live(),/not logged/);
  // The ⋯ menu says the picks are in, so a quiet footer still answers "did it log?"
  p.run('menuState()');assert.equal(p.el('liveRecordMenu').textContent,'Picks logged · edit…');
});
const r1={round:1,line:16.5,cards:cards()},r1Now=p=>python(p.file,{op:'lookup',board:r1});
const picked=(p)=>cards().map((c,i)=>p.el('sheet[data-pick="'+i+'"]').checked?i:-1).filter(i=>i>=0);
const openSheet=(p,button)=>{for(let i=0;i<10;i++)p.el('sheet[data-pick="'+i+'"]').checked=false;p.el(button).onclick();};
test('picks from before a gap are offered for the same R1, never filled in by themselves',async()=>{
  const start=async gap=>{
    const p=await connected(panel);
    p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
    await save(p,'liveRecord',{picks:[2,3]});
    gap(p);p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
    return p;
  };
  const prompt=p=>/Same game\? You already picked Player 3 \+ Player 4 on this board/.test(p.el('sheet').innerHTML);
  const p=await start(blank);
  assert.match(p.live(),/picks not logged/);
  assert.doesNotMatch(p.live(),/Continue previous run/);
  p.window.liveFrame(rows(cards(50),20.5),2,false);await pump(p);
  assert.deepEqual([stats(p).runs,r1Now(p).answer],[2,[]]);
  openSheet(p,'liveLog1');
  assert.deepEqual([prompt(p),picked(p)],[true,[]]);
  p.el('bookUsePicks').onclick();
  assert.deepEqual([picked(p),r1Now(p).answer],[[2,3],[]]); // only Save writes them
  p.el('bookSave').onclick();await pump(p);
  assert.deepEqual(r1Now(p).answer,['Player 3','Player 4']);
  assert.doesNotMatch(p.live(),/Log R1 picks/);
  // Two gaps before they are used, and picks of its own.
  const q=await start(blank);
  blank(q);blank(q);q.window.liveFrame(rows(cards(),16.5),1,false);await pump(q);
  assert.equal(stats(q).runs,3);
  openSheet(q,'liveRecord');assert.equal(prompt(q),true);
  await save(q,'liveRecord',{picks:[0,1]});
  openSheet(q,'liveRecord');assert.equal(prompt(q),false);
  // R1 again after results, or after a logged loss, is another game.
  const r=await start(results);
  openSheet(r,'liveRecord');assert.equal(prompt(r),false);
  const s=await connected(panel);
  s.window.liveFrame(rows(cards(),16.5),1,false);await pump(s);
  await save(s,'liveRecord',{picks:[2,3],outcome:'lost'});
  blank(s);s.window.liveFrame(rows(cards(),16.5),1,false);await pump(s);
  openSheet(s,'liveRecord');assert.equal(prompt(s),false);
});
const reconnect=p=>{p.window.overlayStatus('Waiting for a visible Chalkboard window.');p.window.overlayStatus('Connected · Waiting for cards');};
test('after a reconnect the player decides whether the run goes on',async()=>{
  const start=async(gap=reconnect,next=[cards(50),20.5,2])=>{
    const p=await connected(panel);
    p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
    await save(p,'liveRecord',{picks:[2,3]});
    gap(p);
    if(next){p.window.liveFrame(rows(next[0],next[1]),next[2],false);await pump(p);}
    return p;
  };
  const asks=p=>/Continue previous run\?<\/b> · R1 · Line 16\.5 · you picked Player 3 \+ Player 4/.test(p.live());
  // The next round: nothing is marked until the player says yes.
  const p=await start();
  assert.deepEqual([asks(p),stats(p).runs,r1Now(p).answer],[true,2,[]]);
  p.el('liveJoin').onclick();await pump(p);
  assert.deepEqual([asks(p),stats(p).runs,r1Now(p).answer,r1Now(p).history.map(h=>h.outcome)],[false,1,['Player 3','Player 4'],['passed']]);
  assert.match(p.live(),/New board · Board saved · picks not logged/);
  // It is one run from here on: the same board again, then R3 passes R2.
  p.window.liveFrame(rows(cards(50),20.5),2,false);await pump(p);
  await save(p,'liveRecord',{picks:[4]});
  p.window.liveFrame(rows(cards(100),18.5),3,false);await pump(p);
  assert.deepEqual([stats(p).runs,python(p.file,{op:'lookup',board:{round:2,line:20.5,cards:cards(50)}}).answer],[1,['Player 55']]);
  // No keeps them apart, also on later frames.
  const q=await start();
  q.el('liveSplit').onclick();
  for(const f of [[cards(50),20.5,2],[cards(100),18.5,3]]){q.window.liveFrame(rows(f[0],f[1]),f[2],false);await pump(q);}
  assert.deepEqual([asks(q),stats(q).runs,r1Now(q).answer],[false,2,[]]);
  // The question stays open, and can still be answered a round later.
  const late=await start();
  late.window.liveFrame(rows(cards(100),18.5),3,false);await pump(late);
  assert.equal(asks(late),true);
  late.el('liveJoin').onclick();await pump(late);
  assert.deepEqual([stats(late).runs,r1Now(late).answer],[1,['Player 3','Player 4']]);
  assert.match(late.live(),/Log R2 picks/);
  // The same R1: yes keeps its picks, and R2 then passes it.
  const same=await start(reconnect,[cards(),16.5,1]);
  assert.deepEqual([asks(same),stats(same).runs],[true,2]);
  same.el('liveJoin').onclick();await pump(same);
  assert.match(same.live(),/picks logged/);
  assert.deepEqual([stats(same).runs,r1Now(same).seen,r1Now(same).history.map(h=>h.picks.length)],[1,1,[2]]);
  same.window.liveFrame(rows(cards(50),20.5),2,false);await pump(same);
  assert.deepEqual([stats(same).runs,r1Now(same).answer],[1,['Player 3','Player 4']]);
  // Only part of the same R1 came back after a bad frame, then R2.
  const part=await start(x=>{blank(x);x.window.liveFrame(rows(cards().slice(0,4),16.5),1,false);});
  assert.deepEqual([asks(part),r1Now(part).answer],[true,[]]);
  // No question: a skipped round, a new game after results, a reconnection
  // after a logged loss, another R1, or an unbroken run.
  for(const [name,gap,next] of [['a skipped round',reconnect,[cards(50),20.5,3]],['another R1',reconnect,[cards(50),20.5,1]],
    ['results, then R1 again',x=>{results(x);x.window.liveFrame(rows(cards(100).slice(0,4),18.5),1,false);},[cards(50),20.5,2]],
    ['the same R1 after results',x=>{results(x);reconnect(x);},[cards(),16.5,1]],
    ['another board seen between',x=>{x.window.liveFrame(rows(cards(100).slice(0,4),18.5),1,false);},[cards(50),20.5,2]],
    ['no gap',()=>{},[cards(50),20.5,2]]]){
    const x=await start(gap,next);
    assert.doesNotMatch(x.live(),/Continue previous run/,name);
  }
  const lost=await connected(panel);
  lost.window.liveFrame(rows(cards(),16.5),1,false);await pump(lost);
  await save(lost,'liveRecord',{picks:[2,3],outcome:'lost'});
  reconnect(lost);lost.window.liveFrame(rows(cards(50),20.5),2,false);await pump(lost);
  assert.doesNotMatch(lost.live(),/Continue previous run/);
  // The helper refuses: the boards stay a run of their own.
  const bad=await start();
  python(bad.file,{op:'record',board:r1,run:{id:r1Now(bad).history[0].run},picks:[token(cards()[2]),token(cards()[3])],outcome:'lost'});
  bad.el('liveJoin').onclick();await pump(bad);
  assert.match(bad.live(),/previous run was lost/);
  bad.window.liveFrame(rows(cards(50),20.5),2,false);await pump(bad);
  assert.deepEqual([stats(bad).runs,r1Now(bad).answer],[2,[]]);
  assert.match(bad.live(),/New board · Board saved/);
});
// Like pump, but the book's answer to a join is held back until send() is called.
async function pumpHolding(p){
  let held;
  const post=p.window.ladderReply;
  p.window.ladderReply=(id,reply)=>{if(id===held?.id)held.reply=reply;else post(id,reply);};
  const link=p.messages.find(m=>m.action==='ladder'&&m.value.op==='link');
  held=link&&{id:link.token};
  await pump(p);
  return {reply:held?.reply,send:async()=>{p.window.ladderReply=post;post(held.id,held.reply);await pump(p);}};
}
const runs=p=>JSON.parse(execFileSync('python3',['-c','import sqlite3,sys,json;print(json.dumps(sqlite3.connect(sys.argv[1]).execute("SELECT run,round,picks,outcome FROM run_rungs ORDER BY rowid").fetchall()))',p.file],{encoding:'utf8'}));
// R1 with two picks, a gap, then the next board.
async function gapped({picks=[2,3],outcome,next=[cards(),16.5,1]}={}){
  const p=await connected(panel);
  p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
  await save(p,'liveRecord',{picks,outcome});
  reconnect(p);
  p.window.liveFrame(rows(next[0],next[1]),next[2],false);await pump(p);
  return p;
}
test('a round the last run passed is a new game, and a pass is never overwritten',async()=>{
  const p=await gapped({outcome:'passed'});
  assert.doesNotMatch(p.live(),/Continue previous run/);
  openSheet(p,'liveRecord');
  assert.doesNotMatch(p.el('sheet').innerHTML,/Same game/);
  await save(p,'liveRecord',{picks:[0,1],outcome:'lost'});
  assert.deepEqual(runs(p).map(r=>r[3]),['passed','lost']);
  assert.deepEqual(r1Now(p).answer,['Player 3','Player 4']);
  // Unknown, and the next round: both can still be the same game.
  for(const [outcome,next] of [[undefined,undefined],['passed',[cards(50),20.5,2]]])
    assert.match((await gapped({outcome,next})).live(),/Continue previous run/);
  // The helper refuses too: the round was passed, or the picks differ.
  for(const [change,why] of [
    [q=>python(q.file,{op:'record',board:r1,run:{id:runs(q)[0][0]},picks:[2,3].map(i=>token(cards()[i])),outcome:'passed'}),/R1 of the previous run was passed, so this is a new game/],
    [q=>save(q,'liveRecord',{picks:[0,1]}),/previous run has other picks for R1, so this is a new game/]]){
    const q=await gapped();
    await change(q);
    const before=runs(q);
    q.el('liveJoin').onclick();await pump(q);
    assert.match(q.live(),why);
    assert.deepEqual(runs(q),before);
    // The reason stays after the next frame, and the question does not come back.
    q.window.liveFrame(rows(cards(),16.5),1,false);await pump(q);
    assert.match(q.live(),/Kept as a new run/);assert.match(q.live(),why);
    assert.doesNotMatch(q.live(),/liveJoin/);
  }
});
test('boards open in the Board tab follow a joined run',async()=>{
  const p=await gapped({next:[cards(50),20.5,2]}),first=runs(p)[0][0];
  const board=()=>p.el('boardBook').innerHTML;
  p.run('showBoard('+JSON.stringify({cards:cards(50),line:20.5,context:{round:2}})+')');await pump(p);
  openSheet(p,'boardRecord');
  p.el('liveJoin').onclick();await pump(p);
  assert.doesNotMatch(board(),/before|Near match|SOLVED/);
  assert.match(board(),/Seen this run/);
  // Saved from a sheet that was opened before the runs were joined.
  p.el('sheet[data-pick="4"]').checked=true;p.el('bookSave').onclick();await pump(p);
  assert.deepEqual(runs(p).map(r=>[r[0],r[1]]),[[first,1],[first,2]]);
  assert.equal(stats(p).runs,1);
  assert.doesNotMatch(board()+p.live(),/before|Near match|SOLVED/);
  await save(p,'boardRecord',{picks:[5]});
  assert.equal(stats(p).runs,1);
});
test('boards seen while two runs are being joined wait for the answer',async()=>{
  // Joined: R2 goes to the earlier run.
  const p=await gapped(),first=runs(p)[0][0];
  p.el('liveJoin').onclick();
  const held=await pumpHolding(p);
  p.window.liveFrame(rows(cards(50),20.5),2,false);await pump(p);
  assert.deepEqual(runs(p).map(r=>[r[0],r[1]]),[[first,1]]);
  assert.match(p.live(),/checking R2/);
  await held.send();
  assert.deepEqual(runs(p).map(r=>[r[0],r[1],r[3]]),[[first,1,'passed'],[first,2,'unknown']]);
  assert.deepEqual([stats(p).runs,r1Now(p).answer],[1,['Player 3','Player 4']]);
  // Refused: R2, and picks saved meanwhile, stay with the new run.
  const q=await gapped(),[a,b]=runs(q).map(r=>r[0]);
  python(q.file,{op:'record',board:r1,run:{id:a},picks:[2,3].map(i=>token(cards()[i])),outcome:'lost'});
  q.el('liveJoin').onclick();
  const no=await pumpHolding(q);
  assert.match(no.reply.error,/was lost/);
  q.window.liveFrame(rows(cards(50),20.5),2,false);await pump(q);
  await save(q,'liveRecord',{picks:[4]});
  assert.equal(runs(q).length,2);
  await no.send();
  assert.deepEqual(runs(q).map(r=>[r[0],r[1],JSON.parse(r[2]).length,r[3]]),[[a,1,2,'lost'],[b,1,0,'passed'],[b,2,1,'unknown']]);
  assert.match(q.live(),/picks logged/);
  assert.doesNotMatch(q.live(),/SOLVED/);
});
test('Log R1 picks stays until the round has all its picks',async()=>{
  const p=await connected(panel);
  p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
  assert.doesNotMatch(p.live(),/Log R1/);
  await save(p,'liveRecord',{picks:[2]});
  assert.match(p.live(),/1 of 2 picks logged/);
  assert.doesNotMatch(title(p),/logged/);
  assert.equal(p.el('liveBook').classList.contains('quiet'),false); // Log R1 picks still needs the player
  p.run('menuState()');assert.equal(p.el('liveRecordMenu').textContent,'1 of 2 picks logged · edit…');
  assert.match(p.live(),/Log R1 picks/);
  p.window.liveFrame(rows(cards(50),20.5),2,false);await pump(p);
  assert.match(p.live(),/Log R1 picks/);
  await save(p,'liveLog1',{picks:[2,5]});
  assert.doesNotMatch(p.live(),/Log R1 picks/);
  // Taken back again.
  await save(p,'liveRecord',{picks:[1]});
  assert.match(p.live(),/picks logged/);
  // A correction drops a pick on a player who was misread.
  const q=await connected(panel),misread=cards().map((c,i)=>i===3?cards(100)[3]:c);
  scroll(q,misread,0,{top:true});await pump(q);
  await save(q,'liveRecord',{picks:[2,3]});
  q.el('clearLive').onclick();
  scroll(q,cards(),0,{top:true});await pump(q);
  q.el('liveRerecord').onclick();await pump(q);
  assert.match(q.live(),/1 of 2 picks logged/);
  assert.match(q.live(),/Log R1 picks/);
  q.window.liveFrame(rows(cards(50),20.5),2,false);await pump(q);
  assert.match(q.live(),/Log R1 picks/);
  await save(q,'liveLog1',{picks:[2,3]});
  assert.doesNotMatch(q.live(),/Log R1 picks/);
});
test('a round left in doubt keeps its other reading and can be re-recorded later',async()=>{
  const misread=cards().map((c,i)=>i===3?{...c,pace:'Slow'}:c),wrong={round:1,line:16.5,cards:misread};
  const start=async()=>{
    const p=await connected(panel);
    scroll(p,misread,0,{top:true});await pump(p);
    await save(p,'liveRecord',{picks:[2,3]});
    p.el('clearLive').onclick();
    scroll(p,cards(),0,{top:true});await pump(p);
    p.window.liveFrame(rows(cards(50),20.5),2,false,{},undefined,true);await pump(p);
    return p;
  };
  const asks=/R1 differs from what you recorded<\/b> · <button[^>]*>Re-record R1</;
  const p=await start();
  assert.match(p.live(),asks);
  assert.doesNotMatch(p.live(),/Log R1|SOLVED|Re-record this board/);
  // It stays on later frames and rounds until it is answered.
  scroll(p,cards(50),0,{line:20.5,round:2});await pump(p);
  assert.match(p.live(),asks);
  p.window.liveFrame(rows(cards(100),18.5),3,false);await pump(p);
  assert.match(p.live(),asks);
  assert.equal(r1Now(p).known,false);
  p.el('liveRerecord1').onclick();await pump(p);
  assert.doesNotMatch(p.live(),/differs from what you recorded|SOLVED/);
  assert.match(p.live(),/Seen|New board/);
  assert.equal(p.el('liveMove').textContent,'R3'); // the board on screen is still R3 (its pill, 1.14.3)
  assert.deepEqual([stats(p).runs,python(p.file,{op:'lookup',board:wrong}).known],[1,false]);
  // The picks moved, and nothing says that they cleared.
  const entry=()=>r1Now(p).history.filter(h=>h.picks.length).map(h=>[h.picks,h.outcome]);
  const both=[token(cards()[2]),token(cards()[3])];
  assert.deepEqual([entry(),r1Now(p).answer],[[[both,'unknown']],[]]);
  const other=async()=>{const x=panel();x.file=p.file;await see(x,cards());return x.live();};
  assert.doesNotMatch(await other(),/SOLVED/);
  // Only the player can say that the round was passed.
  scroll(p,cards(100),0,{line:18.5,round:3});await pump(p);
  assert.match(p.live(),/Confirm R1 result/);
  openSheet(p,'liveConfirm1');
  assert.match(p.el('sheet').innerHTML,/will not mark this round passed by itself/);
  assert.equal(p.el('bookOutcome').value,'passed');
  await save(p,'liveConfirm1',{picks:[2,3],outcome:'passed'});
  assert.doesNotMatch(p.live(),/Confirm R1/);
  assert.deepEqual([entry(),r1Now(p).answer],[[[both,'passed']],['Player 3','Player 4']]);
  // A book error leaves the question open.
  const q=await start();
  q.el('liveRerecord1').onclick();
  q.window.ladderReply(q.messages.filter(m=>m.action==='ladder').at(-1).token,{error:'busy'});
  await pump(q);
  assert.match(q.live(),asks);
  // Stop & review asks the same question.
  const s=await start();
  s.el('reviewLive').onclick();s.window.overlayEnded();await pump(s);
  assert.match(s.el('boardBook').innerHTML,asks);
  s.el('boardRerecord1').onclick();await pump(s);
  assert.doesNotMatch(s.el('boardBook').innerHTML,/differs from what/);
  assert.deepEqual(r1Now(s).history.map(h=>h.outcome),['unknown']);
});
test('a board this run has already shown is not called new, and a lost round is not its best',async()=>{
  const p=await connected(panel);
  p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
  assert.match(p.live(),/New board · Board saved/);
  blank(p);p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
  assert.match(p.live(),/Seen this run · Board saved/);
  p.window.liveFrame(rows(cards(),16.5),1,false);await pump(p);
  assert.match(p.live(),/Seen this run/);
  p.el('reviewLive').onclick();p.window.overlayEnded();await pump(p);
  assert.match(p.el('boardBook').innerHTML,/Seen this run · Board saved/);
  // Lost in R2: the best round is R1. Lost in R1: there is none.
  for(const [rounds,want] of [[2,/seed played 1× · best R1 ·/],[1,/seed played 1× · Board/]]){
    const q=await connected(panel);
    for(let n=1;n<=rounds;n++){
      q.window.liveFrame(rows(cards(50*(n-1)),16.5),n,false,{},undefined,true);await pump(q);
      await save(q,'liveRecord',{picks:n===1?[2,3]:[2],outcome:n===rounds?'lost':undefined});
    }
    results(q);q.window.liveFrame(rows(cards(),16.5),1,false,{},undefined,true);await pump(q);
    assert.match(q.live(),want);
  }
});
test('the record sheet says when Lens marks a round passed',async()=>{
  const text=async round=>{const p=panel();await see(p,cards(),16.5,round);openSheet(p,'liveRecord');return p.el('sheet').innerHTML;};
  assert.match(await text(1),/marks this round passed only once it sees the next round/);
  assert.match(await text(8),/will not mark this round passed by itself/);
});
test('a board with an unread PPG keeps SOLVED on every frame, under the same rule',async()=>{
  const blankOne=cards().map((c,i)=>i===2?{...c,ppg:null}:c); // Player 3, part of the answer
  const add=(p,points)=>p.run('roster.push(...C.prepare({roster:['+JSON.stringify({name:'Player 3',id:302,era:2010,
    games:[[points,1700],[points,400],[0,299]].map(([pts,secs],i)=>['2011-01-0'+(i+1),'AA','BB','H',pts,secs,98,110,'Fast','Elite','Low','RS',2011,1,1,secs>=360?1:0])})+']}).roster)');
  const p=await connected();add(p,17); // 17.0 over 5+ minutes, 11.3 over all games
  scroll(p,blankOne,0,{top:true});await pump(p);
  for(let i=0;i<5;i++){
    assert.equal(/SOLVED/.test(p.live()),true);
    const m=p.marks.at(-1);
    assert.deepEqual([m.board.length,m.cards.map(c=>[c.pid,c.ppg])],[10,[[302,null],[303,18]]]);
    scroll(p,blankOne.slice(i,i+4),i);await pump(p);
  }
  // Not when Lens data gives that player another 5+ minute average.
  const q=await connected();add(q,18);
  scroll(q,blankOne,0,{top:true});await pump(q);
  assert.match(q.live(),/Near match · verify<\/b> · PPG not read/);
  assert.equal(q.marks.length,0);
});
test('an unreadable card is skipped and never confirms SOLVED by itself',async()=>{
  const p=await connected(),list=cards();
  const bad=nameless();
  for(let i=0;i<8;i+=2)scroll(p,list.slice(i,i+2),i,{top:i===0});
  for(let i=0;i<3;i++)scroll(p,[list[8]],8,{extra:bad});
  assert.match(title(p),/^9 \/ 10.*1 card unreadable · rescanning/);
  assert.match(p.live(),/9 of 10 cards read/);
  scroll(p,list.slice(8),8);await pump(p);
  assert.match(p.live(),/SOLVED/);
  for(let i=0;i<4;i++)scroll(p,[list[8]],8,{extra:bad});
  await pump(p);
  assert.equal(p.el('liveBook').hidden,true);
  assert.equal(flags(p),'');
  // Nothing else on screen: the cards already read are still kept.
  p.window.liveFrame(bad,1,false);
  assert.match(title(p),/Last read · 10 \/ 10.*1 card unreadable/);
  scroll(p,list.slice(6,8),6);await pump(p);
  assert.match(p.live(),/SOLVED/);
  // An unreadable card on another line is not this board.
  p.window.liveFrame([{...bad[0],line:17.5}],1,false);
  scroll(p,list.slice(6,8),6);await pump(p);
  assert.match(p.live(),/2 of 10 cards read · board saved/);
  assert.doesNotMatch(p.live(),/SOLVED/);
});
test('the cash-out tip waits for the book and never speaks over a known answer',async()=>{
  const tip=p=>p.el('liveCash').hidden?'':p.el('liveCash').innerHTML;
  // R2 of a new run, where an earlier run may have cleared Player 3.
  async function start(record,list=cards()){
    const p=panel();
    // These made-up players have no games, which alone would hold every tip back.
    p.run('cashCards=(old=>()=>old()?.map(c=>({...c,n:30,chance:.4}))??null)(cashCards)');
    if(record)python(p.file,{op:'record',board:{round:2,line:16.5,cards:list},run:{id:'earlier'},picks:[token(cards()[2])],outcome:'passed',...record});
    p.window.overlayStatus('Connected · Waiting for cards');
    return p;
  }
  const read=(p,times=4)=>{for(let i=0;i<times;i++)p.window.liveFrame(rows(cards(),16.5),2,false,{picks:[1]},undefined,true);};
  // A new board: not before the book has answered, then at once.
  const p=await start();
  read(p);assert.equal(tip(p),'');
  const before=p.messages.length;await pump(p);
  assert.match(p.live(),/New board/);
  assert.match(tip(p),/^<b>Cash-out tip: take the \$6\.25<\/b><small>Play safe needs 62%\+ · best 40% · 1\.25x<\/small>$/);
  p.el('tipEV').checked=true;p.el('tipEV').onchange();
  assert.match(tip(p),/^<b>Cash-out tip: take the \$6\.25<\/b><small>Max EV needs 57%\+ · best 40%/);
  assert.equal(p.window.localStorage.getItem('chalk.lens.cashtip'),'ev');
  p.el('tipEV').checked=false;p.el('tipSafe').onchange();
  assert.equal(p.window.localStorage.getItem('chalk.lens.cashtip'),'safe');
  // Only the book's own requests ever left the panel, and (1.14.4) the tip's
  // words for the game, with this frame's round and line.
  assert.ok(before);assert.deepEqual(p.messages.filter(m=>m.action!=='cashTip'),[]);assert.deepEqual(p.marks,[]);
  assert.deepEqual(JSON.parse(JSON.stringify(p.messages)).map(m=>[m.round,m.line,m.title,m.detail]),
    [[2,16.5,'Cash out $6.25','Best 40% · needs 57%+'],[2,16.5,'Cash out $6.25','Best 40% · needs 62%+']]);
  // SOLVED names a pick that clears this board. Nothing suggests cashing then.
  const s=await start({});
  read(s);await pump(s);read(s,6);
  assert.match(s.live(),/SOLVED<\/b> · pick Player 3/);
  assert.equal(tip(s),'');
  assert.equal(s.el('liveWait').textContent,''); // 1.14.4 (UI audit S1): the banner has the answer, no endless wait
  assert.deepEqual([...s.tips,...s.messages].filter(m=>m.action==='cashTip'&&m.title),[]); // nor on the game
  assert.deepEqual(Object.keys(s.marks.at(-1)).sort(),['action','board','cards','generation','line','round']);
  // So does a conflict: it may be a pick that clears. A near match and an earlier miss
  // name none, so the rates decide.
  const twin=cards().map((c,i)=>i===5?{...c,ppg:20.1}:c);
  for(const [why,q] of [['Conflict',await start({})],['Near match',await start({},twin)],['Missed before',await start({outcome:'lost'})]]){
    if(why==='Conflict')python(q.file,{op:'record',board:{round:2,line:16.5,cards:cards()},run:{id:'other'},picks:[token(cards()[2])],outcome:'lost'});
    read(q);await pump(q);read(q,6);
    assert.ok(q.live().includes(why),why+q.live());
    for(const ev of [true,false]){
      q.el('tipEV').checked=ev;q.el(ev?'tipEV':'tipSafe').onchange();
      if(why==='Conflict')assert.equal(tip(q),'',why);else assert.match(tip(q),ev?/Max EV/:/Play safe/,why);
    }
    const game=[...q.tips,...q.messages].filter(m=>m.action==='cashTip'&&m.title);
    if(why==='Conflict')assert.deepEqual(game,[],why);else assert.ok(game.length,why);
    if(why==='Conflict')assert.equal(q.el('liveWait').textContent,'Conflict board · no need line or tip',why); // 1.14.4 (S1)
    assert.deepEqual(q.marks,[],why);
  }
  // Without an answer from the book, a known board cannot be ruled out.
  const e=await start();read(e);await ready(e);
  for(const m of e.messages.splice(0))if(m.action==='ladder')e.window.ladderReply(m.token,{error:'The book is locked'});
  await new Promise(r=>setImmediate(r));
  assert.match(e.live(),/locked/);assert.equal(tip(e),'');
  // The choice is there again at the next launch. Anything else is Play safe.
  for(const [saved,ev] of [[{},false],[{'chalk.lens.cashtip':'ev'},true],[{'chalk.lens.cashtip':'safe'},false],[{'chalk.lens.cashtip':'?'},false]])
    assert.equal(panel(saved).el('tipEV').checked,ev);
});
test('the book keeps the PPG read most often and a blank never erases it',async()=>{
  const p=await connected(),list=cards(),ppg=v=>[{...list[0],ppg:v},list[1]];
  scroll(p,list,0,{top:true});await pump(p);
  assert.match(p.live(),/SOLVED/);
  const see=async v=>{scroll(p,ppg(v),0);await pump(p);return /SOLVED/.test(p.live());};
  assert.equal(await see(null),true);
  p.el('viewStats').onclick(); // the PPG read is one of the Stats (1.14.3)
  assert.match(p.el('liveRows').innerHTML,/Player 1<\/span><\/b>.*?15\.0 PPG/);
  // 1.14.4 (UI audit S2): the book tag follows the name that is cut short, so a long name never hides it.
  assert.match(p.el('liveRows').innerHTML,/<b class="name"><span class="nm">Player 3<\/span><span class="bookTag cleared"/);
  assert.equal(await see(15.4),false);  // 15 and 15.4 once each: a conflict
  assert.match(p.live(),/PPG not read/);
  assert.equal(await see(15),true);     // 15 twice
  assert.equal(await see(15.4),false);
  assert.equal(await see(15.4),false);  // now 15.4 is the reading, and it differs
  assert.match(p.live(),/PPG differs/);
});
test('a blank PPG counts only when the book holds the known value, never after a conflict',async()=>{
  // The game rounds some averages the other way, so 0.1 is not a difference. What
  // was read is still compared as read.
  const known=[14.9,15],list=cards(),one=fields=>list.map((c,i)=>i?c:{...c,...fields});
  for(const [fields,ok] of [[{ppg:null,known},true],[{ppg:null,known:[14.9]},true],[{ppg:null,known:[15.1]},true],
    [{ppg:null,known:[14.8]},false],[{ppg:null,known:[15.2]},false],[{ppg:null,known:[]},false],
    [{ppg:null},false],[{ppg:15.1,known:[15]},false],[{ppg:14.9,known:[15]},false]]){
    const p=await solved();
    await see(p,one(fields));
    assert.equal(/SOLVED/.test(p.live()),ok,JSON.stringify(fields));
    assert.equal(p.marks.length,ok?1:0);
  }
  // Through liveFrame, with Lens data that gives this player and era 15.0.
  const game=end=>['2011-01-0'+end,'AA','BB','H',15,1700,98,110,'Fast','Elite','Low','RS',2011,1,1,1];
  const add=p=>p.run('roster.push(...C.prepare({roster:['+JSON.stringify({name:'Player 1',id:300,era:2010,games:[game(1),game(2)]})+']}).roster)');
  const blank=one({ppg:null});
  const p=await connected();add(p);
  scroll(p,blank,0,{top:true});await pump(p);
  assert.match(p.live(),/SOLVED/);
  const q=await connected();add(q);
  scroll(q,one({ppg:15.3}),0,{top:true});scroll(q,one({ppg:14.8}),0);await pump(q);
  assert.match(q.live(),/Near match · verify<\/b> · PPG not read/);
});
test('a PPG the earlier run never read counts when this reading is the known one',async()=>{
  const list=cards(),with_=(i,fields)=>list.map((c,k)=>k===i?{...c,...fields}:c);
  for(const [fields,ok] of [[{ppg:15,known:[15]},true],[{ppg:15,known:[15.1]},true],[{ppg:15,known:[15.2]},false],
    [{ppg:15,known:[]},false],[{ppg:null,known:[15]},false]]){
    const p=await solved({0:{ppg:null}});
    await see(p,with_(0,fields));
    assert.equal(/SOLVED/.test(p.live()),ok,JSON.stringify(fields)+p.live());
    assert.equal(p.marks.length,ok?1:0);
  }
  // Through liveFrame: the panel sends what Lens data says for every card.
  const game=end=>['2011-01-0'+end,'AA','BB','H',15,1700,98,110,'Fast','Elite','Low','RS',2011,1,1,1];
  const p=await connected(()=>solved({0:{ppg:null}}));
  p.run('roster.push(...C.prepare({roster:['+JSON.stringify({name:'Player 1',id:300,era:2010,games:[game(1),game(2)]})+']}).roster)');
  scroll(p,list,0,{top:true});await ready(p);
  assert.deepEqual(p.messages.filter(m=>m.action==='ladder').at(-1).value.board.cards[0].known_ppg,[15]);
  await pump(p);
  assert.match(p.live(),/SOLVED/);
});
test('an unconfirmed PPG is never compared with itself, and Lens data that comes later settles it',async()=>{
  const list=cards(),powell=fields=>list.map((c,i)=>i?c:{...c,...fields});
  // The earlier run could not read Player 1. This one does, again and again.
  for(const [fields,why] of [[{ppg:17.8,known:[]},'no Lens value'],[{ppg:18.9,known:[17.8]},'another PPG'],[{ppg:18.3,known:[17.8]},'another PPG']]){
    const p=await solved({0:{ppg:null}});
    for(let i=0;i<3;i++){
      await see(p,powell(fields));
      assert.match(p.live(),/Near match · verify<\/b> · PPG not read.*Similar board seen 1× before/,why);
      assert.doesNotMatch(p.live(),/SOLVED|solved/);
    }
    await save(p,'liveRecord',{picks:[4,5]});
    assert.match(p.live(),/Near match · verify<\/b> · PPG not read/,why);
    assert.doesNotMatch(p.live(),/SOLVED|solved/);
    assert.equal(p.marks.length,0);
  }
  const p=await solved({0:{ppg:null}});
  await see(p,powell({ppg:17.8,known:[]}));
  assert.match(p.live(),/Near match/);
  // The player's games arrive, and the same frame is shown to the book again.
  await see(p,powell({ppg:17.8,known:[17.8]}));
  assert.match(p.live(),/SOLVED/);
  assert.equal(p.marks.length,1);
});
test('the note names every card whose PPG is still unread until it is read',async()=>{
  const p=await connected(panel),list=cards(),less=(...at)=>list.map((c,i)=>at.includes(i)?{...c,ppg:null}:c);
  scroll(p,less(2,5,7),0,{top:true});await pump(p);
  assert.match(p.live(),/Board saved · PPG not read for Player 3, Player 6 and Player 8 · scroll back to them slowly · picks not logged/);
  assert.match(title(p),/ · PPG not read$/);assert.doesNotMatch(title(p),/saved/);
  assert.equal(p.el('liveBook').classList.contains('quiet'),false);
  scroll(p,less(2),0);await pump(p);
  assert.match(p.live(),/Board saved · Player 3's PPG not read · scroll back to it slowly · picks not logged/);
  await save(p,'liveRecord',{picks:[2,3]});
  assert.match(p.live(),/picks logged · Player 3's PPG not read · scroll back to it slowly/);
  scroll(p,list,0);await pump(p);
  assert.match(p.live(),/picks logged</);
  assert.doesNotMatch(p.live()+title(p),/not read/);
  // No Lens value confirmed those three, so the book's own copy of the board
  // leaves them blank. This run's reading has all ten.
  const db=require('node:child_process').execFileSync('python3',['-c','import sqlite3,sys;print(sqlite3.connect(sys.argv[1]).execute("SELECT COUNT(*) FROM rung_cards WHERE ppg IS NULL").fetchone()[0])',p.file],{encoding:'utf8'});
  assert.equal(db.trim(),'3');
  // Nothing to scroll back to in the Board tab.
  const q=panel();
  q.run('showBoard('+JSON.stringify({cards:less(2),line:16.5,context:{round:1}})+')');await pump(q);
  await save(q,'boardRecord',{picks:[0,1]});
  assert.match(q.el('boardBook').innerHTML,/picks logged · Player 3's PPG not read · card order/);
});
test('card order must be proven from the top of the board',async()=>{
  const list=cards(),page=(p,i,top=false)=>scroll(p,list.slice(i,i+2),i,{top});
  const reads={
    'top to bottom':[[0,1,2,3,4],true],
    'started on row two, top not seen again':[[1,2,3,4],null],
    'started on row two, then the whole board from the top':[[1,2,3,4,0,1,2,3,4],true],
  };
  for(const [name,[order,ok]] of Object.entries(reads)){
    const p=await connected();
    if(ok===null)scroll(p,list.slice(0,2),0); // the first row, but not the heading
    for(const i of order)page(p,2*i,i===0);
    await pump(p);
    assert.equal(/SOLVED/.test(p.live()),!!ok,name+p.live());
    if(!ok)assert.match(p.live(),/Near match · verify<\/b> · card order not confirmed/);
  }
  // Row three was missed on the way down. Seen beside row four, it does not fit.
  const p=await connected();
  for(const i of [0,2,6,8])page(p,i,i===0);
  scroll(p,list.slice(4,8),4);await pump(p);
  assert.match(p.live(),/card order not confirmed/);
  assert.doesNotMatch(p.live(),/SOLVED/);
  const unproven=async(why,frames)=>{
    const p=await connected();
    for(const f of frames)f(p);
    await pump(p);
    assert.match(p.live(),/Near match · verify<\/b> · card order not confirmed/,why);
    assert.doesNotMatch(p.live(),/SOLVED|Player/,why);
    assert.equal(p.marks.length,0,why);
    page(p,0,true);await pump(p); // the first rows alone do not settle it
    assert.match(p.live(),/card order not confirmed/,why);
    for(const i of [2,4,6,8])page(p,i); // a clean read from the top does
    await pump(p);
    assert.match(p.live(),/SOLVED/,why);
  };
  const rows=(...at)=>at.map(i=>p=>page(p,i,i===0));
  const moved=p=>scroll(p,[...list.slice(2,4),...list.slice(0,2)],0);
  await unproven('two rows changed places in a later frame',[...rows(0,2),moved,...rows(2,4,6,8)]);
  await unproven('a row passed over on the way down, then read alone on the way up',rows(0,4,6,8,6,4,2));
  // The right card of row two was never seen beside another card.
  const half=p=>scroll(p,[list[2]],2),late=p=>scroll(p,[list[3]],3);
  await unproven('a card read alone after the rest',[...rows(0),half,...rows(4,6,8),late]);
  // One card of a row can be late without moving anything.
  const q=await connected();
  scroll(q,[list[1]],1,{top:true});
  for(const i of [0,2,4,6,8])page(q,i,i===0);
  await pump(q);
  assert.match(q.live(),/SOLVED/);
  // New boards say so when their order is unknown.
  const r=await connected(panel);
  scroll(r,list,0);await pump(r);
  assert.match(r.live(),/New board · Board saved · picks not logged · card order not confirmed/);
});
test('stop and review keeps the live reading, a pasted copy does not',async()=>{
  const p=await connected(),list=cards();
  for(let i=0;i<10;i+=2)scroll(p,list.slice(i,i+2),i,{top:i===0});
  await pump(p);
  const board=()=>p.el('boardBook').innerHTML;
  p.book.sightBoard([...list].reverse().map((c,i)=>i?c:{...c,ppg:null}),16.5,1,[],true);await pump(p);
  assert.match(board(),/SOLVED/);
  p.book.sightBoard(list.map((c,i)=>i?c:{...c,ppg:15.2}),16.5,1,[],true);await pump(p);
  assert.doesNotMatch(board(),/SOLVED/);
  p.book.sightBoard(list,16.5,1,[],false);await pump(p);
  assert.match(board(),/Near match · verify<\/b> · card order not confirmed/);
});
test('the Stop & review button keeps SOLVED, the same cards pasted do not',async()=>{
  const p=await connected(),list=cards(),board=()=>p.el('boardBook').innerHTML;
  for(let i=0;i<10;i+=2)scroll(p,list.slice(i,i+2),i,{top:i===0});
  await pump(p);
  assert.match(p.live(),/SOLVED/);
  p.el('reviewLive').onclick();p.window.overlayEnded();await pump(p);
  assert.match(board(),/SOLVED/);
  p.el('reset').onclick();
  p.run("showBoard({cards:"+JSON.stringify(list)+",line:16.5,context:{round:1}})");await pump(p);
  assert.match(board(),/card order not confirmed/);
  assert.doesNotMatch(board(),/SOLVED/);
});
test('a slow reply for an earlier board is not shown on the next one',async()=>{
  const p=await solved();
  p.book.sightLive(cards(),16.5,1,[],true);
  p.book.sightLive([],null,0);
  p.book.sightLive(cards(50),20.5,2,[],true);
  await pump(p);
  assert.doesNotMatch(p.live(),/SOLVED/);
  assert.match(p.live(),/New board/);
  assert.equal(p.marks.length,0);
});
test('incomplete boards are never sent',async()=>{
  const p=panel();
  p.book.sightLive(cards().slice(0,9),16.5,1,[2]);
  p.book.sightLive(cards().map((c,i)=>i?c:{...c,pace:'?'}),16.5,1,[2]);
  p.book.sightLive(cards(),16.5,0,[2]);
  assert.equal(p.messages.filter(m=>m.action==='ladder').length,0);
  assert.equal(p.el('liveBook').hidden,true);
});
test('what a run typed in is never an answer to its own board',async()=>{
  for(const round of [1,2]){
    const p=panel(),picks=round===1?[2,3]:[2],seen=()=>see(p,cards(),16.5,round);
    await seen();
    await save(p,'liveRecord',{picks,cleared:[...picks,7],outcome:'passed'});
    for(let i=0;i<2;i++){
      assert.match(p.live(),/New board · picks logged/);
      assert.doesNotMatch(p.live(),/SOLVED|solved|Near match|Player/);
      assert.equal(flags(p),'');
      assert.equal(p.marks.length,0);
      await seen();
    }
    // The next run may use it.
    p.book.interrupted();results(p);await seen();
    assert.match(p.live(),/SOLVED/);
    assert.equal(p.marks.at(-1).cards.length,picks.length+1);
    assert.equal(p.marks.at(-1).board.length,10);
  }
});
test('the Board tab looks boards up and writes only when Record is saved',async()=>{
  const p=await solved(),bytes=()=>JSON.stringify(['runs','rungs','repeated_rungs'].map(k=>stats(p)[k]));
  const board=()=>p.el('boardBook').innerHTML,show=async(list,line,round=1)=>{
    p.run('showBoard('+JSON.stringify({cards:list,line,context:{round}})+')');await pump(p);};
  const before=bytes();
  await show(cards(),16.5);
  assert.match(board(),/Near match|SOLVED/);
  for(const raw of ['1','17','17.5','16.5']){p.el('line').value=raw;p.el('line').oninput();await pump(p);}
  await show(cards().map((c,i)=>i?c:{...c,minutes:'Low'}),16.5);
  assert.match(board(),/New board · not saved, press Record to save it/);
  // Opened again, as after a relaunch.
  for(let i=0;i<3;i++)await show(cards(),16.5);
  assert.equal(bytes(),before);
  await show(cards(50),20.5,2);
  await save(p,'boardRecord',{picks:[1],outcome:'passed'});
  assert.match(board(),/New board · picks logged/);
  assert.doesNotMatch(board(),/SOLVED/);
  assert.deepEqual([stats(p).runs,stats(p).rungs],[2,2]);
  // Saved again: the same run and entry.
  await save(p,'boardRecord',{picks:[1],outcome:'passed'});
  assert.deepEqual([stats(p).runs,stats(p).rungs],[2,2]);
});
test('a board opened during or after the live ladder never splits the live run',async()=>{
  const p=panel(),frame=async(shift,line,round)=>{p.window.liveFrame(rows(cards(shift),line),round,false);await pump(p);};
  live(p);
  await frame(0,16.5,1);
  await save(p,'liveRecord',{picks:[2,3]});
  // Another board in the Board tab, then the live board itself, then R2.
  p.book.sightBoard(cards(100),18.5,4,[]);await pump(p);
  p.book.sightBoard(cards(),16.5,1,[]);await pump(p);
  await frame(50,20.5,2);
  p.book.sightBoard(cards(),16.5,1,[]);await pump(p); // an earlier rung of this run
  await frame(100,18.5,3);
  assert.deepEqual([stats(p).runs,stats(p).rungs],[1,3]);
  assert.deepEqual(python(p.file,{op:'lookup',board:{round:1,line:16.5,cards:cards()}}).answer,['Player 3','Player 4']);
  // Stop & review of R3 belongs to the run, and its Record does too.
  p.el('reviewLive').onclick();p.window.overlayEnded();await pump(p);
  assert.match(p.el('boardBook').innerHTML,/Log R2 picks/);
  await save(p,'boardLog2',{picks:[4],outcome:'passed'});
  assert.doesNotMatch(p.el('boardBook').innerHTML,/Log R2 picks/);
  await save(p,'boardRecord',{picks:[0],outcome:'lost'});
  assert.equal(stats(p).runs,1);
  // A hand-edited line is another board and is only looked up.
  p.el('line').value='19.5';p.el('line').oninput();await pump(p);
  assert.deepEqual([stats(p).runs,stats(p).rungs],[1,3]);
});
test('the sheet asks for the exact number of picks and rejects contradictions',async()=>{
  const issue=p=>p.el('bookIssue').textContent;
  for(const [round,picks,text] of [[1,[2],'Mark exactly 2 picks for R1. You marked 1.'],[1,[2,3,4],'Mark exactly 2 picks for R1. You marked 3.'],
    [2,[],'Mark exactly 1 pick for R2. You marked 0.'],[2,[2,3],'Mark exactly 1 pick for R2. You marked 2.']])for(const outcome of ['passed','lost']){
    const p=panel();await see(p,cards(),16.5,round);
    await save(p,'liveRecord',{picks,outcome});
    assert.equal(issue(p),text);
    assert.deepEqual(python(p.file,{op:'lookup',board:{round,line:16.5,cards:cards()}}).history.map(h=>h.outcome),['unknown']);
    await save(p,'liveRecord',{picks:round===1?[2,3]:[2],outcome});
    assert.equal(issue(p),'');
  }
  const p=panel();await see(p,cards());
  await save(p,'liveRecord',{picks:[2,3],cleared:[2,3],outcome:'lost'});
  assert.match(issue(p),/not lost/);
  p.el('liveRecord').onclick();
  p.el('sheet[data-result="3"]').value='missed';p.el('bookOutcome').value='passed';p.el('bookSave').onclick();
  assert.match(issue(p),/not passed/);
});
test('the cash-out tip works with the ladder book off and keeps every other rule',async()=>{
  const tip=p=>p.el('liveCash').hidden?'':p.el('liveCash').innerHTML;
  const weak=/^<b>Cash-out tip: take the \$100<\/b><small>Play safe needs 56%\+ · best 40% · 20x<\/small>$/;
  const start=(lens=true)=>{
    const p=panel({},lens);
    p.run('cashCards=(old=>()=>old()?.map(c=>({...c,n:30,chance:.4}))??null)(cashCards)');
    p.window.overlayStatus('Connected · Waiting for cards');
    return p;
  };
  const read=(p,{times=4,round=7,list=cards()}={})=>{for(let i=0;i<times;i++)p.window.liveFrame(rows(list,16.5),round,false,{picks:round===1?[2]:[1]},undefined,true);};
  // Every request answered as Lens.swift does when the helper cannot run.
  async function down(p,error='Ladder book unavailable.'){
    do{
      for(const m of p.messages.splice(0)){
        if(m.action==='bookMarks')p.marks.push(m);
        if(m.action==='ladder')p.window.ladderReply(m.token,{error});
      }
      await new Promise(r=>setImmediate(r));
    }while(p.messages.some(m=>m.action==='ladder'));
  }
  const solve=(p,change={})=>python(p.file,{op:'record',board:{round:7,line:16.5,cards:cards()},run:{id:'earlier'},picks:[token(cards()[2])],outcome:'passed',...change});

  // Off from the start: not before Lens knows, then on a weak R7 board.
  const p=start();
  read(p);assert.equal(tip(p),'');
  await down(p);
  assert.match(p.live(),/Ladder book unavailable/);
  assert.match(tip(p),weak);
  // Asking again on later frames does not make it blink.
  for(let i=0;i<3;i++){read(p,{times:1});assert.match(tip(p),weak);await down(p);assert.match(tip(p),weak);}
  // Max EV wants 40% here, so 40% is no reason to cash: the need line stands instead,
  // saying from R5 that no tip doesn’t mean go on (1.14.4).
  p.el('tipEV').checked=true;p.el('tipEV').onchange();assert.equal(tip(p),'Holding $100 · Max EV needs 40%+<small class="quiet">From R5 the top badge runs 6–9 pts high: no tip doesn’t mean go on</small>');
  p.el('tipEV').checked=false;p.el('tipSafe').onchange();assert.match(tip(p),weak);
  assert.deepEqual(p.marks.filter(m=>m.cards.length),[]);
  // The other rules still hold: a steady read, ten cards, every PPG and a round after R1.
  read(p,{times:1,list:cards().map((c,i)=>i===4?{...c,pace:'Fast',defense:'Weak'}:c)});await down(p);assert.equal(tip(p),'');
  for(const [why,change] of [['nine cards',{list:cards().slice(0,9)}],['no PPG',{list:cards().map((c,i)=>i===5?{...c,ppg:null}:c)}],['R1',{round:1}]]){
    const q=start();
    for(let i=0;i<3;i++){read(q,change);await down(q);}
    assert.doesNotMatch(tip(q),/Cash-out tip|needs/,why);
  }

  // On and SOLVED or in conflict: hidden. On and not solved: the same words as with the book off.
  const s=start();solve(s);
  read(s);await pump(s);read(s);
  assert.match(s.live(),/SOLVED<\/b> · pick Player 3/);assert.equal(tip(s),'');
  const c=start();solve(c);solve(c,{run:{id:'other'},outcome:'lost'});
  read(c);await pump(c);read(c);
  assert.match(c.live(),/Conflict/);assert.equal(tip(c),'');
  const n=start();
  read(n);assert.equal(tip(n),'');await pump(n);
  assert.match(n.live(),/New board/);assert.match(tip(n),weak);

  // A book that stops later. What it said about this board still counts.
  for(const q of [s,c]){
    const said=q.live();
    for(let i=0;i<3;i++){q.book.sightLive(cards().map((k,j)=>j===5?{...k,ppg:20.1}:k),16.5,7,[],true);await down(q);}
    read(q,{times:6});await down(q);
    assert.notEqual(q.live(),said);assert.match(q.live(),/unavailable/);assert.equal(tip(q),'');
    // The next board is one it never answered for.
    read(q,{round:8});await down(q);assert.match(tip(q),/^<b>Cash-out tip: take the \$250<\/b>/);
  }
  // One failed call is not a book that is off. Two in a row are, and an answer ends it.
  const b=start();solve(b);
  read(b,{round:6});await pump(b);assert.match(b.live(),/New board/);
  read(b);await down(b);assert.match(b.live(),/unavailable/);assert.equal(tip(b),'');
  read(b,{times:1});await down(b);assert.match(tip(b),weak);
  read(b,{times:1});await pump(b);assert.match(b.live(),/SOLVED/);assert.equal(tip(b),'');
  // A reading that contradicts the board you recorded: no tip until it is settled, on or off.
  const other=cards().map((k,j)=>j===5?{...k,pace:'Fast'}:k);
  for(const stops of [false,true]){
    const d=start();
    read(d);await pump(d);assert.match(tip(d),weak);
    await save(d,'liveRecord',{picks:[4]});
    if(stops)for(let i=0;i<3;i++){d.book.sightLive(cards().map((k,j)=>j===5?{...k,ppg:20+i}:k),16.5,7,[1],true);await down(d);}
    d.el('clearLive').onclick();
    read(d,{list:other,times:6});await (stops?down:pump)(d);
    assert.match(d.live(),/Differs from the board you recorded/);assert.equal(tip(d),'');
  }
  // Two cards without a name on one frame: the board is not confirmed, so no tip on it.
  for(const answer of [pump,down]){
    const q=start();
    read(q);await answer(q);assert.match(tip(q),weak);
    q.window.liveFrame([...rows(cards().slice(0,8),16.5),...nameless(),...nameless()],7,false,{picks:[1]},undefined,true);
    assert.equal(tip(q),'');
  }
  // A refusal or a timeout comes from a book that is on, so the board may be solved.
  for(const error of ['The book is locked','Ladder book timed out.']){
    const q=start();
    for(let i=0;i<3;i++){read(q);await down(q,error);}
    assert.equal(tip(q),'',error);
  }
  // No book connected at all.
  for(const book of [panel({},false).book,undefined]){
    const q=start();q.window.Book=book;
    read(q);assert.match(tip(q),weak);assert.deepEqual(q.messages.filter(m=>m.action==='ladder'),[]);
    read(q,{times:1,round:1});assert.equal(tip(q),'');
  }
});

test('after a book error the next frame asks again, the Board tab does not loop',async()=>{
  const p=await solved(),asked=()=>p.messages.filter(m=>m.action==='ladder');
  const fail=async()=>{await ready(p);const m=asked()[0];p.messages.length=0;p.window.ladderReply(m.token,{error:'Ladder book unavailable.'});await new Promise(r=>setImmediate(r));};
  p.book.sightLive(cards(),16.5,1,[],true);await fail();
  assert.match(p.live(),/Ladder book unavailable/);
  assert.equal(asked().length,0);
  await see(p,cards());
  assert.match(p.live(),/SOLVED/);
  assert.equal(stats(p).runs,2);
  const q=await solved();
  q.run('showBoard('+JSON.stringify({cards:cards(),line:16.5,context:{round:1}})+')');
  await ready(q);
  const m=q.messages.filter(m=>m.action==='ladder');q.messages.length=0;
  q.window.ladderReply(m.at(-1).token,{error:'Ladder book unavailable.'});await new Promise(r=>setImmediate(r));
  assert.equal(q.messages.filter(m=>m.action==='ladder').length,0);
  assert.match(q.el('boardBook').innerHTML,/Ladder book unavailable/);
});

// Lens closed and opened again: a new panel on the same book.
const relaunch=p=>connected(()=>{const q=panel();q.file=p.file;return q;});
const asksR=(p,n)=>p.live().includes('Continue previous run?</b> · R'+n+' ');
const lastRun=p=>p.live().match(/Last run's R(\d) result wasn't logged/)?.[1]??'';
const saw=async(p,n,shift=(n-1)%3*50)=>{p.window.liveFrame(rows(cards(shift),16.5),n,false);await pump(p);};
const aged=(p,minutes)=>execFileSync('python3',['-c','import sqlite3,sys;d=sqlite3.connect(sys.argv[1]);d.execute("UPDATE runs SET updated=updated-?",(int(sys.argv[2])*60000,));d.commit()',p.file,String(minutes)]);
test('the Game Over summary ends the run, so the next game never passes a lost R1',async()=>{
  // The audit's path: R1 recorded, lost but never logged, and the next game's R1
  // never seen with its header. Without Game Over the next R2 would join on.
  const between={'nothing':()=>{},'one frame of cards without a header':p=>p.window.liveFrame(rows(cards(100).slice(0,2),16.5),0,false),
    'results':p=>p.window.liveFrame([],0,true)};
  for(const [name,gap] of Object.entries(between)){
    const p=await connected(panel);await saw(p,1);await save(p,'liveRecord',{picks:[2,3]});
    p.window.Book.gameOver();
    gap(p);
    await saw(p,2,100);
    assert.deepEqual([stats(p).runs,r1Now(p).answer,r1Now(p).history.map(h=>h.outcome)],[2,[],['unknown']],name);
    assert.doesNotMatch(p.live(),/Continue previous run/,name);
  }
  // Without the summary the same path joins (the reason for it).
  const p=await connected(panel);await saw(p,1);await save(p,'liveRecord',{picks:[2,3]});
  await saw(p,2,100);
  assert.deepEqual([stats(p).runs,r1Now(p).answer],[1,['Player 3','Player 4']]);
});
test('a reveal that shows the round header without cards does not end the run',async()=>{
  const start=async()=>{const p=await connected(panel);await saw(p,1);await save(p,'liveRecord',{picks:[2,3]});return p;};
  // As recorded: frames without a header, then "Round 1" again with no card and no Results words.
  for(const before of [p=>{blank(p);blank(p);},results,blank]){
    const p=await start();
    before(p);
    for(let i=0;i<4;i++)p.window.liveFrame([],1,false,{picks:[2]});
    await saw(p,2);
    assert.deepEqual([stats(p).runs,r1Now(p).answer,r1Now(p).history.map(h=>h.outcome)],[1,['Player 3','Player 4'],['passed']]);
    assert.doesNotMatch(p.live(),/Continue previous run/);
  }
  // The same R1 with cards on it is still a new game, and so is another one.
  for(const shift of [0,50]){
    const p=await start();
    blank(p);blank(p);p.window.liveFrame([],1,false);
    await saw(p,1,shift);
    assert.equal(stats(p).runs,2);
    await saw(p,2,100);
    assert.deepEqual(r1Now(p).answer,[]);
  }
});
test('after Lens was closed the next round asks to continue, and only yes passes the last one',async()=>{
  const start=async(picks=[2,3])=>{const p=await connected(panel);await saw(p,1);if(picks)await save(p,'liveRecord',{picks});return p;};
  const p=await relaunch(await start());
  await saw(p,2);
  assert.match(p.live(),/Continue previous run\?<\/b> · R1 · Line 16\.5 · you picked Player 3 \+ Player 4/);
  assert.deepEqual([lastRun(p),stats(p).runs,r1Now(p).answer],['',2,[]]);
  p.el('liveJoin').onclick();await pump(p);
  assert.deepEqual([asksR(p,1),lastRun(p),stats(p).runs,r1Now(p).answer,r1Now(p).history.map(h=>h.outcome)],[false,'',1,['Player 3','Player 4'],['passed']]);
  // Closed after every round, with a yes each time, it stays one run.
  let q=p;
  for(let n=2;n<8;n++){
    await save(q,'liveRecord',{picks:[n]});
    q=await relaunch(q);
    await saw(q,n+1);
    assert.equal(asksR(q,n),true);
    q.el('liveJoin').onclick();await pump(q);
  }
  assert.deepEqual([stats(q).runs,runs(q).map(r=>r[3])],[1,[...Array(7).fill('passed'),'unknown']]);
  // Picks that were never logged can still be added after the join.
  const none=await relaunch(await start(null));
  await saw(none,2);
  assert.match(none.live(),/R1 · Line 16\.5 · picks not logged/);
  none.el('liveJoin').onclick();await pump(none);
  assert.deepEqual(r1Now(none).answer,[]);
  await save(none,'liveLog1',{picks:[2,3]});
  assert.deepEqual([stats(none).runs,r1Now(none).answer],[1,['Player 3','Player 4']]);
  // Closed in the middle of a round: the same board again asks too.
  const same=await relaunch(await start());
  await saw(same,1);
  assert.equal(asksR(same,1),true);
  same.el('liveJoin').onclick();await pump(same);
  assert.deepEqual([stats(same).runs,r1Now(same).seen,r1Now(same).history.map(h=>[h.picks.length,h.outcome])],[1,1,[[2,'unknown']]]);
  // Other picks on that board mean another game, as before.
  const other=await relaunch(await start());
  await saw(other,1);await save(other,'liveRecord',{picks:[0,1]});
  other.el('liveJoin').onclick();await pump(other);
  assert.match(other.live(),/other picks for R1/);
  assert.deepEqual([stats(other).runs,lastRun(other),r1Now(other).answer],[2,'1',[]]);
});
test('after Lens was closed another board asks for the last result and infers nothing',async()=>{
  const start=async()=>{const p=await connected(panel);await saw(p,1);await save(p,'liveRecord',{picks:[2,3]});return p;};
  const outcomes=p=>runs(p).map(r=>[r[1],r[3]]);
  for(const [n,shift] of [[1,100],[3,100],[8,100]]){
    const p=await relaunch(await start());
    await saw(p,n,shift);
    assert.doesNotMatch(p.live(),/Continue previous run/);
    assert.deepEqual([lastRun(p),outcomes(p),r1Now(p).answer],['1',[[1,'unknown'],[n,'unknown']],[]]);
    // It stays on later rounds of this run, and the sheet says what it is for.
    if(n<8){await saw(p,n+1,50);assert.equal(lastRun(p),'1');}
    openSheet(p,'liveLast');
    assert.match(p.el('sheet').innerHTML,/Last run · R1/);
    assert.match(p.el('sheet').innerHTML,/will not mark this round passed by itself/);
    assert.deepEqual([...p.el('sheet').innerHTML.matchAll(/data-pick="(\d)" checked/g)].map(m=>+m[1]),[2,3]);
    assert.equal(p.el('bookOutcome').value,'unknown');
    await save(p,'liveLast',{picks:[2,3],outcome:n===3?'passed':'lost',cleared:n===3?[]:[5,6]});
    assert.equal(lastRun(p),'');
    assert.deepEqual(outcomes(p)[0],[1,n===3?'passed':'lost']);
    assert.deepEqual(r1Now(p).answer,n===3?['Player 3','Player 4']:['Player 6','Player 7']);
    // The newest board still decides which run comes back next.
    const next=await relaunch(p);
    await saw(next,n===8?2:n+2,n===8?0:100);
    assert.equal(n===8?lastRun(next)==='8':asksR(next,n+1),true);
  }
  // Saying no leaves the question about the result.
  const no=await relaunch(await start());
  await saw(no,2);no.el('liveSplit').onclick();
  assert.deepEqual([asksR(no,1),lastRun(no)],[false,'1']);
  await saw(no,3);
  assert.deepEqual([stats(no).runs,r1Now(no).answer],[2,[]]);
  // A second run in this session ends it.
  results(no);await saw(no,1,50);
  assert.equal(lastRun(no),'');
  // After a results screen the same R1 is a new game, not the rest of the last one.
  const again=await relaunch(await start());
  results(again);await saw(again,1);
  assert.deepEqual([asksR(again,1),lastRun(again)],[false,'1']);
});
test('a last run that is old, passed, lost or missing is left alone',async()=>{
  const start=async outcome=>{const p=await connected(panel);await saw(p,1);await save(p,'liveRecord',{picks:[2,3],outcome});return p;};
  const quiet=p=>assert.doesNotMatch(p.live(),/Continue previous run|Last run/);
  for(const [minutes,asked] of [[29,true],[31,false]])for(const n of [1,2]){
    const p=await start();aged(p,minutes);
    const q=await relaunch(p);
    await saw(q,n,50);
    if(asked)assert.equal(n===2?asksR(q,1):lastRun(q)==='1',true);else quiet(q);
    assert.deepEqual([stats(q).runs,r1Now(q).answer],[2,[]]);
  }
  for(const outcome of ['passed','lost'])for(const n of [1,2]){
    const q=await relaunch(await start(outcome));
    await saw(q,n,50);quiet(q);
  }
  const empty=await connected(panel);
  await saw(empty,1);quiet(empty);assert.equal(stats(empty).runs,1);
  // The time counts when the board comes up, not when Lens opened.
  const late=await relaunch(await start());
  late.run('showBoard('+JSON.stringify({cards:cards(100),line:18.5,context:{round:4}})+')');await pump(late);
  late.run('Date.now=(now=>()=>now()+31*60000)(Date.now)');
  await saw(late,2);quiet(late);
  // Opening a board in the Board tab first changes nothing.
  const tab=await relaunch(await start());
  tab.run('showBoard('+JSON.stringify({cards:cards(100),line:18.5,context:{round:4}})+')');await pump(tab);
  await saw(tab,2);
  assert.equal(asksR(tab,1),true);
});
test('boards wait until the book has told the last run, and are saved whatever it says',async()=>{
  const p=await connected(panel);await saw(p,1);await save(p,'liveRecord',{picks:[2,3]});
  // The odds shown (1.14.2) go along with each board and wait the same way.
  const q=await relaunch(p),asks=()=>q.messages.filter(m=>m.action==='ladder').map(m=>m.value.op),ops=()=>asks().filter(op=>op!=='odds');
  q.window.liveFrame(rows(cards(50),16.5),2,false);
  assert.deepEqual(ops(),['recent']);
  q.window.liveFrame(rows(cards(100),16.5),3,false);
  assert.deepEqual([ops(),stats(q).rungs],[['recent'],1]);
  assert.deepEqual(asks(),['recent']);
  await ready(q);
  assert.deepEqual(ops(),['sight','sight']);
  await pump(q);
  assert.deepEqual([asksR(q,1),stats(q).runs,stats(q).rungs],[true,2,3]);
  // A refusal, no answer or an answer that cannot be read.
  for(const reply of [{error:'The book is locked'},{},{run:{id:'x',updated:Date.now()},rungs:[{}]}]){
    const x=await relaunch(p);
    x.window.liveFrame(rows(cards(50),16.5),2,false);
    x.window.ladderReply(x.messages.find(m=>m.value?.op==='recent').token,reply);
    await pump(x);
    assert.match(x.live(),/Board saved · picks not logged/);
    assert.doesNotMatch(x.live(),/Continue previous run|Last run/);
  }
});
test('a board left in doubt is not marked passed by a later launch',async()=>{
  const misread=cards().map((c,i)=>i===3?{...c,pace:'Slow'}:c),wrong={round:1,line:16.5,cards:misread};
  const outcome=p=>python(p.file,{op:'lookup',board:wrong}).history.map(h=>h.outcome);
  for(const settled of [false,true]){
    const p=await connected(panel);
    scroll(p,misread,0,{top:true});await pump(p);
    await save(p,'liveRecord',{picks:[2,3]});
    p.el('clearLive').onclick();scroll(p,cards(),0,{top:true});await pump(p);
    assert.match(p.live(),/Differs from the board you recorded/);
    if(settled){p.el('clearLive').onclick();scroll(p,misread,0,{top:true});await pump(p);}
    const q=await relaunch(p);
    await saw(q,2);
    q.el('liveJoin').onclick();await pump(q);
    assert.deepEqual([stats(q).runs,outcome(q)],[1,[settled?'passed':'unknown']]);
    if(!settled){
      assert.match(q.live(),/Confirm R1 result/);
      await save(q,'liveConfirm1',{picks:[2,3],outcome:'passed'});
      assert.deepEqual(outcome(q),['passed']);
    }
  }
});

// 1.14.2: the game's own result and end screens.
const sql=(p,query,...args)=>JSON.parse(execFileSync('python3',['-I','-c',
  'import json,sqlite3,sys;db=sqlite3.connect(sys.argv[1]);db.row_factory=sqlite3.Row;'+
  'print(json.dumps([dict(r) for r in db.execute(sys.argv[2],json.loads(sys.argv[3]))]))',p.file,query,JSON.stringify(args)]));
const named=(names,shift=0)=>cards(shift).map((c,i)=>({...c,name:names[i]}));
const first=['Antawn Jamison','Richard Jefferson','Dwyane Wade','Russell Westbrook','Mikal Bridges','CJ McCollum',
  "De'Aaron Fox",'Gilbert Arenas','Jaren Jackson Jr.','Nikola Vučević'];
const second=['Brandon Ingram','Hassan Whiteside','Kevin Garnett','Shawn Marion','Anthony Edwards','Andre Iguodala',
  'Jalen Green','Tim Duncan','Karl Malone','Kawhi Leonard'];
test('screen names match one card or none',()=>{
  const p=panel(),list=named(first),match=n=>p.book.nameMatch(n,list)?.name??null;
  for(const [said,who] of [['Antawn Jamison','Antawn Jamison'],['Richard Jeffer...','Richard Jefferson'],['A. Jamison','Antawn Jamison'],
    ['C. McCollum','CJ McCollum'],['Westbrook','Russell Westbrook'],['Jackson Jr.','Jaren Jackson Jr.'],['J. Jackson Jr.','Jaren Jackson Jr.'],
    ['Jackson','Jaren Jackson Jr.'],['N. Vucevic','Nikola Vučević'],['N. Vučević','Nikola Vučević'],["De'Aaron Fox","De'Aaron Fox"],
    ['DeAaron Fox',"De'Aaron Fox"],['Dwyаne Wаde','Dwyane Wade'],['crifin',null],['Jr.',null],['Jo',null],['R. Jefferson','Richard Jefferson'],
    ['Wade','Dwyane Wade'],['Fox',"De'Aaron Fox"],['Ric...',null]])
    assert.equal(match(said),who,said);
  // Two cards with the same surname: the surname alone names neither.
  const twins=named(['Joe Johnson','Kevin Johnson',...first.slice(2)]);
  assert.equal(p.book.nameMatch('Johnson',twins),null);
  assert.equal(p.book.nameMatch('K. Johnson',twins).name,'Kevin Johnson');
});
async function played(p,rounds,lines=[16.5,17.5,19.5,21.5]){
  const boards=[named(first),named(second,50),named(first,100),named(second,150)];
  for(let n=1;n<=rounds;n++)await see(p,boards[n-1],lines[n-1],n,[]);
  return boards;
}
test('a loss: pick cards, See who won and the Game Over ladder all reach the book',async()=>{
  const p=panel();
  await ready(p);
  const [r1,r2]=await played(p,2);
  // R2's pick card, then See who won (two winners), then Game Over.
  p.book.screen({kind:'pick',name:'Hassan Whiteside',points:15,verdict:'missed',round:2,date:'2005-12-26',matchup:'WAS vs LAL',box:{min:'39'}});
  await pump(p);
  p.book.screen({kind:'winners',round:2,count:2,line:17.5,players:[{name:'Brandon Ingram',points:25,date:'2023-03-14'}]});
  await pump(p);
  p.book.screen({kind:'winners',round:2,count:2,line:17.5,players:[{name:'Brandon Ingram',points:25,date:'2023-03-14'},{name:'Kevin Garnett',points:22}]});
  await pump(p);
  const results=()=>Object.fromEntries(sql(p,"SELECT token,result,source FROM card_results WHERE source='screen'").map(r=>[r.token,r.result]));
  assert.equal(Object.keys(results()).length,10);
  assert.equal(results()[token(r2[1])],'missed');
  assert.equal(results()[token(r2[0])],'cleared');
  assert.deepEqual(sql(p,'SELECT round,outcome FROM run_rungs ORDER BY round').map(r=>r.outcome),['passed','lost']);
  p.book.gameOver();
  p.book.ladder([{round:1,names:['Westbrook','Wade']},{round:2,names:['H. Whiteside']}]);
  p.book.ended({screen:1,won:1,cashed:false,payout:0});
  await pump(p);
  const [run]=sql(p,'SELECT * FROM runs');
  assert.deepEqual([run.outcome,run.won,run.payout],['lost',1,0]);
  assert.deepEqual(JSON.parse(sql(p,'SELECT picks FROM run_rungs WHERE round=1')[0].picks).sort(),[token(r1[2]),token(r1[3])].sort());
  // Every message to the book went through, and none was refused.
  assert.equal(p.messages.length,0);
});
test('how many cleared, from the pick card: No other players cleared, and +N See who won on a miss',async()=>{
  // 1.14.4: a board where nobody else cleared has no list to open. Every other card missed.
  const p=panel();
  await ready(p);
  const [,r2]=await played(p,2);
  p.book.screen({kind:'pick',name:'Hassan Whiteside',points:15,verdict:'missed',round:2,others:0});
  await pump(p);
  const results=q=>Object.fromEntries(sql(q,"SELECT token,result FROM card_results WHERE source='screen'").map(r=>[r.token,r.result]));
  assert.equal(Object.keys(results(p)).length,10);
  assert.ok(Object.values(results(p)).every(r=>r==='missed'));
  assert.equal(sql(p,'SELECT winners FROM run_rungs WHERE round=2')[0].winners,0);
  assert.equal(results(p)[token(r2[1])],'missed');
  // "+2 See who won" on a miss: 5 cleared. The count is kept without the list,
  // and a list of exactly five with no header then marks the other cards missed.
  const q=panel();
  await ready(q);
  const [,b2]=await played(q,2);
  q.book.screen({kind:'pick',name:'Hassan Whiteside',points:15,verdict:'missed',round:2,winners:5});
  await pump(q);
  assert.equal(sql(q,'SELECT winners FROM run_rungs WHERE round=2')[0].winners,5);
  assert.deepEqual(Object.values(results(q)),['missed']);
  const five=['Brandon Ingram','Kevin Garnett','Shawn Marion','Anthony Edwards','Andre Iguodala'].map(name=>({name,points:25}));
  q.book.screen({kind:'winners',round:2,line:17.5,players:five.slice(0,3)});
  await pump(q);
  assert.equal(Object.keys(results(q)).length,4); // three read, nothing inferred yet
  q.book.screen({kind:'winners',round:2,line:17.5,players:five});
  await pump(q);
  assert.equal(Object.keys(results(q)).length,10);
  assert.equal(Object.values(results(q)).filter(r=>r==='cleared').length,5);
  assert.equal(results(q)[token(b2[1])],'missed');
  // On a WINNER card the +N count is not used; No other players cleared there means only the pick cleared.
  const w=panel();
  await ready(w);
  await played(w,2);
  w.book.screen({kind:'pick',name:'Brandon Ingram',points:25,verdict:'cleared',round:2,winners:5});
  await pump(w);
  assert.equal(sql(w,'SELECT winners FROM run_rungs WHERE round=2')[0].winners,null);
  w.book.screen({kind:'pick',name:'Brandon Ingram',points:25,verdict:'cleared',round:2,others:0});
  await pump(w);
  assert.equal(sql(w,'SELECT winners FROM run_rungs WHERE round=2')[0].winners,1);
  assert.equal(Object.values(results(w)).filter(r=>r==='cleared').length,1);
  assert.equal(Object.values(results(w)).filter(r=>r==='missed').length,9);
  for(const x of [p,q,w])assert.equal(x.messages.length,0);
});
test('a cash-out passes the rounds won and leaves the next board unplayed',async()=>{
  const p=panel();
  await ready(p);
  await played(p,4);
  p.book.gameOver();
  p.book.ended({screen:1,won:3,cashed:true,payout:27.5});
  await pump(p);
  assert.deepEqual(sql(p,'SELECT outcome FROM run_rungs ORDER BY round').map(r=>r.outcome),['passed','passed','passed','unknown']);
  assert.deepEqual(sql(p,'SELECT outcome,won,payout FROM runs'),[{outcome:'cashed',won:3,payout:27.5}]);
  // The ladder read after the count still fills in the picks.
  p.book.ladder([{round:3,names:['A. Jamison']},{round:2,names:['B. Ingram']}]);
  await pump(p);
  assert.deepEqual(sql(p,"SELECT round FROM run_rungs WHERE picks!='[]' ORDER BY round").map(r=>r.round),[2,3]);
});
test('a later game\'s end screen never settles an earlier run',async()=>{
  const p=panel();
  await ready(p);
  await played(p,2);
  const sent=[];
  const ask=p.messages.push.bind(p.messages);
  p.messages.push=(...m)=>{sent.push(...m.filter(x=>x.value?.op==='ended'));return ask(...m);};
  p.book.gameOver();
  p.book.ended({screen:1,won:1,cashed:false,payout:0});
  await pump(p);
  // The next game is never read as a whole board, then ends too.
  p.book.gameOver();
  p.book.ended({screen:2,won:3,cashed:true,payout:27.5});
  await pump(p);
  assert.equal(sent.length,1);
  assert.deepEqual(sql(p,'SELECT outcome,won FROM runs'),[{outcome:'lost',won:1}]);
  // The same screen counting up from $0 still turns the loss into a cash-out.
  p.book.ended({screen:1,won:1,cashed:true,payout:2});
  await pump(p);
  assert.deepEqual(sql(p,'SELECT outcome,won FROM runs'),[{outcome:'cashed',won:1}]);
});
test('an end screen never counted never takes a later game\'s result',async()=>{
  // Game A's Game Over is read but never counts; game B's boards are only
  // partly read, or Live breaks; then B's end screen counts.
  for(const between of [
    p=>{live(p);p.window.liveFrame(rows(cards(200).slice(0,4),16.5),1,false);},
    p=>p.book.interrupted()]){
    const p=panel();
    await ready(p);
    await played(p,2);
    p.book.gameOver();
    await pump(p);
    between(p);
    await pump(p);
    p.book.gameOver();
    p.book.ended({screen:1,won:3,cashed:true,payout:16.25});
    await pump(p);
    assert.deepEqual(sql(p,'SELECT outcome,won FROM runs'),[{outcome:'unknown',won:null}]);
  }
  // A's own reading, counted as Lens leaves the screen for B's first board, still settles A.
  const p=panel();
  await ready(p);
  await played(p,2);
  p.book.gameOver();
  live(p);p.window.liveFrame(rows(cards(200).slice(0,4),16.5),1,false);
  p.book.ended({screen:1,won:1,cashed:false,payout:0});
  await pump(p);
  assert.deepEqual(sql(p,'SELECT outcome,won FROM runs'),[{outcome:'lost',won:1}]);
});
test('a result screen that does not fit the board changes nothing',async()=>{
  const p=panel();
  await ready(p);
  await played(p,2);
  const before=sql(p,'SELECT COUNT(*) n FROM card_results')[0].n;
  for(const info of [
    {kind:'pick',name:'Hassan Whiteside',points:25,verdict:'missed',round:2}, // 25 is over 17.5
    {kind:'pick',name:'Somebody Else',points:10,verdict:'missed',round:2},
    {kind:'pick',name:'Hassan Whiteside',points:10,verdict:'missed',round:3}, // no R3 board
    {kind:'pick',name:'Hassan Whiteside',points:10,verdict:'missed',round:2,line:19.5},
    {kind:'winners',round:2,count:1,players:[{name:'Brandon Ingram',points:12}]}]){
    p.book.screen(info);
    await pump(p);
  }
  assert.equal(sql(p,'SELECT COUNT(*) n FROM card_results')[0].n,before);
  // A winners list with a name Lens cannot place marks no card missed.
  p.book.screen({kind:'winners',round:2,count:2,players:[{name:'Brandon Ingram',points:25},{name:'Bxqz Qwrt',points:30}]});
  await pump(p);
  assert.deepEqual(sql(p,"SELECT result FROM card_results WHERE source='screen'").map(r=>r.result),['cleared']);
});
test('the odds shown are kept with the board, once per change',async()=>{
  const p=panel();
  await ready(p);
  const [r1]=await played(p,1);
  const odds=r1.map((c,i)=>({card:c,typical:0.5+i/100,h:0.6,est:null,w:null,w_games:null,n:12,over:7,mark:i===9?'top':'',cushion:i-4.5}));
  const sent=()=>sql(p,'SELECT odds FROM rung_odds').map(r=>JSON.parse(r.odds));
  p.book.shown(odds,1,16.5,'Typical',0.33);await pump(p);
  p.book.shown(odds,1,16.5,'Typical',0.33);
  assert.equal(p.messages.length,0); // nothing new to send
  // A card scrolled out of view keeps its last rated reading.
  p.book.shown(odds.map((x,i)=>i===0?{card:x.card}:x),1,16.5,'Typical',0.33);
  assert.equal(p.messages.length,0);
  const [kept]=sent();
  assert.equal(kept.cards[token(r1[9])].mark,'top');
  assert.equal(kept.cards[token(r1[0])].typical,0.5);
  // The tie-break line (1.14.2) is kept beside each card's odds.
  assert.deepEqual(r1.map(c=>kept.cards[token(c)].cushion),[-4.5,-3.5,-2.5,-1.5,-0.5,0.5,1.5,2.5,3.5,4.5]);
  assert.equal(kept.both,0.33);
  // Another board's odds are never filed under this one.
  p.book.shown(odds,1,17.5,'Typical',0.33);
  assert.equal(p.messages.length,0);
});

// 1.14.4: run capture for the 1,000-run test.
test('ROUND N CLEARED: the ladder picks of the live run are cleared, never another run\'s',async()=>{
  const p=panel();
  await ready(p);
  const [r1,r2]=await played(p,2);
  // R2 cleared: R1's two surnames and R2's pick, as the screen prints them.
  p.book.cleared({round:2,ladder:[{round:1,names:['Wade','Westbrook']},{round:2,names:['H. Whiteside']},{round:3,names:['A. Jamison']}]});
  await pump(p);
  const picks=n=>JSON.parse(sql(p,'SELECT picks FROM run_rungs WHERE round=?',n)[0].picks).sort();
  assert.deepEqual(picks(1),[token(r1[2]),token(r1[3])].sort());
  assert.deepEqual(picks(2),[token(r2[1])]);
  assert.deepEqual(sql(p,'SELECT round,outcome FROM run_rungs ORDER BY round').map(r=>r.outcome),['passed','passed']);
  assert.deepEqual(sql(p,"SELECT result,detail FROM card_results WHERE source='screen'").map(r=>[r.result,JSON.parse(r.detail).from]),
    [['cleared','ladder'],['cleared','ladder'],['cleared','ladder']]);
  // A rung whose names fit fewer cards than it asks for, or another round's
  // screen, adds nothing.
  const q=panel();
  await ready(q);
  await played(q,2);
  q.book.cleared({round:2,ladder:[{round:1,names:['Wade']},{round:2,names:['Nobody Here']}]});
  q.book.cleared({round:3,ladder:[{round:1,names:['Wade','Westbrook']}]});
  await pump(q);
  assert.equal(sql(q,"SELECT COUNT(*) n FROM run_rungs WHERE picks!='[]'")[0].n,0);
});
test('free play: the end screen\'s multiplier is the payout, and must be the rung\'s',async()=>{
  const p=panel();
  await ready(p);
  await played(p,3);
  p.book.gameOver();
  p.book.ended({screen:1,won:2,cashed:true,payout:2,free:true});
  await pump(p);
  assert.deepEqual(sql(p,'SELECT outcome,won,payout,free FROM runs'),[{outcome:'cashed',won:2,payout:2,free:1}]);
  // 1.25X is what R1 pays, not R2: refused.
  const q=panel();
  await ready(q);
  await played(q,3);
  q.book.gameOver();
  q.book.ended({screen:1,won:2,cashed:true,payout:1.25,free:true});
  await pump(q);
  assert.deepEqual(sql(q,'SELECT outcome,won,free FROM runs'),[{outcome:'unknown',won:null,free:null}]);
});
test('a round or two Lens never read keeps the run whole, but not after a loss or a long gap',async()=>{
  const boards=[named(first),named(second,50),named(first,100),named(second,150),named(first,200)];
  // R1, R2, then R4: one run, R3 never read, R1 and R2 passed.
  const p=panel();
  await ready(p);
  await see(p,boards[0],16.5,1,[]);
  await see(p,boards[1],17.5,2,[]);
  await see(p,boards[3],21.5,4,[]);
  assert.deepEqual(sql(p,'SELECT run,round,outcome FROM run_rungs ORDER BY round').map(r=>[r.round,r.outcome]),[[1,'passed'],[2,'passed'],[4,'unknown']]);
  assert.equal(new Set(sql(p,'SELECT run FROM run_rungs').map(r=>r.run)).size,1);
  // A MISSED pick card lost R2: the next game's R3 (its start unread) is a new run.
  const q=panel();
  await ready(q);
  await see(q,boards[0],16.5,1,[]);
  await see(q,boards[1],17.5,2,[]);
  q.book.screen({kind:'pick',name:'Hassan Whiteside',points:15,verdict:'missed',round:2});
  await pump(q);
  await see(q,boards[2],19.5,3,[]);
  assert.equal(new Set(sql(q,'SELECT run FROM run_rungs').map(r=>r.run)).size,2);
  // Capture audit L1: a MISSED card whose name was misread, or only See who won,
  // for R1: the next game's R3 is a new run and R1 is never marked passed.
  for(const shown of [{kind:'pick',name:'Blake Grittin',points:12,verdict:'missed',round:1},
    {kind:'winners',round:1,count:3,players:[{name:'Nobody Read',points:25}]}]){
    const m=panel();
    await ready(m);
    await see(m,boards[0],16.5,1,[]);
    m.book.screen(shown);
    await pump(m);
    await see(m,boards[2],19.5,3,[]);
    assert.equal(new Set(sql(m,'SELECT run FROM run_rungs').map(r=>r.run)).size,2,shown.kind);
    assert.deepEqual(sql(m,"SELECT round FROM run_rungs WHERE outcome='passed'"),[],shown.kind);
  }
  // A WINNER card for R2 keeps the gap rule: R4 still joins.
  const v=panel();
  await ready(v);
  await see(v,boards[0],16.5,1,[]);
  await see(v,boards[1],17.5,2,[]);
  v.book.screen({kind:'pick',name:'Blake Griffin',points:30,verdict:'cleared',round:2});
  await pump(v);
  await see(v,boards[3],21.5,4,[]);
  assert.equal(new Set(sql(v,'SELECT run FROM run_rungs').map(r=>r.run)).size,1);
  // R4 more than a minute after R2: a new run, as in 1.14.3.
  const s=panel();
  await ready(s);
  await see(s,boards[0],16.5,1,[]);
  await see(s,boards[1],17.5,2,[]);
  s.run('{const now=Date.now();Date.now=()=>now+61000;}');
  await see(s,boards[3],21.5,4,[]);
  assert.equal(new Set(sql(s,'SELECT run FROM run_rungs').map(r=>r.run)).size,2);
  // Four rounds ahead is never the same run.
  const t=panel();
  await ready(t);
  await see(t,boards[0],16.5,1,[]);
  await see(t,boards[4],23.5,5,[]);
  assert.equal(new Set(sql(t,'SELECT run FROM run_rungs').map(r=>r.run)).size,2);
});

// 1.14.5: a round that ends before all ten of its cards are read at once.
// Through the real liveFrame handler: the panel sends every card read so far.
const partials=p=>sql(p,"SELECT r.round, r.partial, (SELECT COUNT(*) FROM rung_cards c WHERE c.key=r.key) cards FROM rungs r ORDER BY r.round, r.partial");
const frame=(p,list,line,round,picks,first=0)=>p.window.liveFrame(rows(list,line,first),round,false,{picks});
const begin=async()=>{const p=panel();await ready(p);live(p);return p;};
test('a round that ends with some cards unread is saved, marked partial, with its result',async()=>{
  const p=await begin(),r1=cards();
  frame(p,r1.slice(0,2),16.5,1,[2],0);frame(p,r1.slice(2,6),16.5,1,[2],2);await pump(p);
  assert.equal(stats(p).rungs,0); // nothing yet: the board may still be read whole
  p.book.screen({kind:'pick',name:'Player 3',points:12,verdict:'missed',round:1,line:16.5});
  await pump(p);
  assert.deepEqual(partials(p),[{round:1,partial:1,cards:6}]);
  assert.deepEqual(sql(p,'SELECT outcome,picks FROM run_rungs').map(r=>[r.outcome,JSON.parse(r.picks)]),[['lost',[token(r1[2])]]]);
  // Game Over: the ladder names the other pick, whose card was never read.
  p.book.gameOver();
  p.book.ladder([{round:1,names:['Player 3','Kobe Bryant']}]);
  p.book.ended({screen:1,won:0,cashed:false,payout:0});
  await pump(p);
  assert.deepEqual(sql(p,'SELECT outcome,won FROM runs'),[{outcome:'lost',won:0}]);
  assert.deepEqual(JSON.parse(sql(p,'SELECT unplaced FROM run_rungs')[0].unplaced).map(u=>u.name),['Kobe Bryant']);
  assert.equal(p.messages.length,0);
  // The same cards in another game teach that game nothing.
  const again=python(p.file,{op:'lookup',board:{round:1,line:16.5,cards:r1.slice(0,6),partial:true,ordered:null},run:{id:'other'}});
  assert.deepEqual([again.answer,again.avoid,again.earlier],[[],[],0]);
});
test('a pick whose card was never read keeps its name and result',async()=>{
  const r2=cards(50);
  const start=async()=>{
    const p=await begin();
    frame(p,cards(),16.5,1,[2]);await pump(p);
    results(p);
    frame(p,r2.slice(0,4),17.5,2,[1]);await pump(p);
    return p;
  };
  const p=await start();
  p.book.screen({kind:'pick',name:'Kobe Bryant',points:25,verdict:'cleared',round:2});
  await pump(p);
  const row=sql(p,'SELECT outcome,picks,unplaced FROM run_rungs WHERE round=2')[0];
  assert.deepEqual([row.outcome,JSON.parse(row.picks),JSON.parse(row.unplaced).map(u=>[u.name,u.result,u.points])],
    ['passed',[],[['Kobe Bryant','cleared',25]]]);
  assert.equal(stats(p).runs,1);
  // ROUND 2 CLEARED names him again: nothing changes.
  p.book.cleared({round:2,ladder:[{round:1,names:['Player 1','Player 2']},{round:2,names:['K. Bryant']}]});
  await pump(p);
  assert.equal(JSON.parse(sql(p,'SELECT unplaced FROM run_rungs WHERE round=2')[0].unplaced).length,1);
  // A name that fits a card read is that card, never a pick not read.
  const q=await start();
  q.book.screen({kind:'pick',name:'Player 52',points:12,verdict:'missed',round:2});
  await pump(q);
  const lost=sql(q,'SELECT outcome,picks,unplaced FROM run_rungs WHERE round=2')[0];
  assert.deepEqual([lost.outcome,JSON.parse(lost.picks),lost.unplaced],['lost',[token(r2[1])],null]);
  // ROUND 2 CLEARED with a pick not read, when no pick card was read.
  const c=await start();
  c.book.cleared({round:2,ladder:[{round:2,names:['K. Bryant']}]});
  await pump(c);
  const won=sql(c,'SELECT outcome,unplaced FROM run_rungs WHERE round=2')[0];
  assert.deepEqual([won.outcome,JSON.parse(won.unplaced).map(u=>[u.name,u.result])],['passed',[['K. Bryant','cleared']]]);
});
test('the next round saves a partly read board; its whole board replaces the cards read so far',async()=>{
  const r1=cards(),r2=cards(50);
  const p=await begin();
  frame(p,r1.slice(0,6),16.5,1,[2]);await pump(p);
  frame(p,r2,17.5,2,[1]);await pump(p);
  assert.deepEqual(partials(p).map(r=>[r.round,r.partial,r.cards]),[[1,1,6],[2,null,10]]);
  assert.deepEqual(sql(p,'SELECT round,outcome FROM run_rungs ORDER BY round').map(r=>r.outcome),['passed','unknown']);
  assert.equal(stats(p).runs,1);
  // Read whole after all: only the whole board is kept.
  const q=await begin();
  frame(q,r1.slice(0,6),16.5,1,[2]);frame(q,r1.slice(6),16.5,1,[2],6);await pump(q);
  q.book.screen({kind:'pick',name:'Player 3',points:12,verdict:'missed',round:1});
  await pump(q);
  assert.deepEqual(partials(q),[{round:1,partial:null,cards:10}]);
  // A frame of another round between (most likely misread) saves nothing.
  const m=await begin();
  for(const [i,list] of [r1,r2,cards(100)].entries()){frame(m,list,16.5+i,i+1,[i?1:2]);await pump(m);}
  frame(m,cards(50).slice(0,2),18.5,1,[2]);
  frame(m,cards(100).slice(0,4),18.5,3,[1]);await pump(m);
  m.book.screen({kind:'pick',name:'Player 101',points:30,verdict:'cleared',round:3});
  await pump(m);
  assert.deepEqual([stats(m).runs,partials(m).filter(r=>r.partial).length],[1,0]);
});
test('a frame that reads another line keeps the cards, so the board is read whole',async()=>{
  // Dec 20, 4:16 PM: frames of a Line 18.5 board read "Line to beat 10.5".
  const p=await begin(),list=cards();
  frame(p,list.slice(0,4),18.5,1,[2],0);frame(p,list.slice(4,8),18.5,1,[2],4);
  frame(p,list.slice(6,8),10.5,1,[2],6);
  assert.match(p.el('liveTitle').textContent,/Line changed · last read at Line 18\.5/);
  frame(p,list.slice(8),18.5,1,[2],8);await pump(p);
  assert.deepEqual(partials(p),[{round:1,partial:null,cards:10}]);
  // Short-board audit A (S3): the board's own players on another line are a
  // misread however many frames it lasts, once its line was read on more.
  for(let i=0;i<5;i++)frame(p,list.slice(0,5),18.5,1,[2]);
  for(let i=0;i<6;i++){
    frame(p,list.slice(0,2),10.5,1,[2]);
    assert.match(p.el('liveTitle').textContent,/Line changed · last read at Line 18\.5/,'misread frame '+i);
  }
  // S4: other players than the ten read, on another line: the next board at once.
  frame(p,cards(50).slice(0,2),13.5,1,[2]);await pump(p);
  assert.match(p.el('liveTitle').textContent,/Line 13\.5/);
  assert.doesNotMatch(p.el('liveTitle').textContent,/Line changed/);
  // A board whose first frame read the wrong line: the right line, on more
  // frames than that one, takes over with the same players.
  const q=await begin();
  frame(q,list.slice(0,2),10.5,1,[2]);
  frame(q,list.slice(0,4),18.5,1,[2]);
  assert.match(q.el('liveTitle').textContent,/Line changed · last read at Line 10\.5/);
  frame(q,list.slice(0,4),18.5,1,[2]);
  assert.match(q.el('liveTitle').textContent,/Line 18\.5/);
  assert.doesNotMatch(q.el('liveTitle').textContent,/Line changed/);
  // Two cards read, one other player on another line: not proven, so 2 frames.
  const few=await begin();
  frame(few,list.slice(0,2),18.5,1,[2]);
  frame(few,cards(50).slice(0,1),13.5,1,[2]);
  assert.match(few.el('liveTitle').textContent,/Line changed/);
  frame(few,cards(50).slice(0,1),13.5,1,[2]);
  assert.doesNotMatch(few.el('liveTitle').textContent,/Line changed/);
});
test('a partly read board read again after a result screen is one board (short-board audit A, S1)',async()=>{
  const r1=cards(),r2=cards(50),r3=cards(100);
  // R1 partial, a results screen saves it, the same board again, then MISSED.
  const p=await begin();
  frame(p,r1.slice(0,4),16.5,1,[2]);await pump(p);
  results(p);await pump(p);
  assert.deepEqual(partials(p),[{round:1,partial:1,cards:4}]);
  frame(p,r1.slice(2,7),16.5,1,[2],2);await pump(p);
  p.book.screen({kind:'pick',name:'Player 3',points:12,verdict:'missed',round:1,line:16.5});await pump(p);
  assert.equal(stats(p).runs,1);
  assert.deepEqual(partials(p),[{round:1,partial:1,cards:7}]);
  assert.deepEqual(sql(p,'SELECT round,outcome FROM run_rungs').map(r=>[r.round,r.outcome]),[[1,'lost']]);
  // R2 partial, a results screen, R2 again, WINNER, then R3: one run, R2 passed.
  const q=await begin();
  frame(q,r1,16.5,1,[2]);await pump(q);
  winner(q,r1,16.5,1,[0,1]);await pump(q);
  results(q);
  frame(q,r2.slice(0,3),17.5,2,[1]);await pump(q);
  results(q);await pump(q);
  frame(q,r2.slice(3,6),17.5,2,[1],3);await pump(q);
  q.book.screen({kind:'pick',name:'Player 55',points:25,verdict:'cleared',round:2,line:17.5});await pump(q);
  results(q);
  frame(q,r3,18.5,3,[1]);await pump(q);
  assert.equal(stats(q).runs,1);
  assert.deepEqual(sql(q,'SELECT round,outcome FROM run_rungs ORDER BY round').map(r=>[r.round,r.outcome]),[[1,'passed'],[2,'passed'],[3,'unknown']]);
  assert.deepEqual(partials(q).map(r=>[r.round,r.partial,r.cards]),[[1,null,10],[2,1,6],[3,null,10]]);
  // S1b (recheck): saved partial at a results screen, then read whole: one run,
  // the whole board in place of the partial, on R1 and on R2.
  const w1=await begin();
  frame(w1,r1.slice(0,6),16.5,1,[2]);await pump(w1);
  results(w1);await pump(w1);
  frame(w1,r1.slice(0,5),16.5,1,[2]);frame(w1,r1.slice(5),16.5,1,[2],5);await pump(w1);
  results(w1);
  frame(w1,r2,17.5,2,[1]);await pump(w1);
  assert.equal(stats(w1).runs,1);
  assert.deepEqual(partials(w1).map(r=>[r.round,r.partial,r.cards]),[[1,null,10],[2,null,10]]);
  assert.deepEqual(sql(w1,'SELECT round,outcome FROM run_rungs ORDER BY round').map(r=>[r.round,r.outcome]),[[1,'passed'],[2,'unknown']]);
  const w2=await begin();
  frame(w2,r1,16.5,1,[2]);await pump(w2);
  results(w2);
  frame(w2,r2.slice(0,6),17.5,2,[1]);await pump(w2);
  results(w2);await pump(w2);
  frame(w2,r2.slice(0,5),17.5,2,[1]);frame(w2,r2.slice(5),17.5,2,[1],5);await pump(w2);
  w2.book.screen({kind:'pick',name:'Player 55',points:25,verdict:'cleared',round:2,line:17.5});await pump(w2);
  results(w2);
  frame(w2,r3,18.5,3,[1]);await pump(w2);
  assert.equal(stats(w2).runs,1);
  assert.deepEqual(sql(w2,'SELECT round,outcome FROM run_rungs ORDER BY round').map(r=>[r.round,r.outcome]),[[1,'passed'],[2,'passed'],[3,'unknown']]);
  assert.deepEqual(partials(w2).map(r=>[r.round,r.partial,r.cards]),[[1,null,10],[2,null,10],[3,null,10]]);
  // A new game's R1 on the same line after results, other players: a new run, as before.
  const n=await begin();
  frame(n,r1.slice(0,4),16.5,1,[2]);await pump(n);
  results(n);await pump(n);
  frame(n,r3.slice(0,4),16.5,1,[2]);await pump(n);
  results(n);await pump(n);
  assert.equal(stats(n).runs,2);
});
test('a stray card never replaces or splits a whole board (short-board audit A, S2)',async()=>{
  const r1=cards(),r2=cards(50),stray=cards(100)[9]; // another real player
  for(const real of [8,5]){
    const p=await begin();
    frame(p,r1,16.5,1,[2]);await pump(p);
    assert.deepEqual(partials(p),[{round:1,partial:null,cards:10}]);
    blank(p); // the panel clears (one frame without a header)
    frame(p,[...r1.slice(0,real),stray],16.5,1,[2]);await pump(p);
    frame(p,r2,17.5,2,[1]);await pump(p);
    assert.equal(stats(p).runs,1,real+' real cards');
    assert.deepEqual(partials(p).map(r=>[r.round,r.partial,r.cards]),[[1,null,10],[2,null,10]],real+' real cards');
    assert.deepEqual(sql(p,'SELECT round,outcome FROM run_rungs ORDER BY round').map(r=>[r.round,r.outcome]),[[1,'passed'],[2,'unknown']]);
  }
});
