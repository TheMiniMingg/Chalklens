// Exercise the packaged panel's bridge without triggering any macOS prompts.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Chalk=require('./model.cjs'),Journal=require('./journal.cjs'),clock=require('./check-clock.cjs');
function panel(granted,storage){
  const elements={}, messages=[], classes=new Set(), listeners={}, style={};
  const getElementById=id=>elements[id]??={
    textContent:'',innerHTML:'',value:'',lastChild:{},disabled:false,
    classList:{remove(){},toggle(){}},add(){},setAttribute(){},querySelectorAll(){return [];},
    on:{},addEventListener(type,f){this.on[type]=f;}
  };
  getElementById('sample').value='rs';
  getElementById('sheet').showModal=()=>{};
  getElementById('timeline').lastElementChild={dataset:{game:0},setAttribute(){}};
  getElementById('data').textContent=JSON.stringify(require('../build/overlay-data.json'));
  getElementById('evaluations').textContent=JSON.stringify(require('../build/evaluations.json'));
  const window={webkit:{messageHandlers:{lens:{postMessage:m=>messages.push(m)}}},addEventListener(type,f){(listeners[type]??=[]).push(f);}};
  if(storage)window.localStorage=storage;
  const document={getElementById,body:{classList:{add:(...keys)=>keys.forEach(k=>classes.add(k)),remove:k=>classes.delete(k),
    contains:k=>classes.has(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)}},
    documentElement:{style:{setProperty:(k,v)=>{style[k]=v;}}}};
  const {tick,...timers}=clock();
  const ctx=vm.createContext({window,document,Chalk,Journal,Ladder:require("./ladder.cjs"),Realistic:require("./realistic.cjs"),Option:class{},...timers});
  vm.runInContext(fs.readFileSync(__dirname+'/panel.js','utf8'),ctx);
  vm.runInContext(fs.readFileSync(__dirname+'/scenario.js','utf8'),ctx);
  vm.runInContext(fs.readFileSync(__dirname+'/review.js','utf8'),ctx);
  window.configureLens('test',true,granted);
  const fire=(type,e)=>(listeners[type]||[]).forEach(f=>f(e));
  return {window,tick,el:getElementById,messages,style,fire,run:code=>vm.runInContext(code,ctx),detail:ctx.detail,calculation:ctx.calculation};
}
test('denied access is visible on both surfaces, preserves cards and never retries',()=>{
  const {window,el,messages}=panel(false);
  assert.equal(messages.length,0);
  assert.match(el('attach').textContent,/Choose window/);
  assert.match(el('summary').textContent,/Paste/);
  el('area').onclick();
  window.lensResult({shortcut:true});
  assert.deepEqual(messages.map(m=>m.action),['area']);
  assert.match(el('notice').textContent,/Control .*4.*Paste/);
  assert.equal(el('pasteHome').disabled,false);
  el('dashboard').onclick();
  window.lensResult({text:'Line 17.5\nDamian Lillard 2015-2020 Med Weak High'});
  const board=el('rows').innerHTML;
  assert.match(board,/42 \/ 46/);
  assert.match(board,/91.3%/);
  for(const result of [{shortcut:true},{cancelled:true},{error:'No image returned. The selection was cancelled or blocked.'}]){
    el('scan').onclick();
    window.lensResult(result);
    assert.equal(el('rows').innerHTML,board);
    assert.equal(el('scan').disabled,false);
    assert.match(el('message').innerHTML,/Paste|cancelled/);
  }
  assert.deepEqual(messages.map(m=>m.action),['area','details','area','area','area']);
  el('view').onclick();
  assert.match(el('rows').innerHTML,/320 \/ 369/);
  assert.match(el('rows').innerHTML,/86.7%/);
});
test('area selection is one-shot, live overlay is explicit, stop restores controls',()=>{
  const {window,el,messages}=panel(true);
  assert.match(el('area').textContent,/Capture area/);
  el('area').onclick();
  window.areaSelected();
  window.lensResult({text:'Line 17.5\nDamian Lillard 2015-2020 Med Weak High'});
  assert.match(el('rows').innerHTML,/91.3%/);
  el('return').onclick();
  el('attach').onclick();
  window.overlayStatus('Connected · 1 rate over 17.5');
  assert.equal(el('captureTools').hidden,true);
  el('attach').onclick();
  window.overlayEnded('Auto capture is unavailable.',false,true);
  assert.equal(el('captureTools').hidden,false);
  assert.deepEqual(messages.map(m=>m.action),['area','details','details','attach','stopOverlay']);
  el('attach').onclick();
  window.choosingWindow();
  el('attach').onclick();
  window.overlayEnded('The window picker closed before connecting.');
  assert.equal(el('area').disabled,false);
  assert.match(el('notice').textContent,/closed/);
  assert.deepEqual(messages.slice(-2).map(m=>m.action),['choose','stopOverlay']);
});
test('live cards accumulate across scrolling, reject a line glitch and reset on round, result or stop',()=>{
  const {window,el,messages}=panel(false);
  const {roster,boards}=Chalk.prepare(require('../build/overlay-data.json'));
  const rows=boards[3].cards.map(card=>{
    const line=boards[3].line;
    const {over,n,rate}=Chalk.analyze(roster,card,line).exact;
    return {card,over,n,rate,line};
  });
  el('attach').onclick();
  window.choosingWindow();
  window.overlayStatus('Connected · Reading Chalkboard…');
  el('viewStats').onclick(); // 1.14.3: over/n is one of the Stats
  for(let i=0;i<10;i+=2){
    window.liveFrame(rows.slice(i,i+2),1,false);
    window.liveFrame(rows.slice(i,i+2),1,false);
    assert.match(el('liveTitle').textContent,i<8?new RegExp('^'+(i+2)+' / 10'):/^Line 15\.5$/); // all ten: just the line (1.14.3)
  }
  for(const r of rows){
    assert.ok(el('liveRows').innerHTML.includes(r.card.name));
    assert.ok(el('liveRows').innerHTML.includes(r.over+'/'+r.n));
  }
  assert.equal(el('liveTitle').textContent,'Line 15.5');
  window.liveFrame(rows.slice(0,2),2,false);
  assert.match(el('liveTitle').textContent,/^2 \/ 10/);
  const previous=el('liveRows').innerHTML;
  window.liveFrame([{...rows[2],line:18.5}],2,false);
  assert.match(el('liveTitle').textContent,/Line changed.*15.5/);
  assert.equal(el('liveRows').innerHTML,previous);
  window.liveFrame(rows.slice(2,4),2,false);
  assert.match(el('liveTitle').textContent,/^4 \/ 10.*15.5/);
  window.liveFrame([{...rows[2],line:18.5}],3,false);
  assert.match(el('liveTitle').textContent,/^1 \/ 10.*18.5/);
  window.liveFrame([],2,true);
  assert.equal(el('liveRows').innerHTML,'');
  window.liveFrame(rows,3,false);
  el('reviewLive').onclick();
  assert.equal(messages.at(-1).action,'stopOverlay');
  window.overlayEnded();
  assert.equal(el('line').value,15.5);
  assert.match(el('count').innerHTML,/10 \/ 10/);
  assert.match(el('rows').innerHTML,/34 \/ 38/);
  window.liveFrame(rows,4,false);
  assert.equal(el('liveRows').innerHTML,'');
});
test('a conflicting hint suppresses just that rate, excludes it from review and recovers when verified',()=>{
  const {window,el,messages}=panel(true);
  const {roster,boards}=Chalk.prepare(require('../build/overlay-data.json'));
  const rows=boards[3].cards.map(card=>({card,line:15.5,...Chalk.analyze(roster,card,15.5).exact}));
  const bad={...rows[0],card:{...rows[0].card,pace:'Fast'}};
  el('attach').onclick();
  window.overlayStatus('Connected · Reading Chalkboard…');
  window.liveFrame(rows,1,false);
  window.liveFrame([bad],1,false);
  assert.match(el('liveTitle').textContent,/10 \/ 10.*9 rated.*check hints/);
  assert.doesNotMatch(el('liveRows').innerHTML,/34\/38/);
  window.liveFrame([rows[0]],1,false);
  assert.equal(el('liveTitle').textContent,'Line 15.5');
  window.liveFrame([{...bad,reason:'Check hints',n:0,rate:null}],1,false);
  el('reviewLive').onclick();
  window.overlayEnded();
  assert.match(el('count').innerHTML,/9 \/ 10/);
  assert.doesNotMatch(el('rows').innerHTML,/LaMarcus Aldridge/);
  el('return').onclick();
  window.overlayStatus('Connected · Reading Chalkboard…');
  window.liveFrame(rows,1,false);
  el('clearLive').onclick();
  assert.equal(messages.at(-1).action,'resetBoard');
  assert.equal(el('liveRows').innerHTML,'');
});
test('a perfect sample is explicitly historical and the clipped name is scored in the panel',()=>{
  const {window,el,detail}=panel(true);
  el('dashboard').onclick();
  window.lensResult({text:'Line 15.5\nKobe Bryant 2005-10 Med Elite Med\nGiannis Antetokou... 2015-20 Slow Elite High'});
  assert.match(el('rows').innerHTML,/13 \/ 13.*100% hist\./);
  assert.match(el('rows').innerHTML,/Giannis Antetokounmpo.*29 \/ 37/);
  detail(0);
  assert.match(el('sheet').innerHTML,/Matched shooting.*13 \/ 13 games with box scores/);
  assert.match(el('sheet').innerHTML,/shot model.*PPG anchor/);
  assert.match(el('sheet').innerHTML,/37 \/ 39 cleared/);
  assert.doesNotMatch(el('sheet').innerHTML,/Sample SD|Game by game|id="timeline"/);
  el('showGames').onclick();
  assert.match(el('evidence').innerHTML,/Sample SD 4.9 points/);
  const before=el('rows').innerHTML;
  el('gameDate').value='2010-01-03';
  el('gameDate').onchange();
  assert.match(el('sheet').innerHTML,/Before target season · 2010-01-03.*Retrospective.*Only completed seasons/);
  assert.doesNotMatch(el('sheet').innerHTML,/card PPG ·/);
  assert.doesNotMatch(el('dateResult').innerHTML,/15 points/);
  el('revealDate').onclick();
  assert.match(el('dateResult').innerHTML,/15 points.*Excluded by defense.*104\.456.*Avg.*card Elite.*32:04/);
  el('gameDate').value='2009-12-12';
  el('gameDate').onchange();
  el('revealDate').onclick();
  assert.match(el('dateResult').innerHTML,/16 points.*Included in matched history/);
  assert.equal(el('rows').innerHTML,before);
  el('gameDate').value='2015-01-01';
  el('gameDate').onchange();
  assert.match(el('sheet').innerHTML,/Unknown target date.*estimate withheld/);
  el('gameDate').value='';
  el('gameDate').onchange();
  assert.match(el('sheet').innerHTML,/13 \/ 13 games with box scores/);
});
test('a clipped PPG, payout text or a brief OCR gap cannot erase or inflate the live list',()=>{
  const {window,el}=panel(false);
  const {roster,boards}=Chalk.prepare(require('../build/overlay-data.json'));
  const rows=boards[3].cards.map(card=>({card,line:15.5,...Chalk.analyze(roster,card,15.5).exact}));
  el('attach').onclick();
  window.overlayStatus('Connected · Reading Chalkboard…');
  window.liveFrame(rows,1,false);
  window.liveFrame([{...rows[0],card:{...rows[0].card,ppg:14.3}},
                    {...rows[1],card:{...rows[1].card,name:'2X',pid:null}}],1,false);
  // The unreadable card is skipped. It does not send the other nine back, and
  // one such frame is not worth a note.
  assert.equal(el('liveTitle').textContent,'Line 15.5');
  assert.doesNotMatch(el('liveTitle').textContent,/rescan|unreadable/);
  assert.doesNotMatch(el('liveRows').innerHTML,/2X|14\.3 PPG/);
  assert.match(el('liveRows').innerHTML,/Check PPG/);
  window.liveFrame([],1,false);
  assert.equal(el('liveRows').hidden,true);
  assert.equal(el('reviewLive').disabled,true);
  assert.match(el('liveTitle').textContent,/10 \/ 10.*paused/);
  window.liveFrame(rows.slice(0,2),1,false);
  assert.equal(el('liveRows').hidden,false);
  assert.equal(el('reviewLive').disabled,false);
  assert.match(el('liveTitle').textContent,/10 \/ 10.*2 rated.*rescan/);
  assert.match(el('liveRows').innerHTML,/Rescan/);
  window.liveFrame([],1,true);
  assert.equal(el('liveRows').innerHTML,'');
});

