// Exercise scripts from the signed resources. No browser, renderer, app or user storage.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const text=name=>fs.readFileSync(name,'utf8'),base='build/ChalkLens.app/Contents/Resources/';
const db=text(base+'Chalkboard.html'),lens=text(base+'ChalkLens.html');
const points=text('build/era-points.json'),rows=JSON.parse(points);
const rules=/Lower points SD.*own mean.*higher scorer or a better pick.*n − 1.*prediction/;
class Element{
  constructor(){this.children=[];this.value='';this.textContent='';this.options=[];}
  setAttribute(k,v){this[k]=v}
  get valueAsNumber(){return Number(this.value)}
  checkValidity(){return true}
  append(x){this.children.push(x)}
  insertRow(){return this.insertCell()}
  insertCell(){const el=new Element();this.append(el);return el}
  add(option){if(!this.options.length)this.value=option.value;this.options.push(option)}
  replaceChildren(...options){this.value='';this.children=[];this.options=[];options.forEach(x=>this.add(x))}
}
function explorer(broken=false){
  const el={},get=id=>el[id]??=new Element();
  const nav=['games','players','rounds'].map(view=>Object.assign(new Element(),{dataset:{view}}));
  const document={getElementById:get,querySelectorAll:()=>nav,createElement:()=>new Element()};
  for(const k of ['review','eraPoints'])get(k).textContent=db.split('id='+k+'>')[1].split('</script>')[0];
  for(const [id,value] of Object.entries({line:'17.5',rosterLine:'17.5',split:'9',phase:'2',sample:'all'}))get(id).value=value;
  assert.match(db,/<div id="database" hidden>/);
  get('database').hidden=get('loading').hidden=true;
  for(const id of ['roundFilter','sourceFilter','eraFilter'])get(id).add({value:'',textContent:'All'});
  get('sourceFilter').value='league';
  const ctx=vm.createContext({window:{scrollTo(){}},document,Blob,Response,DecompressionStream,
    atob:broken?()=>{throw Error('fixture failure')}:atob,
    Option:class{constructor(t,v){this.value=String(v);this.textContent=t}}});
  const run=code=>vm.runInContext(code,ctx);
  run(db.split('<script>')[1].split('</script>')[0]);
  return {get,run,nav};
}
async function check(){
  const {get,run,nav}=explorer();
  assert.equal(run('all.length+points.size'),0);
  const pending=get('showDatabase').onclick();
  assert.ok(!get('loading').hidden&&get('showDatabase').disabled&&get('database').hidden);
  await pending;
  assert.equal(get('database').hidden,false,get('loading').textContent);
  assert.ok(get('spoilers').hidden);
  assert.equal(run('all.length'),260);
  assert.equal(run('points.size'),4198);
  assert.equal(get('roundFilter').options.length,9);
  assert.ok(get('rows').children.length>0);
  assert.match(get('title').textContent,/Damian Lillard.*2015/);
  assert.match(get('eraExplain').textContent,rules);
  const sel=()=>['eraHigh','eraLow','eraSD','eraMean'].map(k=>String(get(k).textContent));
  assert.deepEqual(sel(),['61','7','9.12','26.86']);
  get('phase').value='4';get('year').value='2017';get('phase').onchange();
  assert.deepEqual(sel(),['61','7','9.12','26.86']);
  run('showGames(1628983,2020,17.5)');
  assert.deepEqual(sel(),['54','7','8.08','29.27']);
  assert.match(get('eraSample').textContent,/310 games · 5\/5/);
  run('drawEra([1628983,"fixture",2020,309])');assert.deepEqual(sel(),Array(4).fill('Unavailable'));
  run('drawEra(null)');assert.ok(get('eraSummary').hidden);
  nav[1].onclick();
  assert.match(get('playerTotal').textContent,/of 4198 /);
  get('sourceFilter').value='';get('sourceFilter').oninput();
  assert.match(get('playerTotal').textContent,/of 260 /);
  assert.match(get('rosterExplain').textContent,rules);
  get('sourceFilter').value='league';get('sourceFilter').oninput();
  assert.match(get('playerTotal').textContent,/of 4198 /);
  const seen=new Set(),expected=new Map(rows.map(r=>[r[1]+' · '+r[0]+'/'+r[2],r]));
  assert.equal(expected.size,4198);
  let linked=0,missing=0,zero=0,pages=0;
  do{
    pages++;
    for(const row of get('rosterRows').children){
      const cells=row.children.map(c=>String(c.children[0]?.textContent??c.textContent));
      const key=cells[0]+'/'+cells[1].slice(0,4);
      assert.ok(!seen.has(key));seen.add(key);
      const [id,name,e,n,total,high,low,sd,...tail]=expected.get(key);
      const years=tail.slice(0,5);
      if(!n)assert.deepEqual(cells.slice(2,8),['0','0/5',...Array(4).fill('Unavailable')]);
      if(id===922&&e===2000)assert.match(cells[8],/Partial · 316 of 317 RS rows/);
      if(id===202693&&e===2020)assert.match(cells[8],/playoffs only/);
      if(tail[5])assert.match(cells[8],/0:00 included/);
      if(n)
      assert.deepEqual(cells.slice(2,8),[String(n),years.filter(Boolean).length+'/5',(total/n).toFixed(2),
        String(high),String(low),sd==null?'Unavailable':sd.toFixed(2)],key);
      linked+=!!row.children[0].children.length;
      missing+=cells[7]==='Unavailable';zero+=cells[7]==='0.00';
    }
    if(get('nextPage').disabled)break;
    get('nextPage').onclick();
  }while(pages<45);
  assert.deepEqual([pages,seen.size,linked,missing,zero],[42,4198,260,63,47]);
  get('sourceFilter').value='po';get('sourceFilter').oninput();
  assert.match(get('playerTotal').textContent,/of 3 /);
  assert.deepEqual(get('rosterRows').children.map(r=>r.children[0].textContent).sort(),['Dorell Wright · 2748','Dwayne Jones · 101204','Luca Vildoza · 1630492']);
  get('sourceFilter').value='other';get('sourceFilter').oninput();
  assert.match(get('playerTotal').textContent,/of 3938 /);
  get('playerSearch').value='Grant Long';get('playerSearch').oninput();
  assert.ok(get('rosterRows').children.length>0);
  const fail=explorer(true);await fail.get('showDatabase').onclick();
  assert.ok(fail.get('database').hidden);assert.match(fail.get('loading').textContent,/Could not open/);
  console.log('PASS packaged Database reveal and loading/error states, actual payload decompression, game rows, filter isolation, partial/missing sample, all 4198 displayed on 42 pages, search, 260 links, 63 unavailable and 47 zero SD');

  const stub=text('overlay/check-runs.cjs').split('function panel(values=new Map()){')[1].split('const row=(round,')[0];
  const read=name=>{
    const js=text('overlay/'+name);
    assert.ok(lens.includes('<script>'+js+'</script>'));return js;
  };
  const panel=new Function('vm','read','return function panel(values=new Map()){'+stub)(vm,read);
  const p=panel();
  p.el('eraPoints').textContent=points;
  p.el('data').textContent=text(base+'overlay-data.json');
  p.run("data.thresholds=JSON.parse($('data').textContent).thresholds;roster.push(...C.prepare(JSON.parse($('data').textContent)).roster);line=17.5;cards=[{pid:203081,era:2015,name:'Damian Lillard',pace:'Med',defense:'Weak',minutes:'High'}];detail(0)");
  assert.match(p.el('sheet').innerHTML,/Era points.*shows scores/);
  assert.doesNotMatch(p.el('sheet').innerHTML,/9\.12<\/strong>/);
  const d=p.el('eraDisclosure');
  d.open=true;d.ontoggle();
  const values=p.el('eraValues').innerHTML;
  assert.match(values,/369 regular-season games.*High.*61<.*Low.*7<.*Points SD.*9\.12</);
  assert.match(values,rules);
  d.open=false;d.ontoggle();assert.equal(p.el('eraValues').innerHTML,'');
  p.run("detail(0,roster.find(r=>r.id===203081&&r.era===2015).games[0].date)");
  assert.doesNotMatch(p.el('sheet').innerHTML,/eraDisclosure|eraValues|9\.12<\/strong>/);
  assert.match(p.run("eraScoring({id:203081,era:2015,games:[]})"),/unavailable/);
  const one=rows.find(r=>r[3]===1&&r[5]===0);
  p.el('one').textContent=JSON.stringify({id:one[0],era:one[2],games:[{points:0,phase:'RS',end:one[2]+one.slice(8).indexOf(1)+1}]});
  assert.match(p.run("eraScoring(JSON.parse($('one').textContent))"),/High.*0<.*Low.*0<.*Points SD.*Unavailable/);
  p.el('extra').textContent=text('build/exceptions.json');
  for(const [id,pattern] of [[922,/316 regular-season.*6.53.*Partial sample · 316 of 317/],[202693,/154 regular-season.*4.49.*playoff DNP/]]){
    const view=p.run("eraScoring(C.prepare({roster:JSON.parse($('extra').textContent)}).roster.find(r=>r.id==="+id+"))");
    assert.match(view,pattern);
  }
  const sd=/Pts SD 9\.12<.*369 RS · 5\/5 yr/;
  assert.match(lens,/\.liveRow \.pointsSD b\{display:inline/);
  assert.match(lens,/\.pointsSD\{display:block/);
  assert.match(p.run("pointsSD({pid:"+one[0]+",era:"+one[2]+"},JSON.parse($('one').textContent))"),/Pts SD unavailable.*1 RS/i);
  assert.match(p.run("pointsSD(cards[0],{id:203081,era:2015,games:[]})"),/Pts SD unavailable/i);
  assert.equal(p.run("pointsSD({...cards[0],stale:true},evaluate(cards[0]).player)"),'');
  p.run('sheet.close();compact=true;render()');
  assert.match(p.el('rows').innerHTML,sd);
  p.run('compact=false;render()');
  assert.match(p.el('rows').innerHTML,sd);
  p.run('detail(0)');
  assert.match(p.el('sheet').innerHTML,sd);
  p.run('sheet.close();detail(0,roster.find(r=>r.id===203081&&r.era===2015).games[0].date)');
  assert.doesNotMatch(p.el('sheet').innerHTML,/Pts SD|9\.12<\/b>/);
  p.run("sheet.close();directory.push(...roster.slice(1));$('autoSave').checked=false;window.overlayStatus('Connected · Waiting for cards')");
  const w=p.window;
  w.liveFrame([],0,false,{},0);
  const waitingGroup=p.run('liveGroup');
  for(let i=1;i<120;i++)w.liveFrame([],0,false,{},0);
  assert.equal(p.run('liveGroup'),waitingGroup);
  assert.equal(p.el('attach').textContent,'Stop overlay');
  assert.equal(p.el('attach').disabled,false);
  assert.match(lens,/Pts SD = points standard deviation · RS = regular season/);
  assert.equal(p.el('liveList').hidden,false);
  assert.equal(p.el('liveRows').hidden,true);
  assert.equal(p.el('liveScenario').hidden,true);
  assert.equal(p.el('liveTitle').textContent,'Show the line, name, years and all hints');
  const row=p.run("({card:cards[0],line,...evaluate(cards[0]).exact})");
  assert.ok(row.n>0);
  w.liveFrame([row],2,false,{picks:[1]},0);
  assert.equal(p.el('liveRows').hidden,false);
  assert.match(p.el('liveRows').innerHTML,sd);
  assert.match(p.el('liveRows').innerHTML,/Damian Lillard.*Pts SD/);
  w.invalidateLive(1);
  w.liveFrame([row],2,false,{picks:[1]},0);
  assert.equal(p.el('liveRows').hidden,true);
  assert.equal(p.el('liveScenario').hidden,true);
  assert.equal(p.el('liveMath').onclick,null);
  w.liveFrame([],2,false,{picks:[1]},1);
  p.run("paused=false;renderLive()");
  assert.match(p.el('liveRows').innerHTML,/Prior read/);
  assert.doesNotMatch(p.el('liveRows').innerHTML,/Pts SD/);
  w.liveFrame([{...row,n:row.n+100}],2,false,{picks:[1]},1);
  assert.doesNotMatch(p.el('liveRows').innerHTML,/Pts SD/);
  w.liveFrame([row],2,false,{picks:[1]},1);
  assert.match(p.el('liveRows').innerHTML,sd);
  const additional=p.run("C.prepare({roster:JSON.parse($('extra').textContent)}).roster.find(r=>r.id===922)");
  p.run("extraHistory.push(C.prepare({roster:JSON.parse($('extra').textContent)}).roster.find(r=>r.id===922));directory.push(extraHistory.at(-1))");
  const card={...row.card,pid:922,era:2000,name:additional.name};
  w.liveFrame([{card,line:row.line,n:0,over:0,rate:null}],2,false,{picks:[1]},1);
  assert.match(p.el('liveRows').innerHTML,/Pts SD 6\.53<.*316 RS · 5\/5 yr · partial/);
  console.log('PASS 120 empty callbacks, available controls, Pts SD directly under player on live, compact, expanded and detail, sample counts, on-demand partial, one game, no stale, dated or mismatched SD');
  assert.equal(p.writes.length,0);
  console.log('PASS packaged Lens opt-in detail, correct values, close, no dated disclosure, truncated sample, one-game zero, insufficient SD, no journal writes');
}
check().catch(e=>{console.error(e.message.slice(0,500),e.stack.split('\n').filter(line=>line.includes('points-ui')).join('\n'));process.exitCode=1});
