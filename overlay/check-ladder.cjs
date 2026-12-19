const {test}=require('node:test'),assert=require('node:assert/strict');
const L=require('./ladder.cjs'),C=require('./model.cjs'),J=require('./journal.cjs');
const d=C.prepare(require('../build/overlay-data.json'));
const card=C.readText('Kobe Bryant 2005-10 Med Elite Med',d.roster).cards[0];
const r=C.analyze(d.roster,card,15.5);
const make=()=>structuredClone({source:'Local',time:1,revision:1,id:'good',line:15.5,sample:'rs',
  offers:[J.capture(card,r,d.thresholds[card.era])]});

test('gross schedule and every break-even, including the unrounded R3 step',()=>{
  const payouts=[625,1000,1625,2750,5000,10000,25000,50000];
  assert.deepEqual(L.cash.slice(1),payouts);
  assert.equal(L.cash[3]/L.cash[2],1.625);
  const steps=[5/8,8/13,13/22,.55,.5,.4,.5];
  for(const [i,p] of steps.entries()){
    const round=i+2;
    assert.deepEqual(L.step(round,p,true),{now:payouts[i],next:payouts[i+1],threshold:p,state:'even'});
    for(const delta of [Number.EPSILON,1e-7,.00001,.01]){
      assert.equal(L.step(round,p-delta,true).state,'cash');
      assert.equal(L.step(round,p+delta,true).state,'climb');
    }
    assert.equal(L.step(round,1,true).state,'climb');
    assert.equal(L.step(round,0,true).state,'cash');
    assert.equal(L.step(round,1,false).state,'schedule');
    assert.equal(L.step(round,1).state,'schedule');
    assert.equal((L.continuing(round)*100).toFixed(1),['53.5','52.1','50.4','47.9','44.7','40.0','50.0'][i]);
    for(const v of [undefined,null,'',false,NaN,Infinity,-Infinity,-.01,1.25,'0.55'])
      assert.equal(L.step(round,v,true).state,'unavailable');
  }
  assert.equal(L.step(2,.6,true).state,'cash');
  assert.ok(.6>L.continuing(2));
  assert.equal(L.step(3,.615,true).state,'cash');
  assert.equal(L.step(4,.591,true).state,'climb');
  for(const n of [0,null,undefined,NaN,2.5,'2',false,-1,10])assert.equal(L.step(n,.9,true).state,'unknown');
  assert.equal(L.step(9,.9,true).state,'complete');
  for(const score of [null,0,.8,1]){
    assert.deepEqual(L.step(1,score,true),{state:'entry',joint:.8});
    assert.equal((Math.sqrt(L.step(1,score,true).joint)*100).toFixed(4),'89.4427');
  }
});
test('Free screen labels, schedule and malformed, conflicting, missing and stale evidence',()=>{
  const original='Round 2\nLine 22.5\nCASH OUT 1.25X\nSELECT A PLAYER\nNext payout 2X';
  assert.deepEqual(L.context(original),{round:2,changed:false,terms:{now:[1.25],next:[2],picks:[1]}});
  for(const text of ['Round 1 Round 2','Round 1 Round ?','Round 25','Round 1.5','Round 0','Round X'])
    assert.equal(L.context(text).conflict,true);
  for(const text of ['2X','Line 22.5','CASH OUT 1.25X Next payout 2X'])assert.equal(L.context(text).round,0);
  for(const text of [original.replace('1.25X','1.2X'),original.replace('2X','2.1X'),
    original+' Cash Out ??',original+' Next payout 3×',original.replace('A PLAYER','2 PLAYERS'),
    'Round 3 for 1.62x','Round 1 pick 1 card','Round 2 select two players'])
    assert.equal(L.context(text).changed,true,text);
  assert.equal(L.context('Round 3 for 3.25x').changed,false);
  assert.equal(L.context('Round 1 select two players').changed,false);
  assert.equal(L.termsOK(2,{now:[1.25],next:[2,2.5]}),false);
});
test('visual grouping uses displayed tenths, exact ties, 5.0 included and 5.1 excluded',()=>{
  const entries=[.68,.65,.63,.629,.68,null,.6301,.6299,.67999,0].map(H=>({H,n:5}));
  assert.deepEqual(L.rank(entries,'H').marks,['top','near','near','','top','','near','near','top','']);
  const scores=[{H:.65,Est:.32,n:9},{H:.60,Est:.80,n:9},{H:.595,Est:.78,n:9},{H:.65,Est:null,n:9}];
  assert.deepEqual(L.rank(scores,'H').marks,['top','near','','top']);
  assert.deepEqual(L.rank(scores,'Est').marks,['','top','near','']);
  assert.equal(L.rank(scores,'other').best,null);
  scores.splice(1,1);
  assert.deepEqual(L.rank(scores,'Est').marks,['','top','']);
  scores.push({H:.8,Est:0,n:9});
  assert.deepEqual(L.rank(scores,'H').marks,['','','','top']);
  assert.deepEqual(L.rank([{H:0,n:5},{H:0,n:5},{}],'H').marks,['top','top','']);
  assert.equal(L.rank([],'H').best,null);
  for(const metric of ['H','Est']){
    const missing=L.rank([null,undefined,false,'0.5',NaN,Infinity,-Infinity,-.1,1.25].map(v=>({[metric]:v,n:9})),metric);
    assert.equal(missing.rated,0);assert.equal(missing.best,null);assert.ok(missing.marks.every(x=>!x));
  }
  const e=L.rank([{Est:.62499,n:9},{Est:.62498,n:9}],'Est');
  assert.deepEqual(e.marks,['top','top']);
  assert.equal(L.step(2,e.best,true).state,'cash');
});
test('a card needs five matched games to be ranked, in H and in Est',()=>{
  const entry=(over,n,est)=>L.rates({over,n,rate:over/n},est);
  const entries=[entry(1,1,null),entry(4,4,.95),entry(4,5,.7),entry(15,20,.71),entry(1,10,.1)];
  for(const [metric,best,marks] of [['H',.8,['','','top','near','']],['Est',.71,['','','near','top','']]]){
    const r=L.rank(entries,metric);
    assert.deepEqual(r.marks,marks);
    // The cash comparison uses the same best, so a 1/1 card cannot decide it.
    assert.equal(r.best,best);
    assert.equal(r.rated,metric==='H'?5:4);
  }
  const few=L.rank([entry(1,1),entry(3,4)],'H');
  assert.deepEqual([few.best,few.rated,few.marks],[null,2,['','']]);
  assert.deepEqual(L.rank([{H:.9}],'H').marks,['']); // an unknown count is not ranked
});
test('live count/rate and eligibility checks include real zero, withheld Est and invalid fallback rows',()=>{
  const live={n:12,over:9,rate:.75,estimate:.72};
  assert.ok(L.validReading(live));
  assert.ok(L.validReading({n:3,over:0,rate:0,estimate:null}));
  for(const fields of [{over:13},{over:-1},{over:9.1},{over:'9'},{n:3},{n:12.5},{n:NaN},{n:2**53},
    {rate:.7},{rate:Infinity},{rate:NaN},{rate:null},{estimate:NaN},{estimate:1.25},{estimate:-.1},
    {estimate:'0.7'},{estimate:Infinity},{stale:true},{eligible:false},{invalid:true},{mismatch:true}])
    assert.ok(!L.validReading({...live,...fields}),JSON.stringify(fields));
  assert.deepEqual(L.rates({n:0,over:0,rate:null},.8),{H:null,Est:null});
  assert.deepEqual(L.rates(live,undefined),{H:.75,Est:null,n:live.n});
});
test('mutated snapshots and fallback live records warn, preserve raw bytes, and keep good neighbors',()=>{
  const data=new Map();
  const storage=()=>({get length(){return data.size},key:i=>[...data.keys()][i],getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)});
  const j=J.open(storage);
  const valid=j.add(make());
  const key='chalk.lens.evaluation.1.bad';
  function corrupt(fn){
    const bad=structuredClone(valid);
    bad.id='bad';
    const o=bad.offers[0];
    fn(o.result,o,bad);
    const raw=JSON.stringify(bad);
    data.set(key,raw);
    const reopened=J.open(storage);
    assert.deepEqual(reopened.records,[valid],String(fn));
    assert.match(reopened.warning,/Invalid.*unavailable/);
    assert.equal(data.get(key),raw);
  }
  for(const value of [-.1,1.25,'1',true]){
    for(const field of ['rate','anchor','simulated','withoutShooting'])corrupt(r=>r.assessment[field]=value);
  }
  for(const fn of [
    r=>r.exact.over=14,r=>r.exact.n=-1,r=>r.exact.over=2.5,r=>r.exact.rate=.75,
    r=>r.exact.n=2**53,r=>r.rows.pop(),r=>r.rows[0][4]=1,r=>r.base.rate=3,
    r=>r.assessment.rate=.5,r=>r.assessment.matches++,r=>r.assessment.shots.covered--,
    r=>r.assessment.shots.fg.made=-1,r=>r.assessment.shots.ft.rate=1.5,
    r=>r.assessment.shots.two.attempts++,r=>r.rows[0][13][1]=0,r=>r.assessment.anchor=.3,
    (r,o)=>o.live={over:9,n:12,rate:.75,estimate:.72},(r,o,b)=>b.line=19.25
  ])corrupt(fn);
  for(const patch of [{n:3},{n:-1},{n:12.1},{over:-1},{over:9.1},{over:4},{rate:1.25},{rate:.76},
     {rate:null},{estimate:1.25},{estimate:-.1},{estimate:'3'},{n:0,over:0,rate:null}]){
    corrupt((r,o)=>{o.result={error:'Original calculation inputs unavailable'};
      o.live={over:9,n:12,rate:.75,estimate:.72,...patch};});
  }
  data.delete(key);
  const missing=make();
  missing.id='missing';missing.offers[0].result.assessment.rate=null;
  assert.ok(j.add(missing));assert.equal(J.open(storage).records.length,2);
  for(const rate of [Infinity,-Infinity,NaN]){
    const bad=make();bad.offers[0].result.assessment.rate=rate;
    assert.equal(j.add(bad),null);
    assert.equal(data.size,2);
  }
  assert.deepEqual(J.open(storage).records.find(b=>b.id==='good'),valid);
});
test('all sample and example snapshots validate after JSON roundtrip',()=>{
  for(const sample of Object.keys(C.samples))for(const {line,cards} of Object.values(d.boards)){
    const b={...make(),sample,line,offers:cards.map(c=>J.capture(c,C.analyze(d.roster,c,line,sample),d.thresholds[c.era]))};
    const db=new Map();
    const get=()=>({get length(){return db.size},key:i=>[...db.keys()][i],getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)});
    assert.ok(J.open(get).add(b),sample);
    assert.equal(J.open(get).warning,'');
  }
});
test('ten valid distinct players are necessary, checked separately for each basis',()=>{
  const items=Array.from({length:10},(_,i)=>({card:{pid:i+1},rates:{H:.6,Est:.64}}));
  assert.ok(L.complete(items,'H'));
  assert.ok(!L.complete(items.slice(1),'H'));
  items[1].rates.Est=null;
  assert.ok(L.complete(items,'H'));
  assert.ok(!L.complete(items,'Est'));
  for(const fields of [{pid:2},{pid:null},{stale:true},{invalid:true},{eligible:false},{mismatch:true}]){
    items[0].card={pid:1,...fields};
    assert.ok(!L.complete(items,'H'));
  }
});

