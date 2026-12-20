const test=require('node:test'), assert=require('node:assert/strict');
const J=require('./journal.cjs'), C=require('./model.cjs');
const data=C.prepare(require('../build/overlay-data.json'));
const archive=require('../build/evaluations.json');
const boards=archive.boards;
function fixture(){
  const values=new Map();
  return {values,get length(){return values.size},key:i=>[...values.keys()][i],
    getItem:key=>values.get(key),setItem:(key,v)=>values.set(key,v),removeItem:key=>values.delete(key)};
}
function snapshot(sample='rs'){
  const card=data.boards[3].cards[0],line=15.5;
  const r=C.analyze(data.roster,card,line,sample);
  const offer=J.capture({...card,targetDate:'ignored',outcome:88},r,data.thresholds[card.era]);
  return {id:'first',source:'Local',line,sample,offers:[offer],time:1,revision:1,run:'example'};
}
test('Wilson reference respects missing, tiny, zero and perfect counts',()=>{
  for(const pair of [[null,10],[0,0],[1,null],[2,1],[.5,5],[-1,1]])assert.equal(J.wilson(...pair),null);
  const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6);
  const [lo,hi]=J.wilson(5,10);
  near(lo,.236593);near(hi,.763407);
  near(J.wilson(0,10)[1],.2775328);
  assert.equal(J.wilson(0,10)[0],0);
  assert.equal(J.wilson(1,1)[1],1);
  near(J.wilson(1,1)[0],.206549);
  assert.ok(J.wilson(90,100)[0]>J.wilson(9,10)[0]);
});
test('per-player snapshots preserve all six samples, denominator, coverage, PPG, cuts and exact matching inputs',()=>{
  for(const sample of Object.keys(C.samples)){
    for(const {line,cards} of Object.values(data.boards))for(const c of cards){
      const r=C.analyze(data.roster,c,line,sample);
      const record=J.capture(c,r,data.thresholds[c.era]);
      const restored=J.readResult(JSON.parse(JSON.stringify(record.result)));
      assert.deepEqual(restored.exact,r.exact);
      assert.deepEqual(restored.base,r.base);
      assert.deepEqual(restored.assessment,r.assessment);
      assert.deepEqual(restored.cut,data.thresholds[c.era]);
      assert.deepEqual(restored.paceSample,r.paceSample);
      assert.deepEqual(restored.minutes,r.minutes);
      assert.deepEqual(C.summary(restored.games,line),r.exact);
      const a=restored.assessment;
      assert.deepEqual(C.shooting(restored.games),a.shots);
      if(a.rate!=null){
        const s=restored.games.reduce((sum,g)=>sum+C.shotTail(g.shots,a.shots,line),0)/r.exact.n;
        const anchor=1/(1+Math.exp((Math.floor(line)+.5-a.ppg)*Math.PI/(8*Math.sqrt(3))));
        assert.equal(s,a.simulated);
        assert.equal(anchor,a.anchor);
        assert.equal(a.rate,(r.exact.n*((r.exact.rate+s)/2)+3*anchor)/(r.exact.n+3));
      }
    }
  }
});
test('saved history survives reload and input mutation, never stores a target or full roster',()=>{
  const db=fixture(),j=J.open(()=>db),b=snapshot();
  j.add(b); const original=JSON.stringify(j.records);
  b.offers[0].result.rows[0][4]=1234;b.line=25;
  const restored=J.open(()=>db);
  assert.equal(JSON.stringify(restored.records),original);
  assert.doesNotMatch(original,/targetDate|outcome|roster|player_id/);
  assert.notEqual(restored.records[0].offers[0].result.rows[0][4],1234);
  db.setItem('chalk.lens.evaluation.1.corrupt','{');
  db.setItem('unrelated','keep');
  const withBad=J.open(()=>db);
  assert.match(withBad.warning,/unreadable/);
  assert.equal(withBad.records.length,1);
  withBad.remove(withBad.records[0]);
  assert.equal(db.length,2);
  assert.equal(db.getItem('unrelated'),'keep');
});
test('unavailable storage and quota failures keep records visible for the session',()=>{
  for(const get of [()=>{throw Error()},()=>({...fixture(),setItem(){throw Error()}})]){
    const j=J.open(get);
    j.add(snapshot());
    assert.ok(j.records[0].temporary);assert.match(j.warning,/Session-only/);
  }
});
test('conflicting live values are never silently replaced with recomputed values',()=>{
  const c=data.boards[3].cards[0],r=C.analyze(data.roster,c,15.5);
  const recorded=J.capture(c,r,data.thresholds[c.era],{...r.exact,estimate:null});
  assert.equal(recorded.live.estimate,null);
  assert.equal(recorded.result.rows,undefined);
  assert.equal(recorded.live.rate,r.exact.rate);
});
test('outcome-free manual projection preserves sources, missing fields, corrected reads and badges',()=>{
  const totals={S35:[33,330,330,244],P01:[8,80,80,61],Series:[101,1010,1006,780],V11:[114,694,324,0]};
  for(const [source,expected] of Object.entries(totals)){
    const matches=boards.filter(b=>b.source===source),rows=matches.flatMap(b=>b.offers);
    assert.deepEqual([matches.length,rows.length,rows.filter(o=>o.n).length,rows.filter(o=>o.est&&o.est!=='NA').length],expected);
    for(const o of rows){
      for(const k of Object.keys(o))assert.ok(['ref','name','over','n','est','note','era','ppg','pid','pace','defense','minutes','position','order','version','logged','display','rawBadge','label','badge','panel','reading'].includes(k),k);
      if(o.n)assert.ok(o.n>0&&Number.isInteger(o.over)&&o.over>=0&&o.over<=o.n);
    }
  }
  const all=boards.flatMap(b=>b.offers);
  const initial=all.find(x=>x.ref==='S35-H06-E0252');
  assert.equal(initial.est,'91.1');assert.match(initial.note,/91.2.*91.1/);
  assert.ok(all.some(o=>o.note==='2/2'&&o.n==null&&!o.display));
  assert.ok(all.some(o=>o.note==='Name?'&&o.n==null));
  assert.ok(all.some(o=>o.badge==='81.2'&&o.panel==='81.3'));
  assert.ok(all.some(o=>o.over===0&&o.n>0));
  assert.equal(all.filter(o=>/Est present but/.test(o.note)&&o.est==='NA').length,6);
  assert.ok(!('boards' in data && data.boards.S35));
});
test('reconstruction is explicitly separate, ignores observed numbers, outcomes and unknown identities',()=>{
  const original=boards[0].offers[0];
  const copy=JSON.stringify(original);
  const run=o=>J.reconstruct(C,data.roster,o,boards[0].line);
  const replay=run(original);
  assert.ok(replay.result.exact.n);
  assert.deepEqual(replay,run({...original,n:1,over:0,est:'0.1',outcome:99,game_date:'2020-04-01'}));
  assert.equal(JSON.stringify(original),copy);
  for(const fields of [{pid:9999},{era:null},{name:'Martin'},{minutes:null}])assert.equal(run({...original,...fields}),null);
});