// Board 3 with a place for each card, two per row, as the reader reports them.
function connected(board=3,storage){
  const p=panel(false,storage),{roster,boards}=Chalk.prepare(require('../build/overlay-data.json'));
  p.rows=boards[board].cards.map((card,i)=>{
    const {exact,assessment}=Chalk.analyze(roster,card,15.5);
    card={...card,ppg:Number(Chalk.findPlayer(roster,card.name,card.era).ppg.toFixed(1))};
    return {card,line:15.5,...exact,estimate:Chalk.analyze(roster,card,15.5).assessment.rate,
      left:i%2?.75:.27,y:.1+.17*Math.floor(i/2),height:.02};
  });
  p.el('attach').onclick();
  p.window.overlayStatus('Connected · Reading Chalkboard…');
  p.title=()=>p.el('liveTitle').textContent;
  p.html=()=>p.el('liveRows').innerHTML;
  p.frame=(change={},only=p.rows)=>p.window.liveFrame(only.map(r=>{
    const i=p.rows.indexOf(r);
    return i in change?change[i]:r;
  }).filter(Boolean),1,false);
  p.frame();
  p.unnamed={...p.rows[9],card:{...p.rows[9].card,name:'Mo Willliams',pid:null},n:0,over:0,rate:null,estimate:null,reason:'Check name'};
  return p;
}
const times=(n,f)=>{for(let i=0;i<n;i++)f(i);};
test('a close call at the top gives each card in the band its tie-break line, saved with the odds',()=>{
  const {roster}=Chalk.prepare(require('../build/overlay-data.json'));
  // The middle matching game's points minus the line, worked out here on its own.
  const middle=card=>{
    const pts=Chalk.analyze(roster,card,15.5).games.map(g=>g.points).sort((a,b)=>a-b),k=pts.length>>1;
    return {margin:(pts.length%2?pts[k]:(pts[k-1]+pts[k])/2)-15.5,n:pts.length};
  };
  const said=({margin,n})=>(margin===0?'On the line':(margin>0?'+':'')+String(Math.abs(margin))+' '+(margin>0?'over':'under')+' line')+
    ' · '+n+' games';
  for(const b of [1,2,3]){
    const p=connected(b),shown=[];
    p.window.Book=new Proxy({shown:cards=>shown.push(cards)},{get:(t,k)=>t[k]??(()=>'')});
    p.frame();
    const html=p.html(),rows=html.split('<div class="liveRow"').slice(1);
    const band=rows.filter(r=>/^ data-rank="(top|near)"/.test(r));
    assert.ok(band.length>=2,'board '+b+' has a close call');
    assert.match(html,new RegExp('^<div class="closeCall" title="[^"]*Near coin flips\\. The line under each card is context, not proven to pick better[^"]*"><b>('+band.length+' within 2 pts of the top|Tie at [0-9]+%[^<]*)</b> · tie-breaks unproven</div>'));
    assert.equal(html.match(/class="closeCall"/g).length,1);
    for(const row of rows){
      const r=p.rows.find(r=>row.includes(r.card.name));
      const line=row.match(/class="cushion" title="([^"]*)"><b>([^<]*)<\/b> · ([^<]*)<\/span>/);
      if(!band.includes(row)){assert.equal(line,null);continue;}
      const want=middle(r.card);
      assert.equal(line[2]+' · '+line[3],said(want));
      assert.match(line[1],/Context only.*not change the badge, the star or the odds/);
    }
    // The odds saved with the board carry it for every rated card, shown or not.
    const last=shown.at(-1);
    assert.equal(last.length,10);
    for(const x of last)assert.equal(x.cushion,middle(x.card).margin);
    // With one rated card left there is no close call: no note, no lines.
    const other=r=>Chalk.bands.pace.find(v=>v!==r.card.pace);
    p.frame(Object.fromEntries(p.rows.slice(1).map((r,i)=>[i+1,{...r,card:{...r.card,pace:other(r)}}])));
    assert.equal((p.html().match(/data-rank=/g)||[]).length,1);
    assert.doesNotMatch(p.html(),/closeCall|class="cushion/);
  }
  // The note's words for a tie.
  const p=panel(false);
  assert.match(p.run("closeNote({band:2,tied:2,top:67,metric:'Typical'})"),/<b>Tie at 67%<\/b> · tie-breaks unproven/);
  assert.match(p.run("closeNote({band:3,tied:2,top:67,metric:'Typical'})"),/<b>Tie at 67% \(\+1 within 2 pts\)<\/b>/);
  assert.match(p.run("closeNote({band:2,tied:1,top:71.2,metric:'H'})"),/<b>2 within 5 pts of the top<\/b> · tie-breaks unproven/);
  assert.equal(p.run('closeNote(null)'),'');
  assert.equal(p.run("cushion([{points:20},{points:16}],17.5)").margin,0.5);
  assert.equal(p.run("cushion([{points:12},{points:16},{points:30}],17.5)").margin,-1.5);
  assert.equal(p.run("cushion([],17.5)"),null);
});
test('one unreadable frame changes nothing, a lasting one shows one steady note',()=>{
  const p=connected(),clean=p.html(),title=p.title(),note=/ · 1 card unreadable · rescanning/g;
  assert.equal(title,'Line 15.5');
  assert.equal(p.el('liveMove').textContent,'R1');
  // A single bad frame, and bad frames that alternate with clean ones.
  times(10,i=>{p.frame(i%2?{}:{9:p.unnamed});assert.deepEqual([p.title(),p.html()],[title,clean]);});
  // Three in a row show it once. It then stays the same on every frame.
  times(2,()=>{p.frame({9:p.unnamed});assert.equal(p.title(),title);});
  const seen=new Set();
  times(20,()=>{p.frame({9:p.unnamed});seen.add(p.title());assert.equal(p.html(),clean);});
  assert.equal(seen.size,1);
  assert.equal([...seen][0].match(note).length,1);
  // Two clean frames are not enough to clear it, and neither is a glitch between.
  for(const bad of [false,false,true,false,false]){p.frame(bad?{9:p.unnamed}:{});assert.ok(seen.has(p.title()));}
  p.frame();
  assert.equal(p.title(),title);
  assert.equal(p.html(),clean);
  assert.equal(p.run('unread.size'),0);
});
test('a still screen shows and clears the note after about a second',()=>{
  const p=connected(),title=p.title();
  p.el('confirmLive').checked=true;
  p.frame({9:p.unnamed});
  p.el('confirmLive').checked=true;
  p.tick(900);assert.equal(p.title(),title);
  p.tick(200);assert.match(p.title(),/1 card unreadable · rescanning$/);
  assert.equal(p.el('confirmLive').checked,true); // the rates did not change
  p.tick(60000);assert.match(p.title(),/1 card unreadable · rescanning$/);
  p.frame();assert.match(p.title(),/rescanning$/);
  p.tick(1100);assert.equal(p.title(),title);
  // A timer never outlives its board.
  p.frame({9:p.unnamed});p.el('clearLive').onclick();
  const cleared=p.title();
  p.tick(5000);assert.equal(p.title(),cleared);
  p.frame({9:p.unnamed});p.window.overlayEnded();
  p.tick(5000);assert.doesNotMatch(p.title(),/unreadable/);
});
test('a known card with a field missing keeps its last reading and is the only one tagged',()=>{
  const {rows}=connected(),blank={...rows[4],card:{...rows[4].card,ppg:null}};
  const roster=Chalk.prepare(require('../build/overlay-data.json')).roster;
  blank.estimate=Chalk.analyze(roster,blank.card,15.5).assessment.rate;
  // The PPG is blank, or the reader left the card out because a hint is missing.
  for(const bad of [{4:blank},{4:null}]){
    const p=connected(),clean=p.html(),title=p.title(),tag='<span class="rescanTag">rescanning</span>';
    if(bad[4])bad[4]={...bad[4],card:{...p.rows[4].card,ppg:null}};
    times(10,i=>{p.frame(i%2?{}:bad);assert.equal(p.html(),clean);});
    times(2,()=>{p.frame(bad);assert.equal(p.html(),clean);});
    times(10,()=>{
      p.frame(bad);
      assert.equal(p.html().split(tag).length,2);
      assert.ok(p.html().includes(p.rows[4].card.name+'</span>'+tag));
      assert.equal(p.html().replace(tag,''),clean); // every rate, this one included
      assert.equal(p.title(),title);
    });
    times(2,()=>{p.frame();assert.ok(p.html().includes(tag));});
    p.frame();
    assert.equal(p.html(),clean);
  }
  // The other cards of a row that scrolled away are not on screen, so not tagged.
  const p=connected(),clean=p.html();
  times(5,()=>p.frame({},p.rows.slice(4,8)));
  assert.equal(p.html(),clean);
  // A card never read beside one that was is an unreadable card.
  const q=connected();q.el('clearLive').onclick();
  times(3,()=>q.frame({1:null},q.rows.slice(0,4)));
  assert.match(q.title(),/^3 \/ 10.*1 card unreadable · rescanning/);
  // Nothing readable at all on screen: the list is kept, with the same note.
  const r=connected();
  times(3,()=>r.window.liveFrame([r.unnamed],1,false));
  assert.equal(r.title(),'Last read · 10 / 10 · Line 15.5 · 1 card unreadable · rescanning');
  r.frame();
  assert.doesNotMatch(r.html(),/Rescan</);
  // After a break a missing PPG still withholds Est.
  const s=connected();
  s.window.liveFrame([],1,false);
  s.frame({4:{...blank,card:{...s.rows[4].card,ppg:null}}});
  assert.match(s.html(),/Check PPG/);
  assert.equal(s.run('liveCards[4].checkPPG'),true);
});
// A board offered over another line in a later round, with a ladder book that
// knows nothing about it.
function offered(round,line,board=3,storage){
  const p=connected(board,storage),roster=Chalk.prepare(require('../build/overlay-data.json')).roster;
  p.book={known:false};
  p.window.Book={unsolved:()=>!p.book.known,sightLive(){},glimpse(){},progress(){},holdLive(){},seenRound(){},strangers(){},interrupted(){},status:()=>'',tag:()=>''};
  p.rows=p.rows.map(r=>{
    const {exact,assessment,weighted}=Chalk.analyze(roster,r.card,line);
    return {...r,line,...exact,weighted,estimate:assessment.rate};
  });
  p.unnamed={...p.unnamed,line};
  p.show=(change={},only=p.rows,at=round,terms={picks:[1]})=>p.window.liveFrame(only.map(r=>{
    const i=p.rows.indexOf(r);
    return i in change?change[i]:r;
  }).filter(Boolean),at,false,terms);
  p.tip=()=>p.el('liveCash').hidden?'':p.el('liveCash').innerHTML;
  p.choose=ev=>{p.el('tipEV').checked=ev;p.el('tipSafe').checked=!ev;p.el(ev?'tipEV':'tipSafe').onchange();};
  return p;
}
test('the cash-out tip appears in the panel after a steady read of all ten, in either mode',()=>{
  const p=offered(8,35.5);
  p.messages.length=0;
  times(2,()=>{p.show();assert.equal(p.tip(),'');});
  p.show();
  // The need reads as on the need line it replaces: dollars held ($5 a 1x), rounded up.
  const words=(mode,hold,chance,needs)=>'<b>Cash-out tip: take the $'+5*hold+'</b><small>'+mode+' needs '+needs+'%+ · best '+chance+'% · '+hold+'x</small>';
  assert.equal(p.tip(),words('Play safe',50,22,70));
  // The chance in the tip is the highest one on show, the starred headline.
  assert.equal(Math.max(...[...p.html().matchAll(/class="typical"[^>]*>(\d+)%</g)].map(m=>Number(m[1]))),22);
  assert.match(p.html(),/data-rank="top" data-slot="\d"[^>]*><div class="who"><b class="name"><span class="rank"[^>]*>★<\/span>[^]*?class="typical"[^>]*>22%</);
  const said=p.tip(),html=p.html();
  times(8,i=>{p.show({},p.rows.slice(i%4*2,i%4*2+4));assert.equal(p.tip(),said);}); // scrolling
  assert.equal(p.html(),html);
  assert.doesNotMatch(p.html()+p.title(),/cash/i);
  p.el('confirmLive').checked=true;
  p.choose(true);assert.equal(p.tip(),words('Max EV',50,22,50));
  assert.equal(p.el('confirmLive').checked,true); // a tip changes no rate and no comparison
  // 1.14.4: the tip also goes to the game, only its words, with this frame's
  // generation, round and line, and once per change. Nothing else leaves the panel.
  const game=(detail,generation=0)=>({action:'cashTip',generation,round:8,line:35.5,title:'Cash out $250',detail});
  assert.deepEqual(JSON.parse(JSON.stringify(p.messages)),[game('Best 22% · needs 70%+'),game('Best 22% · needs 50%+')]);
  const r5Quiet='<small class="quiet">From R5 the top badge runs 6–9 pts high: no tip doesn’t mean go on</small>';
  // At 25.5 points the best is 53%, so only Play safe speaks. Max EV wants 50%: from R5
  // the need line says no tip doesn’t mean go on (1.14.4).
  const some=offered(8,25.5);
  times(3,()=>some.show());assert.equal(some.tip(),words('Play safe',50,53,70));
  some.choose(true);assert.equal(some.tip(),'Holding $250 · Max EV needs 50%+'+r5Quiet);
  const seventh=offered(7,25.5,2);
  times(3,()=>seventh.show());assert.equal(seventh.tip(),words('Play safe',20,49,56));
  // A board the tip does not fire on shows what the chosen mode needs instead.
  const need={2:['$6.25',62,57],7:['$100',56,40],8:['$250',70,50]}; // 1.14.4: needs from real top-pick rates
  for(const round of [2,7,8]){
    const good=offered(round,15.5),[held,safe,ev]=need[round];
    times(5,()=>good.show());
    // 1.14.4: from R5 the need line says no tip doesn’t mean go on, in both modes.
    assert.equal(good.tip(),'Holding '+held+' · Play safe needs '+safe+'%+'+(round>=5?r5Quiet:''));
    good.choose(true);assert.equal(good.tip(),'Holding '+held+' · Max EV needs '+ev+'%+'+(round>=5?r5Quiet:''));
  }
});
// 1.14.4 (every-number audit, math checks): under the need but not by the R2-R4
// margin, neither the panel nor the game stays silent.
test('under the need: a note on the panel and Under the need on the game, numbers that read the right way',()=>{
  const at=(round,chance)=>{
    const p=offered(round,15.5);
    p.run('cashCards=(old=>()=>old()?.map(c=>({...c,n:30,chance:'+chance+'}))??null)(cashCards)');
    p.el('liveMeter').classList={remove(){},toggle:(k,on)=>{if(k==='short')p.short=on;}};
    p.messages.length=0;times(4,()=>p.show());
    return p;
  };
  const game=p=>JSON.parse(JSON.stringify(p.messages.filter(m=>m.action==='cashTip'))).at(-1);
  // R2, Play safe needs 61.9%: 60% is short by less than 5 points.
  const p=at(2,.6);
  assert.equal(p.tip(),'Holding $6.25 · Play safe needs 62%+<small class="quiet">Under the need: no tip doesn’t mean go on</small>');
  assert.deepEqual(game(p),{action:'cashTip',generation:0,round:2,line:15.5,title:'Under the need',detail:'Best 60% · needs 62%+',quiet:true});
  assert.equal(p.short,true);
  // Max EV needs 56.4%: 60% is over it, so no note and nothing on the game.
  p.choose(true);
  assert.equal(p.tip(),'Holding $6.25 · Max EV needs 57%+');
  assert.deepEqual(game(p),{action:'cashTip'});
  assert.equal(p.short,false);
  // 61.7% against 61.9%: whole percents would read 62% and 62%+, so one decimal each.
  const close=at(2,.617);
  assert.equal(close.tip(),'Holding $6.25 · Play safe needs 62.0%+<small class="quiet">Under the need: no tip doesn’t mean go on</small>');
  assert.equal(close.el('liveBest').innerHTML,'Best <b>61.7%</b>');
  assert.equal(game(close).detail,'Best 61.7% · needs 62.0%+');
  // 5 points short in R2 is the tip itself, in amber on the game.
  const short=at(2,.56);
  assert.match(short.tip(),/^<b>Cash-out tip: take the \$6\.25<\/b><small>Play safe needs 62%\+ · best 56% · 1\.25x<\/small>$/);
  assert.deepEqual(game(short),{action:'cashTip',generation:0,round:2,line:15.5,title:'Cash out $6.25',detail:'Best 56% · needs 62%+'});
  // From R5 under the need is already the tip (both math checks): 59% under Play safe's 59.9%.
  const r5=at(5,.59);
  assert.match(r5.tip(),/^<b>Cash-out tip: take the \$27\.50<\/b><small>Play safe needs 60%\+ · best 59% · 5\.5x<\/small>$/);
  // At or over the need from R5: the note says no tip doesn’t mean go on, the game shows nothing.
  const over=at(5,.62);
  assert.equal(over.tip(),'Holding $27.50 · Play safe needs 60%+<small class="quiet">From R5 the top badge runs 6–9 pts high: no tip doesn’t mean go on</small>');
  assert.equal(game(over),undefined); // never sent: nothing was up
});
test('the cash-out tip on the game: sent with its frame, taken down with it, never sent where it does not fire',()=>{
  const sent=p=>JSON.parse(JSON.stringify(p.messages.filter(m=>m.action==='cashTip')));
  const p=offered(8,35.5);
  p.messages.length=0;
  times(3,()=>p.show());
  assert.deepEqual(sent(p),[{action:'cashTip',generation:0,round:8,line:35.5,title:'Cash out $250',detail:'Best 22% · needs 70%+'}]);
  // The board moves: a bare cashTip takes it down at once, then the next frame sends it again with its own generation.
  p.window.invalidateLive(1);
  assert.deepEqual(sent(p).at(-1),{action:'cashTip'});
  p.show();
  assert.deepEqual(sent(p).at(-1),{action:'cashTip',generation:1,round:8,line:35.5,title:'Cash out $250',detail:'Best 22% · needs 70%+'});
  // A card that changes withdraws it until the new reading is steady.
  const n=sent(p).length;
  p.show({3:{...p.rows[3],card:{...p.rows[3].card,ppg:p.rows[3].card.ppg+.2}}});
  assert.deepEqual(sent(p).slice(n),[{action:'cashTip'}]);
  // Clear takes it down; nothing more is sent while there is no tip.
  times(3,()=>p.show());assert.equal(sent(p).at(-1).title,'Cash out $250');
  p.el('clearLive').onclick();
  assert.deepEqual(sent(p).at(-1),{action:'cashTip'});
  const after=sent(p).length;p.el('clearLive').onclick();assert.equal(sent(p).length,after);
  // Boards the tip does not fire on, and R1, never send one.
  for(const [round,line,picks] of [[8,15.5,[1]],[2,15.5,[1]],[1,15.5,[2]]]){
    const q=offered(round,line);q.messages.length=0;
    times(6,()=>q.show({},q.rows,round,{picks}));
    for(const ev of [false,true]){q.choose(ev);q.show({},q.rows,round,{picks});}
    assert.deepEqual(sent(q),[],'R'+round+' line '+line);
  }
  // The same words as the panel's tip: the dollars held, the best pick and the need.
  const r=offered(7,25.5,2);times(3,()=>r.show());
  assert.match(r.el('liveCash').innerHTML,/take the \$100<\/b><small>Play safe needs 56%\+ · best 49%/);
  assert.deepEqual(sent(r).at(-1),{action:'cashTip',generation:0,round:7,line:25.5,title:'Cash out $100',detail:'Best 49% · needs 56%+'});
});
test('the need line: every round 2+ board the tip could speak on, the tip in its place when it fires',()=>{
  const Realistic=require('./realistic.cjs');
  // Every round and mode: the need rounded up to a whole percent.
  // 1.14.4: from how often the top pick really passed (math checks, every-number audit).
  const expected={safe:[62,64,62,60,59,56,70],ev:[57,59,60,55,50,40,50]};
  for(const mode of ['safe','ev'])for(let round=2;round<=8;round++){
    const x=Realistic.needs(mode,round),shown=expected[mode][round-2];
    assert.ok(shown>=100*x-1e-9&&shown-1<100*x,mode+round);
    const p=offered(round,15.5);p.choose(mode==='ev');times(5,()=>p.show());
    if(/Cash-out tip/.test(p.tip()))continue;
    const m=p.tip().match(new RegExp('^Holding \\$[0-9.]+ · '+(mode==='safe'?'Play safe':'Max EV')+' needs '+shown+'%\\+(?:<small class="quiet">([^<]+)</small>)?$'));
    assert.ok(m,mode+round+' '+p.tip());
    // From R5 the need line always says no tip doesn’t mean go on; before R5 only under the need.
    if(round>=5)assert.match(m[1]||'',/R5 the top badge runs 6–9 pts high: no tip doesn’t mean go on$/,mode+round);
    else assert.ok(!m[1]||m[1]==='Under the need: no tip doesn’t mean go on',mode+round+' '+m[1]);
    assert.ok(p.tip().startsWith(p.run('needText('+JSON.stringify(mode)+','+round+')')),mode+round);
  }
  assert.deepEqual([2,3,4,5,6,7,8].map(r=>offered(r,15.5).run('dollars(Ladder.cash['+(r-1)+'])')),['$6.25','$10','$16.25','$27.50','$50','$100','$250']);
  // Hidden while the tip could not speak.
  const hidden=(p,frame,why)=>{times(8,()=>frame(p));p.tick(5000);for(const ev of [false,true]){p.choose(ev);assert.doesNotMatch(p.tip(),/needs \d+%|Cash-out tip/,why);}};
  hidden(offered(2,15.5),p=>p.show({},p.rows.slice(0,9)),'nine cards');
  hidden(offered(2,15.5),p=>p.show({3:{...p.rows[3],card:{...p.rows[3].card,ppg:null}}}),'a PPG to check');
  hidden(offered(2,15.5),p=>p.show({},p.rows,2,{}),'pick count never read');
  hidden(offered(2,15.5),p=>p.show({},p.rows,2,{picks:[2]}),'two picks on R2');
  const known=offered(2,15.5);known.book.known=true;hidden(known,p=>p.show(),'SOLVED or Conflict');
  const unknown=offered(2,15.5);times(3,()=>unknown.show());assert.match(unknown.tip(),/needs \d+%/);
  unknown.el('livePlan').value='other';unknown.el('livePlan').onchange();hidden(unknown,p=>p.show(),'plan Unknown');
  // An unsteady reading: one frame, or two boards in turn.
  const once=offered(2,15.5);once.show();assert.equal(once.tip(),'');
  const turns=offered(2,15.5);
  times(8,i=>turns.show(i%2?{3:{...turns.rows[3],card:{...turns.rows[3].card,ppg:turns.rows[3].card.ppg+.2}}}:{}));
  assert.doesNotMatch(turns.tip(),/^Holding/);
  // R1 shows the both-clear chance instead, never a need.
  const first=offered(1,15.5);times(5,()=>first.show({},first.rows,1,{picks:[2]}));
  assert.doesNotMatch(first.tip(),/needs \d+%|Cash-out tip/);
  // A tip that fires replaces the line.
  const fire=offered(8,35.5);times(3,()=>fire.show());
  assert.match(fire.tip(),/^<b>Cash-out tip: take the \$250<\/b><small>Play safe needs/);assert.doesNotMatch(fire.tip(),/^Holding/);
});
test('R1: the both-clear chance of the two starred cards, from their Typical',()=>{
  const roster=Chalk.prepare(require('../build/overlay-data.json')).roster,Realistic=require('./realistic.cjs'),L=require('./ladder.cjs');
  const p=offered(1,15.5);
  times(2,()=>p.show({},p.rows.slice(0,9),1,{picks:[2]}));
  assert.equal(p.tip(),'');                                    // nine cards: not yet
  p.show({},p.rows,1,{picks:[2]});
  const cards=p.rows.map((r,slot)=>{
    const a=Chalk.analyze(roster,r.card,15.5);
    return {slot,n:a.exact.n,h:a.exact.rate,t:Realistic.rate(a.player,r.card,15.5,1)};
  }).filter(c=>c.n>=L.leastMatches&&L.probability(c.t));
  const tenths=v=>Number((100*v).toFixed(1).replace('.',''));
  cards.sort((a,b)=>L.whole(b.t)-L.whole(a.t)||tenths(b.h)-tenths(a.h)||a.slot-b.slot);
  const both=Realistic.whole(cards[0].t*cards[1].t);
  assert.equal(p.tip(),'<b>Pick 2 · both must clear · different teams</b><small>Top two both clear ≈ '+both+'%</small>');
  // The first of the two carries the star.
  const rows=p.html().split('<div class="liveRow"').slice(1);
  assert.match(rows.find(r=>r.includes(' data-slot="'+cards[0].slot+'"')),/^ data-rank="top"/);
  assert.match(rows[0],/^ data-rank="top"/); // 1.14.3: the starred card heads the list
  // Not on R2, and not without a round.
  const later=offered(2,15.5);times(5,()=>later.show());assert.doesNotMatch(later.tip(),/both clear/);
  p.show({},p.rows,0);assert.doesNotMatch(p.tip(),/both clear/);
});
test('Typical heads each ranked card in whole percent, H below, the star on the best Typical, nothing sent out',()=>{
  const roster=Chalk.prepare(require('../build/overlay-data.json')).roster,Realistic=require('./realistic.cjs'),L=require('./ladder.cjs');
  const p=offered(4,20.5);
  times(3,()=>p.show());
  // 1.14.3: the essentials only, best first; Raw match and over/n wait under Stats.
  assert.doesNotMatch(p.html(),/Raw match|statLine/);
  p.el('viewStats').onclick();
  const rows=p.html().split('<div class="liveRow"').slice(1);
  assert.equal(rows.length,10);
  const shown=[];
  for(const row of rows){
    const i=Number(row.match(/^(?: data-rank="\w+")? data-slot="(\d)"/)[1]);
    const {card}=p.rows[i],r=Chalk.analyze(roster,card,20.5),x=r.exact,value=Realistic.whole(Realistic.rate(r.player,card,20.5,4));
    if(x.n>=L.leastMatches){
      assert.match(row,new RegExp('<b class="typical" title="[^"]*Typical this round: [^"]*">'+value+'%</b>'));
      assert.match(row,new RegExp('<small class="statLine">Raw match '+(100*x.rate).toFixed(1)+'% · '+x.over+'/'+x.n+'</small>'));
      assert.doesNotMatch(row,/Typical this round: \d/);
      shown.push(value);
    }else{
      assert.match(row,new RegExp('class="weighted realistic( gold)?" title="H adjusted for this round\\. [^"]*">Typical this round: '+value+'%</small>'));
      shown.push(-1);
    }
  }
  // Best first: each ranked headline at most the one above it, unranked cards last.
  assert.deepEqual(shown,[...shown].sort((a,b)=>b-a));
  // Under 5 matched games the headline is the count, as on the badge, never a percentage.
  assert.equal(p.run('historical({n:4,over:3,rate:.75},40)'),'3 / 4');
  assert.equal(p.run('historical({n:5,over:3,rate:.6},40)'),'60.0%');
  assert.ok(require('node:fs').readFileSync(__dirname+'/panel.js','utf8').includes("n>=Ladder.leastMatches&&!few?over+'/'+n:''"));
  // The star goes to the best headline; nothing outside it shows more.
  const top=rows.map((row,i)=>/^ data-rank="top"/.test(row)?shown[i]:null).filter(v=>v!=null);
  assert.ok(top.length);
  assert.ok(shown.every(v=>v<=Math.min(...top)));
  assert.equal(p.el('liveKey').textContent,'★ Best Typical   ◆ ≤2 pts');
  // With Est compared, the star and the key follow Est as before.
  p.el('liveEst').checked=true;p.show();
  assert.match(p.el('liveKey').textContent,/★ Best Est/);
  p.el('liveEst').checked=false;p.show();
  assert.doesNotMatch(JSON.stringify(p.messages),/realistic|typical/i);
  // Without a round there is no deal to look at, so the line is left out.
  p.show({},p.rows,0);
  assert.ok(p.html());assert.doesNotMatch(p.html(),/Typical/);
  const rate=(value,w)=>p.run('realisticRate('+JSON.stringify(value)+','+JSON.stringify(w)+')');
  assert.equal(rate(null,{rate:.5,n:30}),'');
  assert.match(rate(.645,{rate:.5,n:30}),/class="weighted realistic" .*>Typical this round: 65%</);
  // With too few games for W it is in orange.
  assert.match(rate(.7,{rate:null,n:2,small:true}),/class="weighted realistic gold".*Small sample.*>Typical this round: 70%</);
});
test('the cash-out tip goes at once when anything changes and returns only after a steady read',()=>{
  const shown=()=>{const p=offered(8,35.5);times(3,()=>p.show());assert.ok(p.tip());return p;};
  const other=(p,i,fields)=>({...p.rows[i],card:{...p.rows[i].card,...fields}});
  const breaks={
    'a hint reads differently':p=>p.show({4:other(p,4,{pace:p.rows[4].card.pace==='Fast'?'Slow':'Fast'})}),
    'a PPG is missing':p=>p.show({4:other(p,4,{ppg:null})}),
    'another PPG':p=>p.show({4:other(p,4,{ppg:p.rows[4].card.ppg+.2})}),
    'a card without a name':p=>p.show({9:p.unnamed}),
    'a card left out':p=>p.show({4:null}),
    'another line':p=>p.show({},p.rows.slice(0,2).map(r=>({...r,line:34.5}))),
    'another round':p=>p.show({},p.rows.slice(0,4),7),
    'no round':p=>p.show({},p.rows,0),
    'no cards':p=>p.window.liveFrame([],8,false),
    'results':p=>p.window.liveFrame([],0,true),
    'a new picture':p=>p.window.invalidateLive(1),
    'two picks':p=>p.show({},p.rows,8,{picks:[2]}),
    'another payout':p=>p.show({},p.rows,8,{picks:[1],next:[80]}),
    'the payouts are marked unknown':p=>{p.el('livePlan').value='other';p.el('livePlan').onchange();},
    'the book knows an answer':p=>{p.book.known=true;p.show();},
    'Reset':p=>p.el('clearLive').onclick(),
    'Stop':p=>p.window.overlayEnded(),
  };
  for(const [why,act] of Object.entries(breaks)){const p=shown();act(p);assert.equal(p.tip(),'',why);p.tick(60000);assert.equal(p.tip(),'',why+', later');}
  // The same reading again: three frames, or a second on a still screen.
  const p=shown();
  p.show({9:p.unnamed});
  times(2,()=>{p.show();assert.equal(p.tip(),'');});
  p.show();assert.ok(p.tip());
  // A rescan note that is up keeps the tip away until it clears.
  times(3,()=>p.show({9:p.unnamed}));
  times(2,()=>{p.show();assert.equal(p.tip(),'');});
  times(3,()=>p.show());assert.ok(p.tip());
  const still=offered(8,35.5);
  still.show();still.tick(900);assert.equal(still.tip(),'');
  still.tick(200);assert.ok(still.tip());
  // A timer never outlives its reading.
  const gone=offered(8,35.5);
  gone.show();gone.tick(900);gone.show({},gone.rows.slice(0,2),7);gone.tick(5000);
  assert.equal(gone.tip(),'');
});
test('the cash-out tip waits for all ten cards, a PPG on each and a round after R1',()=>{
  const never=(p,frame,why)=>{times(8,()=>frame(p));p.tick(5000);for(const ev of [false,true]){p.choose(ev);assert.doesNotMatch(p.tip(),/suggest/,why);}};
  // The same with a ladder book and with none. Without one only its own check is skipped.
  for(const book of [true,false]){
    const at=(round,line)=>{const p=offered(round,line);if(!book)delete p.window.Book;return p;};
    never(at(8,35.5),p=>p.show({},p.rows.slice(0,9)),'nine cards');
    never(at(1,35.5),p=>p.show({},p.rows,1,{picks:[2]}),'R1');
    never(at(8,35.5),p=>p.show({},p.rows,0),'round unknown');
    never(at(8,35.5),p=>p.show({},p.rows,8,{}),'pick count never read');
    never(at(8,35.5),p=>p.show({3:{...p.rows[3],card:{...p.rows[3].card,ppg:null}}}),'a PPG never read');
    never(at(8,35.5),p=>p.show({3:{...p.rows[3],over:p.rows[3].over+1}}),'a rate that does not match');
    const full=at(8,35.5);full.show();assert.equal(full.tip(),'','one frame');
    times(4,()=>full.show());assert.match(full.tip(),/^<b>Cash-out tip: take the \$250<\/b><small>Play safe needs/);
  }
  const known=offered(8,35.5);known.book.known=true;never(known,p=>p.show(),'a board the book may have solved');
  // Cards with fewer than 5 matched games say nothing either way, and a tip needs one that does.
  // The need line still stands there: only the tip's own condition fails.
  const change=(p,code)=>p.run('cashCards=(old=>()=>{const c=old();if(c){'+code+'}return c;})(cashCards)');
  const speaks=(p,why)=>{for(const ev of [false,true]){p.choose(ev);assert.match(p.tip(),/^Holding \$250 · (Play safe|Max EV) needs \d+%\+<small class="quiet">[^<]+<\/small>$/,why);}};
  const thin=offered(8,35.5);change(thin,'c.forEach(x=>{x.n=4;});');never(thin,p=>p.show(),'every card with 4 games');speaks(thin,'4 games');
  const none2=offered(8,35.5);change(none2,'c.forEach(x=>{x.chance=null;});');never(none2,p=>p.show(),'no card with a Realistic');speaks(none2,'no Realistic');
  const strong=offered(8,35.5);change(strong,'c[2].chance=.8;c[2].n=5;');never(strong,p=>p.show(),'one strong card with 5 games');speaks(strong,'strong');
  for(const code of ['c[2].chance=.8;c[2].n=4;','c[2].chance=null;']){
    const full=offered(8,35.5);change(full,code);
    times(4,()=>full.show());
    for(const ev of [false,true]){full.choose(ev);assert.match(full.tip(),/Cash-out tip: take the \$250<\/b><small>(Play safe|Max EV) needs \d+%\+ · best \d+% · 50x/,code);}
  }
});

