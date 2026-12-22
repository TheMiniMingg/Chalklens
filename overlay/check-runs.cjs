// Offline production scripts in a VM. Only synthetic game data, DOM stubs
// and a Map. No WebKit, real History, permissions, native UI or screen access.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const L=require('./ladder.cjs'),clock=require('./check-clock.cjs');
const read=name=>fs.readFileSync(__dirname+'/'+name,'utf8');
// A Runs button's visible words: its text plus the W/L span.
const words=e=>e.innerHTML.replace(/<[^>]*>/g,'');
function panel(values=new Map(),history=null){
  const elements={},messages=[],classes=new Set(),writes=[];
  const el=id=>elements[id]??={
    id,textContent:'',innerHTML:'',disabled:false,checked:false,lastChild:{},value:'',
    classList:{remove(){},toggle(){}},add(){},setAttribute(k,v){this[k]=v;},
    toggleAttribute(k,v){this[k]=v;},querySelectorAll(){return [];},
    focus(){document.activeElement=this;},showModal(){this.open=true;},close(){this.open=false;}
  };
  const document={getElementById:id=>['runLog','liveCalculation'].includes(id)&&
    !el('sheet').innerHTML.includes('id="'+id+'"')?null:el(id),body:{classList:{
    add:(...k)=>k.forEach(i=>classes.add(i)),remove:k=>classes.delete(k),
    contains:k=>classes.has(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)}}};
  const localStorage={get length(){return values.size},key:i=>[...values.keys()][i],getItem:k=>values.get(k),
    setItem(k,v){values.set(k,v);writes.push(k);},removeItem(k){values.delete(k);writes.push(k);}};
  const window={webkit:{messageHandlers:{lens:{postMessage:m=>messages.push(structuredClone(m))}}},
    localStorage,addEventListener(){},...(history?{lensHistory:history}:{})};
  el('sample').value='rs';
  el('data').textContent=JSON.stringify({roster:[{name:'Test Alpha',id:1,era:2020,
    games:[['2021-02-12','AA','BB','H',13,1700,98,110,'Med','Avg','Med','RS',2021,1,1,1]]}],
    boards:{},candidates:[],thresholds:{2020:{pace_med:98.4,pace_fast:103.5,def_avg:108,def_weak:112,min_med:29,min_high:35}},nbaDefense:{2021:{BB:110}}});
  el('evaluations').textContent=JSON.stringify({boards:[],model:'synthetic',data:'synthetic',archive:'synthetic'});
  const ctx=vm.createContext({document,window,Option:class{},...clock()});
  for(const f of ['model.cjs','ladder.cjs','realistic.cjs','journal.cjs','panel.js','scenario.js','review.js','runs.js'])
    vm.runInContext(read(f),ctx,{filename:f});
  window.configureLens('1.14.0',true,true);
  return {window,el,messages,writes,run:code=>vm.runInContext(code,ctx)};
}
const row=(round,outcome='unknown',basis='result')=>({round,outcome,basis});
const example={rows:[row(3,'lost'),row(7,'cashed')],mode:'ended',revision:2};
test('bare R1 matches labelled headers, ambiguous suffixes and changed terms stay blocked',()=>{
  const {run,el}=panel();
  for(const [text,picks,next,remaining] of require('./r1-cases.json')){
    const c=L.context(text);
    assert.deepEqual(c.terms.picks,picks,text);
    assert.deepEqual(c.terms.next.sort(),next,text);
    assert.deepEqual(c.terms.remaining||[],remaining,text);
    const clean=picks.length===1&&picks[0]===2&&next.length===1&&next[0]===1.25;
    assert.equal(c.changed,!clean,text);
    if(!clean)assert.ok(!L.termsOK(c.round,c.terms)||L.pickIssue(c.round,picks));
    if(c.round!==1)continue;
    const terms=JSON.stringify(c.terms);
    for(const live of [true,false]){
      run(`liveRound=1;roundControl.value='1';boardTerms=${terms};
        livePicks=boardPicks=Ladder.mergePicks([],boardTerms);
        $('livePlan').value=$('plan').value=Ladder.termsOK(1,boardTerms)?'guide':'other';
        showScenario(${live},{metric:'H',best:1,rated:10},[])`);
      const message=el(live?'liveStep':'step').textContent;
      assert.equal(message.startsWith('No cash yet'),clean,text+' / '+message);
      assert.doesNotMatch(message,/Favors|Break-even|Assessed only|top (H|Est|Typical) /);
    }
  }
  const good=L.context('Round 1 1.25X Make 2 picks');
  for(const extra of ['+ 1','or 1','if tied','Pick 1']){
    const bad=L.context('Round 1 1.25X Make 2 picks '+extra);
    for(const group of [[good,bad],[bad,good]]){
      const joined=L.batchContext(group);
      assert.ok(joined.changed&&L.pickIssue(1,L.mergePicks([],joined.terms)));
    }
  }
  for(const [text,expected] of require('./pick-cases.json')){
    assert.deepEqual(L.context('Round 2 CASH OUT 1.25X Next payout 2X '+text+' Line 22.5').terms.picks,expected,text);
  }
});
test('launch count, numbered outcomes, live controls, gaps and last offer are distinct',()=>{
  const {window:w,el,messages}=panel();
  w.sessionRuns(example,false,null);
  for(const id of ['homeRuns','liveRuns','boardRuns']){
    assert.equal(words(el(id)),'WR 50% · 1W 1L');
    assert.match(el(id)['aria-label'],/^2 runs this launch, win rate 50 percent, 1 won or cashed out, 1 lost$/);
    assert.equal(el(id)['aria-haspopup'],'dialog');
    el(id).onclick();
    assert.match(el('runLog').innerHTML,/Run 1.*R3.*Lost.*Run 2.*R7.*Cashed out/);
    el('sheet').close();
  }
  w.overlayStatus('Connected');el('liveRuns').onclick();
  w.invalidateLive(4);w.liveFrame([],0,true,{},4);
  assert.ok(el('sheet').open);
  w.sessionRuns({revision:3,rows:[{...row(null,'cashed'),lastRound:8,lastBasis:'offer',partial:true}],
    mode:'review',pending:row(2,'unknown','offer'),reason:'Interrupted'},true,null);
  assert.match(el('runLog').innerHTML,/Not counted.*R2 offered.*Same as Run 1.*Round unknown.*Cashed out.*Partial.*Last offer R8/);
  w.sessionRuns(example,false,null);
  assert.equal(words(el('homeRuns')),'WR 100% · Check');
  el('linkRun').onclick();el('linkRun').onclick();
  assert.deepEqual(messages,[{action:'runs',op:'link',index:0,revision:3}]);
});
test('manual edits, conflict response, removal confirmation and follow controls',()=>{
  const {window:w,el,messages}=panel();
  w.sessionRuns({revision:0,rows:[],mode:'ready'},false,null);
  el('homeRuns').onclick();el('addRun').onclick();
  assert.equal(el('runRound').value,'0');
  el('runRound').value='7';el('runFollow').checked=true;
  el('runOutcome').value='cashed';el('runOutcome').onchange();
  assert.ok(el('followLabel').hidden&&!el('runFollow').checked);
  el('saveRun').onclick();
  assert.deepEqual(messages.pop(),{action:'runs',op:'add',index:-1,round:7,outcome:'cashed',follow:false,revision:0});
  w.sessionRuns(example,false,true);
  el('runEdit0').onclick();el('runOutcome').value='unknown';el('runOutcome').onchange();
  assert.ok(el('followLabel').hidden);
  el('saveRun').onclick();
  assert.equal(messages.pop().op,'edit');
  w.sessionRuns(example,false,false);
  assert.match(el('runLog').innerHTML,/try your edit/);
  el('runEdit1').onclick();el('removeRun').onclick();
  assert.equal(messages.length,0);
  el('removeRun').onclick();assert.equal(messages.pop().op,'remove');
  w.sessionRuns({revision:3,rows:[row(8,'unknown','offer')],mode:'tracking'},false,true);
  el('runEdit0').onclick();
  assert.equal(el('runRound').value,'0');
  w.sessionRuns({revision:4,rows:[row(8,'lost')],mode:'ended'},false,null);
  assert.match(el('runLog').innerHTML,/try your edit/);
});
test('actual journal survives panel reconstruction and fresh launch without a run key',()=>{
  const storage=new Map(),p=panel(storage);
  p.run(`recordBoard(newGroup(),'Board',[{pid:1,name:'Test Alpha',era:2020,pace:'Med',defense:'Avg',minutes:'Med'}],11.5,'rs')`);
  assert.equal(storage.size,1);
  const original=[...storage.entries()];
  assert.match(original[0][0],/^chalk\.lens\.evaluation\.1\./);
  assert.equal(JSON.parse(original[0][1]).version,'1.14.5');
  for(const state of [example,example,{revision:0,rows:[],mode:'ready'}]){
    const {window:w,el,writes,run}=panel(storage);
    w.sessionRuns(state,false,null);
    el('boardRuns').onclick();el('addRun').onclick();el('cancelRun').onclick();
    assert.equal(run('journal.records.length'),1);
    assert.equal(words(el('boardRuns')),state.rows.length?'WR 50% · 1W 1L':'Runs 0');
    assert.deepEqual(writes,[]);
    assert.deepEqual([...storage.entries()],original);
  }
});
test('real import and live handlers show the R1 entry and retain a conflict across later clean frames',()=>{
  const header='Round 1 1.25X Make 2 picks',suffix='\nLine to beat 11.5\nTest Alpha 2020-2025 Med Med Med';
  const manual=panel(),live=panel();
  manual.el('dashboard').onclick();
  live.window.overlayStatus('Connected');
  const cards=[{card:{name:'Test Alpha',pid:1,era:2020,pace:'Med',defense:'Avg',minutes:'Med'},
    n:1,over:1,rate:1,estimate:null,line:11.5}];
  for(const t of [header,header+' or 1',header]){
    manual.window.lensResult({text:t+suffix});
    live.window.liveFrame(cards,1,false,L.context(t).terms);
    for(const [p,id] of [[manual,'step'],[live,'liveStep']]){
      const message=p.el(id).textContent;
      if(!p.seen)assert.match(message,/No cash yet/,message);
      else assert.match(message,/reset.*no comparison/i,message);
      p.seen=true;
    }
  }
  live.window.invalidateLive(2);
  live.window.liveFrame(cards,1,false,L.context(header).terms,1);
  assert.ok(live.el('liveScenario').hidden);
  assert.ok(![...manual.messages,...live.messages].some(m=>m.action==='runs'));
});
test('win rate adds earlier launches, leaves open and reset rows out and asks twice before a reset',()=>{
  const {window:w,el,messages,run}=panel();
  w.sessionRuns({revision:0,rows:[],mode:'ready'},false,null);
  assert.equal(words(el('homeRuns')),'Runs 0');
  w.sessionRuns({revision:0,rows:[],mode:'ready',pending:row(1,'unknown','offer')},false,null,{won:3,lost:1,since:Date.UTC(2026,11,19,12),saved:true});
  assert.equal(words(el('liveRuns')),'WR 75% · 3W 1L');
  assert.match(el('liveRuns')['aria-label'],/uncounted reading$/);
  const rows=[{...row(3,'lost'),won:2},{...row(8,'cashed'),won:8},{...row(2,'lost'),excluded:true},row(5,'unknown','offer')];
  w.sessionRuns({revision:1,rows,mode:'tracking'},false,null);
  // 3+1 won, 1+1 lost: the reset row and the open run stay out.
  assert.equal(words(el('homeRuns')),'WR 67% · 4W 2L');
  el('homeRuns').onclick();
  const html=el('runLog').innerHTML;
  assert.match(html,/<b id="recordRate">67%<\/b> win rate<\/p><p class="recordCounts"><span class="won">4 won or cashed out<\/span> · <span class="lost">2 lost<\/span>/);
  assert.match(html,/All launches since Dec 19\. This launch: 1 won · 1 lost · 1 run open, not counted/);
  assert.match(html,/R3<\/strong> · Lost.*Game summary 2 of 8 won.*R8<\/strong> · Won all 8.*R2<\/strong> · Lost.*Before reset/);
  assert.doesNotMatch(html,/could not save/);
  el('resetRecord').onclick();
  assert.equal(messages.length,0);
  // Keep comes first in a right-to-left row, in the spot the first click hit, and has focus.
  assert.match(el('runLog').innerHTML,/<div class="runActions confirming"><button class="link" id="keepRecord">Keep<\/button><button class="link danger" id="resetRecord">Reset to 0 won · 0 lost<\/button>/);
  assert.equal(run('document.activeElement'),el('keepRecord'));
  assert.match(read('panel.css'),/\.runActions\.confirming\{flex-direction:row-reverse;justify-content:flex-start\}/);
  el('keepRecord').onclick();
  assert.match(el('runLog').innerHTML,/Reset record…/);
  el('resetRecord').onclick();el('resetRecord').onclick();el('resetRecord').onclick();
  assert.deepEqual(messages,[{action:'runs',op:'reset',index:-1,revision:1}]);
  const after=rows.map(r=>r.outcome==='unknown'?r:{...r,excluded:true});
  w.sessionRuns({revision:2,rows:after,mode:'tracking'},false,true,{won:0,lost:0,since:Date.UTC(2026,11,20,12),saved:true});
  assert.equal(words(el('homeRuns')),'Runs 4');
  assert.match(el('runLog').innerHTML,/–<\/b> win rate.*0 won or cashed out.*0 lost.*since Dec 20/);
  w.sessionRuns({revision:3,rows:[...after,{...row(1,'lost'),won:0}],mode:'ended'},false,null,{won:0,lost:0,since:null,saved:false});
  assert.equal(words(el('homeRuns')),'WR 0% · 0W 1L');
  assert.match(el('runLog').innerHTML,/could not save the record/);
  // The W/L counts sit in their own span, which a narrow window hides.
  assert.match(read('panel.css'),/max-width:350px\)\{[^}]*\}#launcher #liveTools #liveRuns \.wl\{display:none\}/);
  assert.equal(el('liveRuns').innerHTML,'WR 0%<span class="wl"> · 0W 1L</span>');
  // One loss in 200 still shows 99%, one win in 200 shows 1%, and an
  // older start date carries its year.
  w.sessionRuns({revision:4,rows:[],mode:'ready'},false,null,{won:199,lost:1,since:Date.UTC(2025,11,19,12),saved:true});
  assert.equal(words(el('homeRuns')),'WR 99% · 199W 1L');
  assert.match(el('runLog').innerHTML,/since Dec 19, 2025\./);
  w.sessionRuns({revision:5,rows:[],mode:'ready'},false,null,{won:1,lost:199,since:null,saved:true});
  assert.equal(words(el('homeRuns')),'WR 1% · 1W 199L');
  w.sessionRuns({revision:6,rows:[],mode:'ready'},false,null,{won:7,lost:0,since:null,saved:true});
  assert.equal(words(el('homeRuns')),'WR 100% · 7W 0L');
  w.sessionRuns({revision:7,rows:[],mode:'review'},false,null,{won:7,lost:0,since:null,saved:true});
  assert.equal(el('homeRuns').innerHTML,'WR 100% · Check');
  // Leaving the sheet for Add run disarms the reset.
  el('resetRecord').onclick();
  assert.match(el('runLog').innerHTML,/Reset to 0 won/);
  el('addRun').onclick();el('cancelRun').onclick();
  assert.match(el('runLog').innerHTML,/Reset record…/);
  el('resetRecord').onclick();el('addRun').onclick();el('cancelRun').onclick();el('resetRecord').onclick();
  assert.equal(messages.filter(m=>m.op==='reset').length,1);
});
test('Picks by player shows each player and era from the ladder book, and how ties were broken',async()=>{
  const {window:w,el}=panel();
  w.sessionRuns(example,false,null);
  const reply={rungs:3,rungs_with_odds:3,below_top:1,players:[
    {pid:203,era:2020,name:'LeBron <James>',boards:2,picked:2,passed:1,failed:1,open:0,skipped:0,skipped_cleared:0,skipped_missed:0,typical:70},
    {pid:204,era:2005,name:'Fox',boards:2,picked:0,passed:0,failed:0,open:0,skipped:2,skipped_cleared:1,skipped_missed:0,typical:null}],
    tie_breaks:{boards:1,star:0,star_shown:1,higher_h:0,h_differs:1,higher_ppg:0,ppg_differs:1,higher_cushion:0,cushion_differs:1,left:1,passed:0,failed:1},
    ties:[{round:2,tied:true,top:67,need:1,cards:[{name:'P5',era:2015,slot:5,ppg:12,typical:67,h:60,star:false,cushion:1.5,picked:true,result:'missed'},
      {name:'P6',era:2005,slot:6,ppg:14,typical:67,h:75,star:true,cushion:3,picked:false,result:'cleared'},
      {name:'P7',era:2010,slot:7,ppg:null,typical:67,h:58,star:false,cushion:null,picked:false,result:null}]}]};
  let asked=0;
  w.Book={players:()=>{asked++;return Promise.resolve(reply);}};
  el('boardRuns').onclick();
  el('playerLog').onclick();
  await new Promise(r=>setImmediate(r));
  const html=el('runLog').innerHTML;
  assert.equal(asked,1);
  assert.equal(el('sheetTitle').textContent,'Picks by player');
  assert.match(html,/LeBron &lt;James&gt; <small>2020–2025<\/small><\/td><td>2<\/td><td>1 of 2 · 50%<\/td><td>2<\/td><td>0<\/td>/);
  assert.doesNotMatch(html,/<td>Fox/); // never picked: counted below the table
  assert.match(html,/1 other player was on your boards but never picked; they cleared 1 time when you passed them over/);
  assert.match(html,/You took the starred card 0 of 1, the higher H 0 of 1, the higher PPG 0 of 1, the card usually further over the line 0 of 1 and the card further left 1 of 1/);
  assert.match(html,/1 pick was below the top badge/);
  assert.match(html,/<b>P5 2015–2020 · H 60 · 12 PPG · \+1\.5 vs line · slot 5 · missed<\/b><br>P6 2005–2010 ★ · H 75 · 14 PPG · \+3 vs line · slot 6/);
  // A card whose PPG was never read says so with a dash, not "null" (1.14.3).
  assert.match(html,/P7 2010–2015 · H 58 · – PPG · slot 7/);
  assert.doesNotMatch(html,/null/);
  // Live updates while it is open leave it alone; Back returns to the runs.
  w.sessionRuns({...example,revision:3},false,null);
  assert.match(el('runLog').innerHTML,/Picks by player<\/b>/);
  el('backRuns').onclick();
  assert.match(el('runLog').innerHTML,/runs this launch/);
  assert.equal(el('sheetTitle').textContent,'Runs and win rate');
  // With the book off, it says so.
  w.Book={players:()=>Promise.resolve({error:'The ladder book is off.'})};
  el('playerLog').onclick();
  await new Promise(r=>setImmediate(r));
  assert.match(el('runLog').innerHTML,/The ladder book is off\./);
});
test('History opened with the newest boards says how many more are saved',()=>{
  const {el,messages}=panel(new Map(),{items:{},imported:true,total:0});
  assert.equal(el('historyNote').hidden??true,true);
  const many=panel(new Map(),{items:{},imported:true,total:2400});
  assert.equal(many.el('historyNote').hidden,false);
  assert.match(many.el('historyNote').textContent,/Showing your newest 0 of 2,400 saved boards\. Every board stays saved on this Mac/);
  assert.equal(messages.filter(m=>m.action==='historyStore').length,0);
});