test('corrupted or mismatched score rows fail closed without erasing the stored record',()=>{
  const db=fixture(),j=J.open(()=>db);
  const record=j.add(snapshot());
  const key=db.key(0);
  record.offers[0].result.rows[0][4]=record.offers[0].result.rows[0][4]>record.line?0:50;
  db.setItem(key,JSON.stringify(record));
  const restored=J.open(()=>db);
  assert.equal(restored.records.length,0);
  assert.match(restored.warning,/unreadable/);
  assert.equal(db.length,1);
});
test('each outcome must nest at every pool boundary, with the raw record retained',()=>{
  const pools=['exact','paceSample','minutes','base'];
  const full=data.boards[3].cards[0];
  const line=C.analyze(data.roster,full,15.5).games.map(g=>g.points).sort((a,b)=>a-b);
  const target=line[Math.floor(line.length/2)],r=C.analyze(data.roster,full,target);
  for(let i=1;i<pools.length;i++){
    for(const field of ['over','under','push']){
      const db=fixture(),j=J.open(()=>db),b=snapshot();
      b.line=target;b.offers=[J.capture(full,r,data.thresholds[full.era])];
      const record=j.add(b),key=db.key(0);
      assert.equal(J.open(()=>db).records.length,1);
      const a=record.offers[0].result[pools[i-1]],parent=record.offers[0].result[pools[i]];
      assert.ok(a[field]>0);
      parent[field]=a[field]-1;
      const other=field==='over'?'under':'over';
      parent[other]=parent.n-parent[field]-parent[field==='push'?'under':'push'];
      parent.rate=parent.over/parent.n;
      assert.equal(parent.over+parent.under+parent.push,parent.n);
      const raw=JSON.stringify(record);db.setItem(key,raw);
      const restored=J.open(()=>db);
      assert.equal(restored.records.length,0,pools[i]+' '+field);
      assert.match(restored.warning,/unreadable/);assert.equal(db.getItem(key),raw);
    }
  }
});
test('file History: records load from the app copy, every change is sent, a failed write is session-only',()=>{
  const sent=[],first=J.fileStorage({},m=>sent.push(m)),j=J.open(()=>first),b=snapshot();
  j.add(b);
  assert.deepEqual(sent.map(m=>[m.op,m.key]),[['set',J.prefix+'first']]);
  assert.equal(first.length,1);assert.equal(first.key(0),J.prefix+'first');assert.equal(first.key(1),null);
  // The next launch gets the files back and shows the same board.
  const files=Object.fromEntries(sent.map(m=>[m.key,m.value]));
  const again=J.open(()=>J.fileStorage({...files,'not-history':'x',bad:7},()=>{}));
  assert.equal(JSON.stringify(again.records),JSON.stringify(j.records));
  assert.equal(again.warning,'');
  // The app could not write the file: that board stays for this session only.
  j.fail(J.prefix+'first');
  assert.ok(j.records[0].temporary);assert.match(j.warning,/Session-only/);
  // A session-only record is never sent for removal; a saved one is.
  const k=J.open(()=>J.fileStorage(files,m=>sent.push(m)));
  sent.length=0;k.remove(k.records[0]);
  assert.deepEqual(sent.map(m=>[m.op,m.key]),[['remove',J.prefix+'first']]);
  j.remove(j.records[0]);assert.equal(sent.length,1);
  // A board replaced by its fuller copy names that copy, so the app removes the
  // old file only once the new one is written.
  const m=J.open(()=>J.fileStorage({},x=>sent.push(x))),old=m.add({...b,id:'r-1',revision:1}),full=m.add({...b,id:'r-2',revision:2});
  sent.length=0;m.remove(old,full);
  assert.deepEqual(sent,[{op:'remove',key:J.prefix+'r-1',after:J.prefix+'r-2'}]);
});
test('file History has no size limit that WebKit storage had',()=>{
  const store=J.fileStorage({},()=>{}),j=J.open(()=>store),b=snapshot();
  // About 200 boards' worth (the WebKit store held about 30 before refusing).
  for(let i=0;i<1500;i++)j.add({...b,id:'big-'+i,revision:i+1,run:'big'});
  assert.equal(j.records.length,1500);assert.equal(store.length,1500);
  assert.ok(j.records.every(r=>!r.temporary));assert.equal(j.warning,'');
});
test('one copy per board: only a strictly contained earlier live version is superseded',()=>{
  const one=snapshot(),card=data.boards[3].cards[1],line=one.line;
  const second=J.capture(card,C.analyze(data.roster,card,line,'rs'),data.thresholds[card.era]);
  const v=(revision,offers,extra={})=>JSON.parse(JSON.stringify({...one,id:'g-'+revision,run:'g',revision,kind:'Live',round:2,offers,...extra}));
  const a=v(1,one.offers),b=v(2,[...one.offers,second]);
  assert.ok(J.supersedes(b,a));
  assert.ok(!J.supersedes(a,b),'fewer cards never replace more');
  assert.ok(!J.supersedes(v(2,[second]),a),'a card that changed keeps the earlier version');
  assert.ok(!J.supersedes(v(3,b.offers),a),'only the version just before');
  assert.ok(!J.supersedes(v(2,b.offers,{line:line+1}),a),'another line');
  assert.ok(!J.supersedes(v(2,b.offers,{run:'other'}),a),'another board');
  assert.ok(!J.supersedes(v(2,b.offers,{kind:'Board'}),{...a,kind:'Board'}),'Board tab versions are all kept');
  assert.ok(!J.supersedes(b,{...a,temporary:true}),'a session-only version is not removed');
  assert.ok(!J.supersedes(b,undefined));
});