test('same-line scroll keeps verified overlap but cannot bridge a missed header or result',()=>{
  const {window,el}=panel(true);
  const {roster,boards}=Chalk.prepare(require('../build/overlay-data.json'));
  const rows=boards[3].cards.map(card=>({card,line:15.5,...Chalk.analyze(roster,card,15.5).exact}));
  el('attach').onclick();
  window.overlayStatus('Connected · Reading Chalkboard…');
  const read=(round,page,expected)=>{
    window.liveFrame(page,round,false);
    const html=el('liveRows').innerHTML;
    for(const row of rows)assert.equal(html.includes(row.card.name),expected.includes(row),row.card.name);
  };
  read(1,rows.slice(0,2),rows.slice(0,2));
  read(1,rows.slice(1,4),rows.slice(0,4));
  // An unseen results screen and a clipped Round 2 header, same 15.5.
  read(0,rows.slice(4,6),rows.slice(4,6));
  assert.match(el('liveTitle').textContent,/current frame only/);
  read(0,rows.slice(6,8),rows.slice(6,8));
  read(2,rows.slice(8),rows.slice(8));
  read(0,[],[]);
  assert.ok(el('reviewLive').disabled);
  read(0,rows.slice(0,2),rows.slice(0,2));
  read(3,rows.slice(4,6),rows.slice(4,6));
  el('reviewLive').onclick();window.overlayEnded();
  assert.match(el('count').innerHTML,/2 \/ 10/);
  assert.doesNotMatch(el('rows').innerHTML,/LaMarcus Aldridge/);
});