// The overlay outlines the same boards in BadgeRender.swift.
test('the star and diamond go only to cards with enough matched games',()=>{
  const {leastMatches,boards}=require('./rank-cases.json');
  assert.equal(L.leastMatches,leastMatches);
  for(const {name,counts,marks} of boards){
    const entries=counts.map(([over,n])=>L.rates({over,n,rate:n?over/n:null}));
    assert.deepEqual(L.rank(entries,'H').marks,marks,name);
  }
});
// The same Typical boards go through LiveBoard and BadgeView in BadgeRender.swift.
test('with Typical the star goes to the badge number, ties by H, ◆ within 2 points, else H',()=>{
  const {typical}=require('./rank-cases.json'),R=require('./realistic.cjs');
  assert.equal(R.whole,L.whole);
  for(const {name,counts,typical:t,marks} of typical){
    const entries=counts.map(([over,n],i)=>({...L.rates({over,n,rate:n?over/n:null}),Typical:t[i]}));
    const ranked=L.rank(entries,'Typical');
    assert.deepEqual(ranked.marks,marks,name);
    assert.equal(ranked.metric,t.some(v=>v!=null)?'Typical':'H',name);
  }
  // No card outside the star ever shows a higher badge % than a starred card.
  let seed=7;
  const next=k=>(seed=(seed*1103515245+12345)%2147483648)%k;
  for(let b=0;b<4000;b++){
    const entries=Array.from({length:10},()=>{
      const n=next(30),over=n?next(n+1):0,x=L.rates({over,n,rate:n?over/n:null});
      return x.H==null?x:{...x,Typical:next(10)?next(1001)/1000:null};
    });
    const {marks,metric}=L.rank(entries,'Typical');
    if(metric!=='Typical')continue;
    const shown=entries.map(e=>e.n>=L.leastMatches&&L.probability(e.Typical)?L.whole(e.Typical):-1);
    const top=Math.min(...shown.filter((v,i)=>marks[i]==='top'));
    assert.ok(shown.every((v,i)=>marks[i]==='top'||v<=top));
  }
});

