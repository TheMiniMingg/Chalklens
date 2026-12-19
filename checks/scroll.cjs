// Feed the two compiled Reader traces to the corresponding exact packaged
// scripts. Reuse the small VM shell, with invented players and game rows only.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const text=p=>fs.readFileSync(p,'utf8');
const stub=text('overlay/check-runs.cjs').split('function panel(values=new Map()){')[1].split('const row=(round,')[0];
function runPanel(root){
  const html=text(root+'/build/ChalkLens.app/Contents/Resources/ChalkLens.html');
  const read=name=>{
    const literal='<script>'+text(root+'/overlay/'+name)+'</script>';
    const i=html.indexOf(literal);
    assert.ok(i>=0,name);
    return html.slice(i+8,i+literal.length-9);
  };
  const panel=new Function('vm','read','return function panel(values=new Map()){'+stub)(vm,read);
  const p=panel();
  p.run(`for(let id=2;id<=10;id++){
    const player={...roster[0],id,name:'Test '+id};
    roster.push(player);directory.push(player);
  }`);
  p.window.overlayStatus('Connected');
  return p;
}
function cards(line=22.5) {
  return Array.from({length:10},(_,i)=>({card:{pid:i+1,name:i?'Test '+(i+1):'Test Alpha',
    era:2020,pace:'Med',defense:'Avg',minutes:'Med'},line,n:1,over:line<13?1:0,rate:line<13?1:0,estimate:null}));
}
const outcomes=/Favors (cash|climb)|Break-even/;
function force(p){
  p.el('confirmLive').checked=true;p.el('confirmLive').onchange();
  return p.el('liveStep').textContent;
}
function blocked(p){
  assert.doesNotMatch(force(p),outcomes);
  assert.ok(!p.el('confirmLive').checked&&p.el('confirmLiveLabel').hidden);
}
for(const [name,root] of [['baseline','../ChalkLens-1.13.3'],['candidate','.']]){
  const trace=JSON.parse(text('checks/'+name+'.json'));
  for(const round of [1,2]){
    const p=runPanel(root),w=p.window,el=p.el;
    const notices=[];
    for(const [i,terms] of trace['red'+round].entries()){
      w.liveFrame(cards().slice((i%5)*2,(i%5)*2+2),round,false,terms);
      notices.push(el('liveStep').textContent);
    }
    assert.match(el('liveTitle').textContent,/10 \/ 10.*10 rated/);
    if(name==='baseline'){
      assert.match(notices[0],/unclear/);assert.match(notices.at(-1),/Conflicting/);blocked(p);
    }else{
      assert.match(notices.at(-1),round===1?/No cash yet/:/Assessed only/);
      if(round===1)blocked(p);
      for(const [i,terms] of trace['bad'+round].entries()){
        const q=runPanel(root);
        q.window.liveFrame([],round,false,terms);
        q.window.liveFrame(cards(),round,false,trace['R'+round][0]);
        blocked(q);
        assert.match(q.el('liveStep').textContent,i===1?/Conflicting/:/unclear/);
      }
    }
    console.log(name,'R'+round,el('liveTitle').textContent,'first',notices[0],'last',notices.at(-1));
  }
}
for(const line of [22.5,11.5]){
  const p=runPanel('.'),{window:w,el}=p,rows=cards(line);
  const terms={picks:[1]},expected=line>13?/Favors cash/:/Favors climb/;
  let gen=0;
  const turn=(arr,t=terms)=>w.liveFrame(arr,4,false,t,gen);
  function clear(){
    w.invalidateLive(++gen);
    assert.ok(el('liveRows').hidden&&el('liveScenario').hidden&&el('reviewLive').disabled);
    assert.equal(el('liveStep').textContent,'');blocked(p);
    w.liveFrame(rows,4,false,terms,gen-1);
    assert.ok(el('liveRows').hidden&&el('reviewLive').disabled);
    assert.equal(el('liveStep').textContent,'');
  }
  for(let i=0;i<10;i+=2){
    clear();turn(rows.slice(i,i+2));
    if(i<8)blocked(p);
  }
  assert.match(el('liveStep').textContent,/Assessed only/);
  assert.match(force(p),expected);
  clear();turn([]);
  clear();turn(rows.slice(0,2));
  assert.match(el('liveTitle').textContent,/10 \/ 10.*2 rated.*rescan/);
  assert.equal(el('liveRows').innerHTML.match(/Prior read/g).length,8);
  blocked(p);
  for(let i=2;i<10;i+=2){
    clear();turn(rows.slice(i,i+2));
    assert.equal((el('liveRows').innerHTML.match(/Prior read/g)||[]).length,8-i);
    if(i<8)blocked(p);
  }
  assert.match(el('liveStep').textContent,/Assessed only/);
  assert.match(force(p),expected);
  clear();turn([{...rows[0],line:line+1}]);blocked(p);
  clear();turn(rows,{picks:[2]});turn(rows);blocked(p);
  assert.match(el('liveStep').textContent,/Conflicting/);
  clear();w.liveFrame(rows.slice(0,2),5,false,terms,gen);
  assert.match(el('liveTitle').textContent,/^2 \/ 10/);blocked(p);
  clear();w.liveFrame([],0,true,{},gen);blocked(p);
  assert.equal(el('liveRows').innerHTML,'');
  console.log('PASS R4',line,'both confirmed and unconfirmed paths, stale generations, 8/6/4/2/0 prior reads, line, conflict, R5 and results');
}
for(const t of [{},{picks:[-1]},{picks:[2]},{picks:[1,2]},{picks:[1],next:[999]}]){
  const p=runPanel('.');
  p.window.liveFrame(cards(),2,false,t);blocked(p);
  if(t.picks){p.window.liveFrame(cards(),2,false,{picks:[1]});blocked(p);}
}
console.log('PASS no missing, unreadable, multiple, contradictory or changed-schedule authorization');
// Current packaged scenarios only. Both controls, exact fractions and rounded display.
// Existing test shell uses a Map for local storage. No game or input automation.
for(const live of [true,false]){
  const p=runPanel('.'),{el,run}=p;
  const math=live?'liveMath':'ladderMath',ack=live?'confirmLive':'confirmOffers',step=live?'liveStep':'step';
  const sheet=()=>{el(math).onclick();const html=el('sheet').innerHTML;el('sheet').close();return html;};
  function display(over,n,verified,len=10,picks=[1],round=2,metric='H',guide=true){
    el(ack).checked=verified;
    el(live?'livePlan':'plan').value=guide?'guide':'other';
    const items=cards().slice(0,len).map(({card})=>({card,exact:{over,n},rates:{H:over/n,Est:over/n}}));
    run(`liveRound=${round}; livePicks=boardPicks=${JSON.stringify(picks)}; roundControl.value='${round}'; boardTerms=undefined;
      liveLine=line=22.5; paused=false;
      {const items=${JSON.stringify(items)};
      showScenario(${live},Ladder.rank(items.map(i=>i.rates),'${metric}'),items)}`);
    return sheet();
  }
  for(const [over,n,ev,diff,label] of [[3,5,'$6.00000','$0.25000 below cash','Favors cash'],[5,8,'$6.25000','equal gross values','Break-even'],[7,10,'$7.00000','$0.75000 above cash','Favors climb']]){
    const html=display(over,n,true);
    for(const needle of ['stepEquation','Break-even = $6.25 ÷ $10','62.5000%',ev,diff,'× $10','(1 − p) × $0',over+'/'+n,'calibrated odds','independent probability','pool prizes'])assert.ok(html.includes(needle),needle);
    assert.ok(el(step).textContent.includes(label));
  }
  assert.match(display(8,13,true,10,[1],3),/61\.5385%/);
  assert.match(display(3,5,true,10,[1],2,'Est'),/top Est rate/);
  for(const args of [[3,5,false],[3,5,true,9],[3,5,true,1],[3,5,true,10,[]],[3,5,true,10,[-1,1]],[3,5,true,10,[1,2]],[3,5,true,10,[2]],[3,5,true,10,[2],1],[3,5,true,10,[1],2,'H',false]]){
    const html=display(...args);
    assert.doesNotMatch(el(step).textContent,/Favors|Break-even|[<>]/);
    assert.doesNotMatch(html,/stepEquation|Current offers|62\.5000%|Test Alpha/);
  }
  console.log('PASS',math,'gross return, gap, threshold, H counts, Est label, exact tie, R3 unrounded, 9 gates');
}
{
  const p=runPanel('.'),{window:w,el}=p;
  w.liveFrame(cards(),2,false,{picks:[1]},0);
  force(p);const old=el('liveMath').onclick;old();
  assert.ok(el('sheet').open && el('sheet').innerHTML.includes('stepEquation'));
  w.invalidateLive(1);
  assert.equal(el('sheet').open,false);
  old();assert.equal(el('sheet').open,false);
  w.liveFrame(cards(),2,false,{picks:[1]},0);
  old();assert.equal(el('sheet').open,false);
  w.liveFrame(cards().slice(0,2),2,false,{picks:[1]},1);
  old();assert.equal(el('sheet').open,false);
  console.log('PASS accepted frame to confirmation to math to invalidation, old callback and publication suppressed');
}