test('Finishers is review-only and never silently changes live or imported rates',()=>{
  for(const granted of [true,false]){
    const {window,el,messages}=panel(granted);
    const {roster}=Chalk.prepare(require('../build/overlay-data.json'));
    const [card]=Chalk.readText('Giannis Antetokou… 2015-20 Fast Med Low',roster).cards;
    el('dashboard').onclick();
    el('view').onclick();
    el('sample').value='finishers';el('sample').onchange();
    assert.equal(Chalk.analyze(roster,card,16.5,'finishers').exact.n,0);
    el('return').onclick();
    assert.match(el('notice').textContent,/Review only.*Finishers/);
    el('attach').onclick();
    const attach=messages.at(-1);
    assert.equal(attach.action,granted?'attach':'choose');
    assert.equal(attach.sample,'rs');
    window.overlayStatus('Connected · Reading Chalkboard…');
    const reading=Chalk.analyze(roster,card,16.5,attach.sample).exact;
    window.liveFrame([{card,line:16.5,...reading}],3,false);
    window.overlayStatus('Connected · 1 rate over 16.5');
    assert.match(el('notice').textContent,/Live.*Regular season · 5\+ min/);
    el('viewStats').onclick(); // over/n is one of the Stats (1.14.3)
    assert.match(el('liveRows').innerHTML,/9\/12/);
    el('reviewLive').onclick();window.overlayEnded();
    assert.equal(el('sample').value,'rs');
    assert.match(el('rows').innerHTML,/9 \/ 12/);
  }
});