// The same screens go through Reader.terms in BoundsCheck.swift.
test('a whole screen with the help button, heading and action button reads as one clean instruction',()=>{
  for(const {name,round,boxes,terms} of require('./screen-cases.json')){
    const c=L.context(L.screenText(boxes)),found=Object.fromEntries(Object.entries(c.terms).filter(([,v])=>v.length).map(([k,v])=>[k,[...v].sort()]));
    assert.deepEqual([c.round,found],[round,terms],name);
    const want=round===1?2:1,clean=terms.picks.every(n=>n===want);
    assert.equal(c.changed,!clean,name);
    assert.equal(!L.pickIssue(round,L.mergePicks([],c.terms)),clean,name);
  }
  // Without positions nothing is taken out of its sentence.
  assert.deepEqual(L.context(L.screenText(['Round 2','Make 1 pick','or 2'].map(t=>({t})))).terms.picks,[-1]);
  assert.deepEqual(L.context(L.screenText(['Round 2','How to play','Make 1 pick'].map(t=>({t})))).terms.picks,[1]);
});

test('pick instructions, including ambiguous or missing terms, across labelled captures',()=>{
  for(const [text,expected] of require('./pick-cases.json')){
    const c=L.context('Round 2 CASH OUT 1.25X Next payout 2X '+text+'\nLine 22.5\nAl Harrington 2005-10 Med Avg High');
    assert.deepEqual(c.terms.picks,expected,text);
    const counts=L.mergePicks([],c.terms);
    const single=expected.length>0&&expected.every(x=>x===1);
    assert.equal(!L.pickIssue(2,counts),single,text);
    if(expected.length)assert.equal(c.changed,!single,text);
    assert.equal(!L.pickIssue(1,counts),!expected.length||expected.every(x=>x===2),text);
    if(!single&&expected.length)assert.ok(L.pickIssue(2,L.mergePicks(counts,{picks:[1]})),text);
  }
  for(const picks of [null,'1',1,[NaN],[Infinity],['1'],[0],[1,-1],[2,1],[-1]]){
    assert.ok(L.pickIssue(2,L.mergePicks([],{picks})));
  }
  assert.equal(L.pickIssue(2,null),'');
});
