// Exercise the packaged panel's bridge without triggering any macOS prompts.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Chalk=require('./model.cjs');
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
  const window={webkit:{messageHandlers:{lens:{postMessage:m=>messages.push(m)}}},addEventListener(){}};
  const document={getElementById,body:{classList:{add:(...keys)=>keys.forEach(k=>classes.add(k)),
    contains:k=>classes.has(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)}}};
  const ctx=vm.createContext({window,document,Chalk,Option:class{}});
  vm.runInContext(fs.readFileSync(__dirname+'/panel.js','utf8'),ctx);
  window.configureLens('test',true,granted);
  return {window,el:getElementById,messages,detail:ctx.detail};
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
  assert.match(el('sheet').innerHTML,/37 \/ 39 cleared/);
  assert.match(el('sheet').innerHTML,/Sample SD 4.9 points/);
  const before=el('rows').innerHTML;
  el('gameDate').value='2010-01-03';
  el('gameDate').onchange();
  assert.match(el('dateResult').innerHTML,/15 points.*Excluded by defense.*104\.456.*Avg.*card Elite.*32:04/);
  el('gameDate').value='2009-12-12';
  el('gameDate').onchange();
  assert.match(el('dateResult').innerHTML,/16 points.*Included in matched history/);
  assert.equal(el('rows').innerHTML,before);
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
  assert.match(el('liveTitle').textContent,/10 \/ 10.*10 rated/);
  assert.doesNotMatch(el('liveRows').innerHTML,/2X|14\.3 PPG/);
  assert.match(el('liveRows').innerHTML,/Check PPG/);
  window.liveFrame([],1,false);
  assert.equal(el('liveRows').hidden,true);
  assert.equal(el('reviewLive').disabled,true);
  assert.match(el('liveTitle').textContent,/10 \/ 10.*paused/);
  window.liveFrame(rows.slice(0,2),1,false);
  assert.equal(el('liveRows').hidden,false);
  assert.equal(el('reviewLive').disabled,false);
  assert.match(el('liveTitle').textContent,/10 \/ 10.*10 rated/);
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