test('history coverage counts zero clears, separates Est and clears stale live summaries',()=>{
  const {window,el,detail}=panel(true);
  el('dashboard').onclick();
  window.lensResult({text:'Line 15.5\nKobe Bryant 2005-10 Med Elite Med'});
  assert.match(el('coverage').textContent,/1 rated · history median 100.0%/);
  assert.match(el('poolNote').title,/hidden game and later games/);
  assert.match(el('poolNote').textContent,/matched history/);
  assert.doesNotMatch(el('rows').innerHTML,/Est /);
  const history=el('coverage').textContent;
  el('sort').value='estimate';el('sort').onchange();
  assert.match(el('poolNote').textContent,/Experimental Est/);
  assert.match(el('rows').innerHTML,/Check PPG.*13 \/ 13.*100% hist/);
  assert.equal(el('coverage').textContent,history);
  detail(0);
  assert.match(el('sheet').innerHTML,/Omitting one of .*seasons.*7.7 percentage points/);
  el('gameDate').value='2010-01-03';el('gameDate').onchange();
  assert.match(el('sheet').innerHTML,/Prior seasons only.*board still shows the full era/);
  el('return').onclick();el('attach').onclick();window.overlayStatus('Connected');
  // Real 0/4 and no-match histories. Synthetic 0/4 over another player's
  // high score is now a deliberate mismatch, covered separately.
  const {roster}=Chalk.prepare(require('../build/overlay-data.json'));
  const {cards}=Chalk.readText('Andre Miller 2000-05 Slow Avg Low\nAndre Iguodala 2005-10 Slow Avg Low',roster);
  const rows=cards.map(card=>({card,line:15.5,...Chalk.analyze(roster,card,15.5).exact}));
  assert.deepEqual(rows.map(r=>[r.over,r.n]),[[0,5],[0,0]]);
  window.liveFrame(rows,1,false);
  assert.equal(el('liveCoverage').hidden,false);
  assert.equal(el('liveCoverage').textContent,'1 rated · 1 unrated · history median 0.0% · 1 under 10 games');
  window.liveFrame([],1,false);
  assert.equal(el('liveCoverage').hidden,true);
  el('liveEst').checked=true;
  window.overlayEnded();
  assert.equal(el('liveEst').checked,false);
  assert.equal(el('liveCoverage').textContent,'');
});

