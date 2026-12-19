// Exercise the packaged panel's bridge without triggering any macOS prompts.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Chalk=require('./model.cjs'),Journal=require('./journal.cjs');
function panel(granted){
  const elements={}, messages=[], classes=new Set();
  const getElementById=id=>elements[id]??={
    textContent:'',innerHTML:'',value:'',lastChild:{},disabled:false,
    classList:{remove(){},toggle(){}},add(){},setAttribute(){},querySelectorAll(){return [];}
  };
  getElementById('sample').value='rs';
  getElementById('sheet').showModal=()=>{};
  getElementById('timeline').lastElementChild={dataset:{game:0},setAttribute(){}};
  getElementById('data').textContent=JSON.stringify(require('../build/overlay-data.json'));
  getElementById('evaluations').textContent=JSON.stringify(require('../build/evaluations.json'));
  const window={webkit:{messageHandlers:{lens:{postMessage:m=>messages.push(m)}}},addEventListener(){}};
  const document={getElementById,body:{classList:{add:(...keys)=>keys.forEach(k=>classes.add(k)),remove:k=>classes.delete(k),
    contains:k=>classes.has(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)}}};
  const ctx=vm.createContext({window,document,Chalk,Journal,Ladder:require("./ladder.cjs"),Option:class{}});
  vm.runInContext(fs.readFileSync(__dirname+'/panel.js','utf8'),ctx);
  vm.runInContext(fs.readFileSync(__dirname+'/scenario.js','utf8'),ctx);
  vm.runInContext(fs.readFileSync(__dirname+'/review.js','utf8'),ctx);
  window.configureLens('test',true,granted);
  return {window,el:getElementById,messages,detail:ctx.detail,calculation:ctx.calculation};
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
  for(let i=0;i<10;i+=2){
    window.liveFrame(rows.slice(i,i+2),1,false);
    window.liveFrame(rows.slice(i,i+2),1,false);
    assert.match(el('liveTitle').textContent,new RegExp('^'+(i+2)+' / 10'));
  }
  for(const r of rows){
    assert.ok(el('liveRows').innerHTML.includes(r.card.name));
    assert.ok(el('liveRows').innerHTML.includes(r.over+'/'+r.n));
  }
  assert.match(el('liveTitle').textContent,/10 rated/);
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
  assert.match(el('liveTitle').textContent,/10 rated/);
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
  assert.match(el('liveTitle').textContent,/10 \/ 10.*1 rated.*rescan/);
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
    assert.match(el('notice').textContent,/Live.*All regular season/);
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
  assert.deepEqual(rows.map(r=>[r.over,r.n]),[[0,4],[0,0]]);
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

test('Kenyon Martin shows approximate sample PPG without rounding the model, archive or selected input',()=>{
  const {calculation,el,window,detail}=panel(true);
  const {roster,thresholds}=Chalk.prepare(require('../build/overlay-data.json'));
  const board=require('../build/evaluations.json').boards.find(b=>b.source==='S35'&&b.run==='H01'&&b.round===1);
  const original=JSON.stringify(board),offer=board.offers.find(o=>o.name==='Kenyon Martin');
  assert.deepEqual([offer.ppg,offer.est,offer.over,offer.n],[15.2,'72.7',9,12]);
  for(const ppg of [offer.ppg,null]){
    const {card,result:r}=Journal.reconstruct(Chalk,roster,{...offer,ppg},board.line);
    const before=JSON.stringify(r);
    const html=calculation(card,r,board.line,'rs',thresholds[card.era],'');
    assert.match(html,/Sample mean · 353 games.*≈ 15\.17 PPG/);
    assert.match(html,/≈ means approximate/);
    assert.doesNotMatch(html,/15\.172804/);
    assert.equal(r.base.mean,15.172804532577903);
    assert.equal(r.assessment.ppg,ppg??r.base.mean);
    if(ppg===null){
      assert.match(html,/Used by Est · sample.*≈ 15\.17 PPG/);
      assert.equal(r.assessment.rate,0.7266796012682283);
    }else{
      assert.match(html,/Used by Est · card.*15\.2 PPG/);
      assert.equal(r.assessment.rate,0.7269768970454488);
    }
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