test('Kenyon Martin shows the same-minutes mean without rounding the model, archive or selected input',()=>{
  const {calculation,el,window,detail}=panel(true);
  const {roster,thresholds}=Chalk.prepare(require('../build/overlay-data.json'));
  const board=require('../build/evaluations.json').boards.find(b=>b.source==='S35'&&b.run==='H01'&&b.round===1);
  const original=JSON.stringify(board),offer=board.offers.find(o=>o.name==='Kenyon Martin');
  assert.deepEqual([offer.ppg,offer.est,offer.over,offer.n],[15.2,'72.7',9,12]);
  for(const ppg of [offer.ppg,null]){
    const {card,result:r}=Journal.reconstruct(Chalk,roster,{...offer,ppg},board.line);
    const before=JSON.stringify(r);
    const html=calculation(card,r,board.line,'rs',thresholds[card.era],'');
    // 1.14.3: one more of his 2000–05 games is on true playing time and in his Med minutes (136 games, 15.77 before).
    assert.match(html,/Same-minutes mean · 137 games.*≈ 15\.79 PPG/);
    assert.match(html,/≈ means approximate/);
    assert.doesNotMatch(html,/15\.788321/);
    assert.equal(r.base.mean,15.172804532577903);
    assert.equal(r.assessment.ppg,15.788321167883211);
    // With or without the printed PPG, Est is the same.
    assert.match(html,/Used by Est · same minutes.*≈ 15\.79 PPG/);
    assert.equal(r.assessment.rate,0.7333147004534335);
    assert.match(html,/W = Σ\(weight × cleared\) \/ Σ\(weight\) = 70\.7%/);
    assert.match(html,/SD 2\.9 for pace and 0\.4 for defense/);
    assert.match(html,/true playing time/);assert.doesNotMatch(html,/NBA\.com rating/);
    assert.equal(JSON.stringify(r),before);
  }
  assert.equal(JSON.stringify(board),original);
  el('dashboard').onclick();
  window.lensResult({text:'Line 13.5\nKenyon Martin 2000-05 Slow Weak Med'});
  detail(0);
  assert.doesNotMatch(el('sheet').innerHTML,/15\.172804/);
  el('showGames').onclick();
  assert.match(el('evidence').innerHTML,/Sample mean ≈ 15\.17 PPG/);
  assert.doesNotMatch(el('evidence').innerHTML,/15\.172804/);
});
test('native History bookmark restores only a board, drops reveals and clears on exit',()=>{
  const {el,messages}=panel(false);
  el('homeHistory').onclick();
  el('scope').value='S35';el('scope').onchange();
  el('newer').onclick();
  const state=messages.at(-1);
  assert.equal(state.action,'bookmark');
  assert.deepEqual(Object.keys(state.value).sort(),['board','scope']);
  assert.equal(state.value.scope,'S35');
  assert.match(state.value.board,/^archive:\d+$/);
  const fresh=panel(false);
  fresh.window.restorePanel(state.value,false);
  assert.equal(fresh.el('past').hidden,false);
  assert.equal(fresh.el('pastBoard').value,'1');
  assert.equal(fresh.el('pastRows').innerHTML,el('pastRows').innerHTML);
  assert.equal(fresh.el('sheet').innerHTML,'');
  assert.deepEqual(fresh.messages.map(m=>m.action),['bookmark']);
  fresh.el('activeView').onclick();
  assert.equal(fresh.messages.at(-1).value,undefined);
  const lost=panel(false);
  lost.window.restorePanel({scope:'Local',board:'local:missing'},true);
  assert.match(lost.el('storageWarning').textContent,/Previous board unavailable/);
  assert.equal(lost.el('pastRows').innerHTML,'');
});
module.exports={panel};
// 1.14.1: the need line is the only go-on line, the tick is gone and Est shows
// only with its switch on.
test('no go-on verdict and no tick, the need line on the Board view, Est only when compared',()=>{
  const verdict=/Favors (climb|cash)|Break-even ·|top (H|Est|Typical) |Assessed only/;
  const html=fs.readFileSync(__dirname+'/panel.html','utf8');
  assert.doesNotMatch(html,/confirmLive|confirmOffers|All 10 are current/);
  assert.match(html,/title="Est is experimental and ranks the cards by itself\. On live round 2-4 picks it ran about 10 points above results\."/);
  // Live, every round and both modes: nothing in the status, and no Est on the rows.
  for(let round=1;round<=8;round++)for(const ev of [false,true]){
    const p=offered(round,15.5);p.choose(ev);
    times(4,()=>p.show({},p.rows,round,{picks:[round===1?2:1]}));
    assert.doesNotMatch(p.el('liveStep').textContent+p.el('liveBasis').textContent,verdict);
    assert.equal(p.el('liveStep').textContent,round===1?'No cash yet · need 2 hits from different teams':'');
    assert.doesNotMatch(p.el('liveRows').innerHTML,/Est /);
    assert.doesNotMatch(p.el('liveBasis').textContent,/\$/);
  }
  const est=offered(2,15.5);est.el('liveEst').checked=true;times(4,()=>est.show());
  const rows=est.html().split('<div class="liveRow"').slice(1);
  assert.ok(rows.every(r=>/class="experimental [^"]*">Est /.test(r)));
  assert.match(est.el('liveKey').textContent,/★ Best Est/);
  // Status texts that hold no % stay.
  const unknown=offered(2,15.5);times(3,()=>unknown.show({},unknown.rows,0));
  assert.doesNotMatch(unknown.el('liveStep').textContent,verdict);
  // While cards are still being read, the basis says so.
  const reading=offered(2,15.5);reading.show({},reading.rows.slice(0,4));
  assert.equal(reading.el('liveBasis').textContent,'Typical 4/10');
  // The Math sheet: both needs, each ranked card's whole Typical, no "Suppose p".
  const math=offered(2,15.5);times(4,()=>math.show());
  math.el('liveMath').onclick();
  const sheet=math.el('sheet').innerHTML;
  assert.match(sheet,/<b>Play safe needs 62%\+<\/b>\. Max EV needs 57%\+\./);
  // 1.14.4 (math checks, every-number audit): the needs look ahead at real top-pick rates; no one-step figure.
  assert.match(sheet,/if later rounds pass as often as the top pick really did on Dec 19–20 \(254 games: R2 65%, R3 65%, R4 62%, R5 53%, R6–R8 36%\)/);
  assert.doesNotMatch(sheet,/One step|usual best Typical/);
  assert.match(sheet,/No tip doesn’t mean go on/);
  assert.match(sheet,/Typical matched fair R2\+ cards \(56\.3% shown, 55\.3% cleared\), but the top pick ran high: 66\.1% shown and 64\.1% passed on R2–R4, 54\.2% and 46\.0% from R5; H ran about 6 points high and Est about 4 on R2–R4 picks\./);
  assert.doesNotMatch(sheet,/Suppose p equals|calibrated odds|Confirm all 10/);
  const roster=Chalk.prepare(require('../build/overlay-data.json')).roster,Realistic=require('./realistic.cjs'),L=require('./ladder.cjs');
  for(const r of math.rows){
    const a=Chalk.analyze(roster,r.card,15.5);
    if(a.exact.n<L.leastMatches){assert.ok(sheet.includes(r.card.name.replace(/'/g,'&#39;')+'</span><b>not ranked'),r.card.name);continue;}
    // The raw Typical against the raw need, written as the strip writes them (numbers audit 2, S2).
    const v=Realistic.rate(a.player,r.card,15.5,2),t=Realistic.whole(v),under=v<Realistic.needs('safe',2);
    assert.match(sheet,new RegExp('Typical '+(under===(t<62)?t+'%':'\\d+\\.\\d%')+' · '+(under?'below need':'at or above need')),r.card.name);
  }
  // The Board view: the need line in its status, for the chosen mode.
  const {window,el,run}=panel(true);
  const {boards}=Chalk.prepare(require('../build/overlay-data.json'));
  el('dashboard').onclick();
  const raw=boards[3].cards.map(c=>c.name+' '+c.era+'-'+(c.era+5)+' '+c.pace+' '+c.defense+' '+c.minutes).join('\n');
  window.lensResult({text:'Round 2 CASH OUT 1.25X Next payout 2X Make 1 pick\nLine 15.5\n'+raw});
  assert.equal(el('step').textContent,'Holding $6.25 · Play safe needs 62%+');
  el('tipEV').checked=true;el('tipSafe').checked=false;el('tipEV').onchange();
  assert.equal(el('step').textContent,'Holding $6.25 · Max EV needs 57%+');
  assert.doesNotMatch(el('step').textContent+el('basis').textContent,verdict);
  el('plan').value='other';el('plan').onchange();
  assert.equal(el('step').textContent,'Schedule unverified or changed · unavailable');
  el('plan').value='guide';el('offerRound').value='1';el('offerRound').onchange();
  assert.equal(el('step').textContent,'Entry needs two picks · no comparison'); // the board says Make 1 pick
  el('offerRound').value='9';el('offerRound').onchange();
  assert.equal(el('step').textContent,'R8 banked · ladder complete');
  assert.equal(run("typeof $('confirmOffers').onchange"),'undefined');
});

// 1.14.3: the live panel reads best first, with the rest a switch away.
const memory=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),
  key:i=>[...m.keys()][i]??null,get length(){return m.size;},clear:()=>m.clear(),map:m};};
const slots=html=>html.split('<div class="liveRow"').slice(1).map(r=>Number(r.match(/^(?: data-rank="\w+")? data-slot="(\d)"/)[1]));
test('best first: the rows follow the star, Board order brings back the read order and is remembered',()=>{
  const roster=Chalk.prepare(require('../build/overlay-data.json')).roster,Realistic=require('./realistic.cjs'),L=require('./ladder.cjs');
  for(const [round,line] of [[1,15.5],[2,15.5],[4,20.5],[5,25.5],[8,35.5]]){
    const store=memory(),p=offered(round,line,3,store);
    times(3,()=>p.show({},p.rows,round,{picks:[round===1?2:1]}));
    // The star's own order, worked out here: whole Typical, then H in tenths, then the card read first.
    const tenths=v=>Number((100*v).toFixed(1).replace('.',''));
    const keys=p.rows.map(r=>{
      const a=Chalk.analyze(roster,r.card,line),t=Realistic.rate(a.player,r.card,line,round);
      return a.exact.n>=L.leastMatches&&L.probability(a.exact.rate)&&L.probability(t)?[L.whole(t),tenths(a.exact.rate)]:null;
    });
    const want=keys.map((k,i)=>i).sort((a,b)=>!keys[a]||!keys[b]?(keys[a]?-1:keys[b]?1:a-b):keys[b][0]-keys[a][0]||keys[b][1]-keys[a][1]||a-b);
    assert.deepEqual(slots(p.html()),want,'R'+round);
    assert.match(p.html().split('<div class="liveRow"')[1],/^ data-rank="top"/);
    // The same marks and values as in board order; only the order changes.
    const sorted=p.html().split('<div class="liveRow"').slice(1).sort((a,b)=>slots('<div class="liveRow"'+a)[0]-slots('<div class="liveRow"'+b)[0]);
    p.el('viewOrder').onclick();
    assert.deepEqual(slots(p.html()),[0,1,2,3,4,5,6,7,8,9]);
    assert.deepEqual(p.html().split('<div class="liveRow"').slice(1),sorted);
    assert.equal(JSON.parse(store.getItem('chalk.lens.view')).order,true);
    // A new panel keeps it.
    const q=offered(round,line,3,store);times(3,()=>q.show({},q.rows,round,{picks:[round===1?2:1]}));
    assert.deepEqual(slots(q.html()),[0,1,2,3,4,5,6,7,8,9]);
    q.el('viewOrder').onclick();
    assert.deepEqual(slots(q.html()),want);
  }
  // A card that cannot be ranked goes last, whatever its place on the board.
  const p=offered(2,15.5);
  times(3,()=>p.show({0:{...p.rows[0],card:{...p.rows[0].card,pace:Chalk.bands.pace.find(v=>v!==p.rows[0].card.pace)}}}));
  assert.equal(slots(p.html()).at(-1),0);
  assert.match(p.html(),/data-slot="0"[^>]*>[^]*Score mismatch<\/b><\/div><\/div>$/);
});
test('the strip: what it waits for, the best pick against the need, and Needs with every round',()=>{
  const roster=Chalk.prepare(require('../build/overlay-data.json')).roster,Realistic=require('./realistic.cjs'),L=require('./ladder.cjs');
  const p=offered(2,15.5);
  p.show({},p.rows.slice(0,4));
  assert.equal(p.el('liveWait').hidden,false);
  assert.equal(p.el('liveWait').textContent,'Reading 4 of 10 cards');
  assert.equal(p.el('liveBest').innerHTML,'');assert.equal(p.el('liveMeter').hidden,true);
  p.show();
  assert.equal(p.el('liveWait').textContent,'Checking the board…'); // one frame of ten is not yet steady
  times(2,()=>p.show());
  assert.equal(p.el('liveWait').hidden,true);
  assert.equal(p.tip(),'Holding $6.25 · Play safe needs 62%+');
  // Best: the highest Typical among cards with 5+ matched games, the starred headline.
  const best=Math.max(...p.rows.map(r=>{const a=Chalk.analyze(roster,r.card,15.5);
    return a.exact.n>=L.leastMatches?Realistic.whole(Realistic.rate(a.player,r.card,15.5,2)):-1;}));
  assert.equal(p.el('liveBest').innerHTML,'Best <b>'+best+'%</b>');
  assert.equal(p.el('liveMeter').hidden,false);
  assert.match(p.html().split('<div class="liveRow"')[1],new RegExp('class="typical"[^>]*>'+best+'%<'));
  // 1.14.4 (UI audit S4): a reset leaves no round on the pill and one idle title.
  assert.equal(p.el('liveMove').textContent,'R2');
  p.el('clearLive').onclick();
  assert.equal(p.el('liveMove').textContent,'');
  assert.equal(p.title(),'Show the line and full cards');
  p.show();times(2,()=>p.show());
  // A PPG not read yet is named as the wait.
  const q=offered(2,15.5);times(3,()=>q.show({3:{...q.rows[3],card:{...q.rows[3].card,ppg:null}}}));
  assert.equal(q.tip(),'');assert.match(q.el('liveWait').textContent,/^A PPG is not read yet/);
  assert.match(q.html(),/class="ppgTag">Check PPG/);
  // Needs: both modes against the best, and the needs of every round.
  assert.equal(p.el('liveNeeds').hidden,true);
  const sent=p.messages.length;
  p.el('viewNeeds').onclick();
  assert.equal(p.el('liveNeeds').hidden,false);
  // Above or short by the raw chances (every-number audit L4), in whole points.
  const top=Math.max(...p.rows.map(r=>{const a=Chalk.analyze(roster,r.card,15.5);return a.exact.n>=L.leastMatches?Realistic.rate(a.player,r.card,15.5,2):-1;}));
  const needs=p.el('needsBody').innerHTML,gap=m=>{const d=100*(top-Realistic.needs(m,2)),n=Math.round(Math.abs(d));return d>=0&&n===0?' · best is at the need':' · best is '+(n||'just')+(d>=0?' above':' short');};
  assert.ok(needs.includes('Play safe needs <b>62%+</b>'+gap('safe')),needs);
  assert.ok(needs.includes('Max EV needs <b>57%+</b>'+gap('ev')),needs);
  assert.ok(needs.includes('<th>Max EV</th>'),needs);
  const want={safe:[62,64,62,60,59,56,70],ev:[57,59,60,55,50,40,50]},held=['$6.25','$10','$16.25','$27.50','$50','$100','$250'];
  for(let r=2;r<=8;r++)assert.ok(needs.includes('<tr'+(r===2?' class="now"':'')+'><td>R'+r+'</td><td>'+held[r-2]+'</td><td>'+want.safe[r-2]+'%</td><td>'+want.ev[r-2]+'%</td></tr>'),'R'+r);
  assert.equal(p.messages.length,sent); // a switch sends nothing out
  // The tip still names its mode, and the chosen mode is marked in Needs.
  p.choose(true);assert.match(p.el('needsBody').innerHTML,/needRow chosen"><i class="key ev">/);
  // R1: the table only, no mode to choose, the both-clear line instead of a need.
  const first=offered(1,15.5);first.el('viewNeeds').onclick();times(3,()=>first.show({},first.rows,1,{picks:[2]}));
  assert.equal(first.el('cashTip').hidden,true);assert.equal(first.el('liveMeter').hidden,true);
  assert.match(first.tip(),/^<b>Pick 2 · both must clear/);
  assert.match(first.el('needsBody').innerHTML,/^<p class="needRow">R1 pays nothing yet/);
});
test('My picks: from the ladder book by player and era, asked once, never per frame',async()=>{
  const p=offered(2,15.5),[a,b]=p.rows.map(r=>r.card);
  let asked=0;
  p.window.Book.players=()=>{asked++;return Promise.resolve({players:[{pid:a.pid,era:a.era,picked:3,passed:2,failed:1,open:0},
    {pid:b.pid,era:b.era,picked:1,passed:0,failed:0,open:1}]});};
  times(3,()=>p.show());
  assert.doesNotMatch(p.html(),/You:/);
  p.el('viewMine').onclick();
  assert.equal(asked,1);
  await new Promise(r=>setImmediate(r));
  const row=c=>p.html().split('<div class="liveRow"').find(r=>r.includes('>'+c.name.replace(/'/g,'&#39;')+'<')||r.includes('>'+c.name.replace(/'/g,'&#39;')));
  assert.match(row(a),/class="mine" title="You picked [^"]+ 3 times: 2 cleared, 1 missed\. [^"]*">You: 3 picks · 2✓ 1✗</);
  assert.match(row(b),/>You: 1 pick · 0✓ 0✗ 1 open</);
  assert.equal((p.html().match(/>You: —</g)||[]).length,8);
  times(20,()=>p.show());
  assert.equal(asked,1);
  // After results it asks again a few seconds later, at most once a minute.
  p.window.liveFrame([],0,true);p.tick(5000);assert.equal(asked,1);
  p.run('picks.at=0');p.window.liveFrame([],0,true);p.tick(3000);assert.equal(asked,1);p.tick(1000);assert.equal(asked,2);
  // A book that is off says so on each card.
  const q=offered(2,15.5);q.window.Book.players=()=>Promise.resolve({error:'The ladder book is off.'});
  times(3,()=>q.show());q.el('viewMine').onclick();await new Promise(r=>setImmediate(r));
  assert.equal((q.html().match(/>You: unavailable</g)||[]).length,10);
});
test('Real odds: off at first, a table by round from the ladder book, thin rounds say not enough yet',async()=>{
  const p=offered(3,15.5);
  let asked=0;
  const rounds=[[1,195,53],[2,129,71],[3,81,44],[4,51,31],[5,27,24],[6,10,15],[7,2,7],[8,1,1]].map(([round,passed,lost])=>{
    const games=passed+lost;return {round,passed,lost,games,rate:games>=30?passed/games:null,reach:null};});
  let reach=1;for(const r of rounds){r.reach=reach;reach=reach!=null&&r.rate!=null?reach*r.rate:null;}
  p.window.Book.rounds=()=>{asked++;return Promise.resolve({rounds,all8:null,left_out:3,minimum:30,since:1});};
  times(3,()=>p.show());
  assert.equal(p.run('view').real,false);
  assert.equal(p.el('liveReal').hidden,true);
  assert.equal(asked,0);
  const sent=p.messages.length;
  p.el('viewReal').onclick();
  assert.equal(asked,1);
  await new Promise(r=>setImmediate(r));
  times(1,()=>p.show());
  const table=p.el('liveReal').innerHTML;
  assert.equal(p.el('liveReal').hidden,false);
  // With 95% ranges (math check, Dec 20): Wilson for a round, delta method for reach. 195/248 is ±5, as the check found.
  const pm=n=>'<small class="pm"> ±'+n+'</small>';
  assert.ok(table.includes('<tr><td>R1</td><td>79%'+pm(5)+'</td><td>100%</td><td>248</td></tr>'),table);
  assert.ok(table.includes('<tr><td>R2</td><td>65%'+pm(7)+'</td><td>79%'+pm(5)+'</td><td>200</td></tr>'),table); // 129/200 = 64.5% rounds up
  // The live board's round is marked.
  assert.ok(table.includes('<tr class="now"><td>R3</td><td>65%'+pm(8)+'</td><td>51%'+pm(6)+'</td><td>125</td></tr>'),table);
  assert.ok(table.includes('<tr><td>R5</td><td>53%'+pm(13)+'</td>'),table);
  assert.ok(table.includes('<tr><td>R6</td><td class="few">not enough yet</td><td>11%'+pm(4)+'</td><td>25 of 30</td></tr>'),table);
  assert.match(table,/±: the 95% range from that many rounds/);
  assert.ok(table.includes('<tr><td>R7</td><td class="few">not enough yet</td><td>—</td><td>9 of 30</td></tr>'),table);
  assert.match(table,/3 rounds have no result read and are left out/);
  // Asked once, never per frame; again a few seconds after results, at most every 20 s.
  times(10,()=>p.show());assert.equal(asked,1);
  p.run('real.at=0');p.window.liveFrame([],0,true);p.tick(3000);assert.equal(asked,1);p.tick(1000);assert.equal(asked,2);
  // A result sooner than 20 s after the last ask is not dropped: it asks once the 20 s are up (UI audit 1.14.4).
  await new Promise(r=>setImmediate(r));
  p.run('real.at=Date.now()-10000');p.window.liveFrame([],0,true);p.tick(4000);assert.equal(asked,2);
  assert.notEqual(p.run('real.timer'),null);
  p.run('real.at-=20000');p.tick(10000);assert.equal(asked,3);
  // One that comes while the book is still answering asks again after it.
  p.run('real.at=0;real.asking=true');p.window.liveFrame([],0,true);p.tick(4000);assert.equal(asked,3);
  p.run('real.asking=false');p.tick(4000);assert.equal(asked,4);
  // Display only: nothing goes to the overlay.
  assert.equal(p.messages.filter(m=>m.action!=='ladder').length,p.messages.slice(0,sent).filter(m=>m.action!=='ladder').length);
  // A book that is off says so.
  const q=offered(2,15.5);q.window.Book.rounds=()=>Promise.resolve({error:'The ladder book is off.'});
  times(3,()=>q.show());q.el('viewReal').onclick();await new Promise(r=>setImmediate(r));times(1,()=>q.show());
  assert.match(q.el('liveReal').innerHTML,/Your real odds: The ladder book is off\./);
});
test('Edge estimates (1.14.5): off at first, under ⋯, under the cards, the R4 rule from the test counts, your own runs from the book, display only',async()=>{
  const store=memory(),p=offered(3,15.5,3,store);
  let asked=0,rounds=[[1,195,53],[2,129,71],[3,81,44],[4,51,31],[5,27,24],[6,10,15],[7,2,7],[8,1,1]];
  const book=list=>{
    const r=list.map(([round,passed,lost])=>{const games=passed+lost;return {round,passed,lost,games,rate:games>=30?passed/games:null,reach:null};});
    let reach=1;for(const x of r){x.reach=reach;reach=reach!=null&&x.rate!=null?reach*x.rate:null;}
    return {rounds:r,all8:null,left_out:0,minimum:30,since:1};
  };
  p.window.Book.rounds=()=>{asked++;return Promise.resolve(book(rounds));};
  times(3,()=>p.show());
  assert.equal(p.run('view').edge,false);
  assert.equal(p.el('liveEdge').hidden,true);
  assert.equal(asked,0);
  // A menu switch under ⋯, after the cards in the page, so it never moves the strip or the list.
  const page=fs.readFileSync(__dirname+'/panel.html','utf8');
  assert.match(page,/<button id="viewEdge" class="menuItem toggle" role="menuitemcheckbox" aria-pressed="false"[^>]*>Edge estimates<\/button>/);
  assert.ok(page.indexOf('id="liveEdge"')>page.indexOf('id="liveRows"'));
  assert.ok(page.indexOf('id="viewEdge"')<page.indexOf('id="liveBody"'));
  const before=p.html(),sent=p.messages.filter(m=>m.action!=='ladder').length;
  p.el('viewEdge').onclick();
  assert.equal(p.run('view').edge,true);
  assert.equal(p.el('liveEdge').hidden,false);
  assert.equal(asked,1);
  await new Promise(r=>setImmediate(r));
  const box=p.el('liveEdge').innerHTML;
  // Back per $1 for the R4 rule from every decided round known (edge audit B, S1): night 114% (108% from games whose R1 was saved), day 86%, both 98–101%.
  assert.match(box,/^<p class="edgeLead"><b>If you play:<\/b> take the ★ \(on R1 the top two\) and cash out after R4, at 5\.5x\. So far that about breaks even, not proven, and about 4 runs in 5 lose the entry\.<\/p>/);
  assert.match(box,/Night 254 games, Day 207 games, Both 461 games \(night of Dec 19–20, Dec 20 by day\)/);
  assert.ok(box.includes('<tr><td>Night</td><td>108–114%</td><td>81–141%</td><td>68–82%</td></tr>'),box);
  assert.ok(box.includes('<tr><td>Day</td><td>86%</td><td>60–113%</td><td>13%</td></tr>'),box);
  assert.ok(box.includes('<tr class="now"><td>Both</td><td>98–101%</td><td>79–121%</td><td>38–52%</td></tr>'),box);
  assert.equal(p.run('edgeBack(EDGE.tests[0].clears).toFixed(4)'),'1.1436');
  assert.equal(p.run('edgeBack(EDGE.tests[2].clears).toFixed(4)'),'1.0140');
  assert.equal(p.run('EDGE.tests[2].clears.map((r,i)=>r.map((v,j)=>v-EDGE.tests[0].clears[i][j]-EDGE.tests[1].clears[i][j])).flat().join()'),'0,0,0,0,0,0,0,0');
  assert.equal(p.run('EDGE.tests[2].low.map((r,i)=>r.map((v,j)=>v-EDGE.tests[0].low[i][j]-EDGE.tests[1].clears[i][j])).flat().join()'),'0,0,0,0,0,0,0,0');
  // The day test, the only check since the night picked the rule, is named (edge audit B, S2); the needs are the night's (both audits).
  assert.match(box,/The night test picked this rule; the day test, the only check since, gave back 86%\./);
  assert.match(box,/Lens’s cash-out needs still use the night’s rates \(about 64%\) until the long test\./);
  assert.doesNotMatch(box,/Best rule measured|use the real rates/);
  assert.match(box,/Settling it takes thousands more games/);
  assert.match(box,/Rewind’s rules ban bots and automated play/);
  // Your own runs: the same rule at your R1–R4 rates (the night counts here: 112%).
  assert.match(box,/Your own runs: the same rule at your own R1–R4 rates would give back 112% ±\d+ \(rough: from your ladder book\)\./);
  // Too few rounds at R4: it says what it waits for.
  rounds=rounds.map(([r,w,l])=>r===4?[4,10,9]:[r,w,l]);
  p.run('real.at=0');p.window.liveFrame([],0,true);p.tick(4000);await new Promise(r=>setImmediate(r));
  assert.equal(asked,2);
  assert.match(p.el('liveEdge').innerHTML,/Your own runs: shows here once your ladder book has 30 rounds played to a result at each of R1–R4 \(Odds shows your rates\)\./);
  // Display only: the cards, the badges and the ★ are as before, and nothing goes to the overlay.
  times(1,()=>p.show());
  assert.equal(p.html(),before);
  assert.equal(p.messages.filter(m=>m.action!=='ladder').length>=sent,true);
  assert.deepEqual(p.messages.slice(sent).filter(m=>m.action==='flashCard'),[]);
  // Remembered, and the Odds table stays off.
  assert.equal(JSON.parse(store.getItem('chalk.lens.view')).edge,true);
  assert.equal(p.el('liveReal').hidden,true);
  const q=offered(2,15.5,3,store);q.window.Book.rounds=()=>Promise.resolve({error:'The ladder book is off.'});
  times(3,()=>q.show());q.run('loadReal()');await new Promise(r=>setImmediate(r));
  assert.equal(q.el('liveEdge').hidden,false);
  assert.match(q.el('liveEdge').innerHTML,/Your own runs: The ladder book is off\./);
  // Off again: hidden.
  p.el('viewEdge').onclick();assert.equal(p.el('liveEdge').hidden,true);
});
test('text size: steps from 85% to 140%, 110% to start, remembered, with ⌘+ ⌘− and ⌘0',()=>{
  const store=memory(),p=panel(true,store);
  assert.equal(p.style['--text'],'1.1');assert.equal(p.el('textSize').textContent,'110%');
  p.el('textBigger').onclick();p.el('textBigger').onclick();
  assert.equal(p.style['--text'],'1.3');assert.equal(store.getItem('chalk.lens.textsize'),'1.3');
  const key=(k,mods={})=>{let stopped=false;p.fire('keydown',{key:k,metaKey:true,...mods,preventDefault:()=>{stopped=true;}});return stopped;};
  assert.equal(key('='),true);assert.equal(p.el('textSize').textContent,'140%');
  key('+');key('+');assert.equal(p.style['--text'],'1.4');assert.equal(p.el('textBigger').disabled,true);
  key('0');assert.equal(p.style['--text'],'1.1');
  for(let i=0;i<6;i++)key('-');
  assert.equal(p.style['--text'],'0.85');assert.equal(p.el('textSmaller').disabled,true);
  // Other keys and other modifiers are left alone.
  assert.equal(key('='),true);assert.equal(key('r'),false);assert.equal(key('=',{altKey:true}),false);
  assert.equal(p.style['--text'],'0.92');
  const q=panel(true,store);assert.equal(q.style['--text'],'0.92');assert.equal(q.el('textSize').textContent,'92%');
  // A stored value that is not one of the steps is ignored.
  store.setItem('chalk.lens.textsize','3');assert.equal(panel(true,store).style['--text'],'1.1');
});
test('the ⋯ menu and the switches: no frame needed, Escape closes it, Stop closes it',()=>{
  const p=offered(2,15.5);times(3,()=>p.show());
  p.el('liveMore').onclick();assert.equal(p.el('liveMenu').hidden,false);
  p.fire('keydown',{key:'Escape',preventDefault(){}});assert.equal(p.el('liveMenu').hidden,true);
  p.el('liveMore').onclick();p.window.overlayEnded();assert.equal(p.el('liveMenu').hidden,true);
  // Stats brings back the details 1.14.2 showed on every card.
  const q=offered(4,20.5);times(3,()=>q.show());
  for(const id of ['viewStats','viewMine','viewNeeds','viewOrder'])assert.equal(q.run('view')[id.slice(4).toLowerCase()],false);
  q.el('viewStats').onclick();
  assert.match(q.html(),/class="meta">[^<]+ · [0-9.]+ PPG · <span class="hints">/);
  assert.match(q.html(),/Pts SD/);
  q.el('viewStats').onclick();
  assert.doesNotMatch(q.html(),/Pts SD|class="meta"/);
});

// 1.14.3: click a live card and its badge blinks on the game (the overlay
// finds the card itself and checks its marks are on screen).
test('click a live card to find it on the game: one message, nothing else changes',()=>{
  const p=offered(2,15.5);times(3,()=>p.show());
  const before=p.html();
  const row=slot=>{const r={dataset:{slot:String(slot)},offsetWidth:0,added:[],
    classList:{remove(){},add:c=>r.added.push(c),contains:c=>c==='liveRow'}};return r;};
  const click=(r,inButton=false)=>p.el('liveRows').on.pointerdown({target:{closest:sel=>sel.startsWith('button')?(inButton?{}:null):r}});
  p.messages.length=0;
  const four=row(4);click(four);
  assert.deepEqual(p.messages.map(m=>m.action),['flashCard']);
  const c=p.rows[4].card;
  assert.deepEqual(JSON.parse(JSON.stringify(p.messages[0].card)),{name:c.name,pace:c.pace,defense:c.defense,minutes:c.minutes,era:c.era,pid:c.pid,ppg:c.ppg});
  assert.deepEqual([...four.added],['found']);
  click(row(4),true);
  assert.equal(p.messages.length,1,'a button inside the card is not a find');
  click(null);click(row(12));
  assert.equal(p.messages.length,1,'outside a card, or no such card');
  const two=row(2);
  p.el('liveRows').on.keydown({key:'Enter',preventDefault(){},target:two});
  assert.equal(p.messages.at(-1).card.name,p.rows[2].card.name);
  assert.equal(p.html(),before,'the list itself does not change');
  assert.match(before,/data-slot="4" tabindex="0" title="[^"]+\nClick to find it on the game"/);
  // An identical frame leaves the rows as they are, so a press or a Tab focus survives it.
  const list=p.el('liveRows');let shown=list.innerHTML,writes=0;
  Object.defineProperty(list,'innerHTML',{configurable:true,get:()=>shown,set:v=>{writes++;shown=v;}});
  p.show();
  assert.equal(writes,0,'the same frame writes nothing');
  p.window.invalidateLive(p.run('liveGeneration')+1);
  click(row(4));
  assert.equal(p.messages.filter(m=>m.action==='flashCard').length,2,'a paused list finds nothing');
});

test('Compact list: under ⋯, the ★ and ◆ cards keep their marks and numbers, remembered',()=>{
  const storage=memory(),p=offered(5,25.5,3,storage);times(3,()=>p.show());
  const before=p.html();
  p.el('viewCompact').onclick();
  assert.equal(p.run('view').compact,true);
  assert.equal(JSON.parse(storage.getItem('chalk.lens.view')).compact,true);
  assert.equal(p.html(),before,'only the CSS changes: same rows, marks and numbers');
  const q=offered(5,25.5,3,storage);
  assert.equal(q.run('view').compact,true,'remembered on the next launch');
  q.el('viewCompact').onclick();
  assert.equal(JSON.parse(storage.getItem('chalk.lens.view')).compact,false);
});

// 1.14.3: Who is he. Teams, minutes and points by season in this era, from the
// card's own regular-season games of 5+ minutes. Off by default, also on hover.
test('Who: teams, minutes and PPG by season from the card’s own games, remembered',()=>{
  const storage=memory(),p=offered(5,25.5,3,storage);
  p.el('eraPoints').textContent=JSON.stringify(require('../build/era-points.json')); // as packaged
  times(3,()=>p.show());
  assert.doesNotMatch(p.html(),/class="whoLine"/);
  const {roster}=Chalk.prepare(require('../build/overlay-data.json'));
  const expected=c=>{
    const player=roster.find(r=>r.id===c.pid&&r.era===c.era);
    const games=player.games.filter(g=>g.phase==='RS'&&g.secs>=300);
    const by=new Map();for(const g of games)by.set(g.end,[...(by.get(g.end)||[]),g.points]);
    const ppg=[...by].sort((a,b)=>a[0]-b[0]).map(([,v])=>Math.round(v.reduce((s,x)=>s+x,0)/v.length));
    return {minutes:Math.round(games.reduce((s,g)=>s+g.secs,0)/games.length/60),ppg,teams:new Set(games.map(g=>g.team))};
  };
  // On hover without the switch.
  for(const r of p.rows){
    const e=expected(r.card),title=p.html().match(new RegExp('data-slot="'+p.rows.indexOf(r)+'"[^>]*title="([^"]*)"'))[1];
    assert.match(title,new RegExp(' · '+e.minutes+' min · PPG by season '+e.ppg.join(' · ')+'\n'),r.card.name);
  }
  p.el('viewWho').onclick();
  assert.equal(JSON.parse(storage.getItem('chalk.lens.view')).who,true);
  const lines=[...p.html().matchAll(/data-slot="(\d)"[\s\S]*?<small class="whoLine">([^<]+)<\/small>/g)].map(([a,slot,text])=>[a,slot,text.replace(/&amp;/g,"&")]);
  assert.equal(lines.length,10);
  for(const [,slot,text] of lines){
    const e=expected(p.rows[+slot].card);
    const [teams,minutes,ppg]=text.split(' · ').reduce((a,part,i)=>i<2?[...a,part]:[a[0],a[1],(a[2]?a[2]+' · ':'')+part],[]);
    assert.equal(minutes,e.minutes+' min');
    assert.equal(ppg,'PPG by season '+e.ppg.join(' · '));
    for(const t of teams.replace(/ \+\d+ more$/,'').split(', '))assert.ok(e.teams.has(t.slice(0,3)),t);
    assert.match(teams,/^[A-Z]{3} \d{4}–\d{2}( & \d{4}–\d{2})*(, [A-Z]{3} \d{4}–\d{2}( & \d{4}–\d{2})*){0,2}( \+\d+ more)?$/);
  }
  // A player who left and came back shows both stretches (Allen Iverson, PHI).
  assert.match(p.html(),/Allen Iverson[\s\S]*?PHI 2005–07 &amp; 2009–10/);
});

// 1.14.5 (L6; math need audits A and B): a card just at or over the need puts
// the chosen mode's need in one decimal on the Math sheet; no such card, the
// other mode and a card under 5 games leave it whole; the Board view's top line
// says the same need; and every best reads the right way against its need.
test('Math sheet need in one decimal (1.14.5 L6): header, other mode, unranked cards, Board view top line',()=>{
  const {run,el}=panel(true);
  const sheet=(items,live,summary)=>{
    run('explainStep(3,true,"Typical",'+JSON.stringify(items)+','+live+','+JSON.stringify(summary)+')');
    return el('sheet').innerHTML;
  };
  const raw=run("Realistic.needs('safe',3)"),ev=run("needPercent('ev',3)"),whole=run("needPercent('safe',3)");
  const up=run("decimalNeed('safe',3)"),top=run("needText('safe',3)");
  assert.ok(whole>Math.ceil(raw*1000)/10,'safe R3 is a case where a whole best can read under an over-the-need card');
  // shownPair: just over, well over, just under.
  assert.deepEqual(JSON.parse(run('JSON.stringify(shownPair('+(raw+1e-4)+',"safe",3))')),{best:up.slice(0,-1),need:up,under:false,decimal:true});
  assert.equal(JSON.parse(run('JSON.stringify(shownPair(0.6349,"safe",3))')).best,'63.4%'); // audit B L2: not 63.5% under a 63% badge
  assert.deepEqual(JSON.parse(run('JSON.stringify(shownPair('+(raw-1e-4)+',"safe",3))')),{best:Math.round(100*(raw-1e-4))+'%',need:whole+'%+',under:true});
  // Every mode and round, a sweep around the need: the shown best is under the
  // shown need exactly when the raw Typical is under the raw need, and never
  // more than a tenth from the raw Typical.
  for(const mode of ['safe','ev'])for(let round=2;round<=8;round++){
    const need=run('Realistic.needs("'+mode+'",'+round+')');
    for(let k=-400;k<=400;k++){
      const v=need+k*5e-5,p=JSON.parse(run('JSON.stringify(shownPair('+v+',"'+mode+'",'+round+'))'));
      const b=parseFloat(p.best),n=parseFloat(p.need);
      assert.equal(p.under,v<need);
      assert.equal(b<n,p.under,mode+' R'+round+' '+v);
      if(p.decimal)assert.ok(Math.abs(b-100*v)<=0.1+1e-9,mode+' R'+round+' '+v);
    }
  }
  const over={card:{name:'Over'},rates:{n:40,Typical:raw+1e-4}},low={card:{name:'Low'},rates:{n:40,Typical:0.5}};
  // Board view: the top line and the header both in one decimal; Max EV stays whole.
  let html=sheet([over,low],false,top);
  assert.match(html,new RegExp('<b>Play safe needs '+up.replace(/[.+]/g,'\\$&')+'</b>\\. Max EV needs '+ev+'%\\+\\.'));
  assert.ok(html.includes('<div id="comparisonMath" data-scope="board"><p class="warning">'+top.replace(whole+'%+',up)+'</p>'),html);
  assert.ok(!html.includes(whole+'%+'),'no whole safe need left on the sheet');
  assert.match(html,new RegExp('Over</span><b>Typical '+up.slice(0,-1).replace('.','\\.')+' · at or above need'));
  assert.match(html,/Low<\/span><b>Typical 50% · below need/);
  // Live: no top line, the same header.
  html=sheet([over,low],true,'');
  assert.doesNotMatch(html,/class="warning"/);
  assert.match(html,new RegExp('<b>Play safe needs '+up.replace(/[.+]/g,'\\$&')+'</b>'));
  // No card needs a decimal: whole everywhere.
  html=sheet([low],false,top);
  assert.ok(html.includes('<p class="warning">'+top+'</p>')&&html.includes('<b>Play safe needs '+whole+'%+</b>'));
  // A card under 5 games just over the need is not ranked and doesn't switch it.
  html=sheet([{card:{name:'Few'},rates:{n:3,Typical:raw+1e-4}},low],false,top);
  assert.ok(html.includes('<b>Play safe needs '+whole+'%+</b>')&&html.includes('Few</span><b>not ranked'));
  // Max EV chosen: only Max EV can go decimal (EV R3 reads whole here), safe stays whole.
  el('tipEV').checked=true;
  html=sheet([over,low],false,run("needText('ev',3)"));
  assert.ok(html.includes('Play safe needs '+whole+'%+')&&!html.includes('Play safe needs '+up));
});
