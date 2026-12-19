const test=require('node:test');
const assert=require('node:assert/strict');
const bundle='../build/ChalkLens.app/Contents/Resources/';
const packaged=process.env.CHALK_VERIFY_BUNDLE==='1';
const C=require(packaged?bundle+'model.cjs':'./model.cjs');
const {roster,boards}=C.prepare(require(packaged?bundle+'overlay-data.json':'../build/overlay-data.json'));
const card={pid:1,name:'Example',era:2015,minutes:'Med',pace:'Slow',defense:'Elite'};
const game={...card,date:'2016-11-14',phase:'RS',end:2017,points:20,secs:1900,shots:[10,20,0,0,0,0]};
const rows=Array.from({length:10},()=>({...game}));
const analyze=(games,c=card,line=19.5)=>C.analyze([{id:1,name:card.name,era:2015,games}],c,line);
test('pooled shooting separates twos and threes, missing counts, no attempts and misses',()=>{
  const s=C.shooting([{shots:[1,1,0,0,0,0]},{shots:[1,9,0,2,0,0]},{}]);
  assert.deepEqual([s.n,s.covered,s.fg.rate,s.two.rate,s.three.rate,s.ft.rate],[3,2,.2,.25,0,null]);
  assert.equal(s.ft.attempts,0);
  assert.equal(C.shooting([{}]).fg.attempts,null);
  assert.equal(analyze([...rows,{...game,shots:null}]).assessment.rate,null);
  assert.equal(analyze(rows.map(g=>({...g,shots:null}))).assessment.reason,'Shooting unavailable');
  assert.equal(analyze(rows.slice(0,2)).assessment.rate,null);
  assert.equal(analyze(rows.slice(0,3)).assessment.small,true);
  assert.equal(analyze(rows).assessment.small,false);
  assert.equal(analyze([]).assessment.rate,null);
});
test('analytic shot distribution counts threes once and treats a tie as a non-clear',()=>{
  const s=C.shooting([{shots:[2,4,1,2,1,2]}]);
  const box=[0,2,0,1,0,1]; // one of each, each 50%
  for(const line of [0,1,2,3,3.5,4,5,6,8]){
    const expected=[0,1,2,3,3,4,5,6].filter(x=>x>line).length/8;
    assert.equal(C.shotTail(box,s,line),expected);
  }
});
test('same PPG and clears, different matched accuracy changes estimate. Nonmatches do not supply shooting',()=>{
  const a=analyze(rows), perfect=rows.map(g=>({...g,shots:[10,10,0,0,0,0]}));
  const b=analyze(perfect);
  assert.deepEqual(a.exact,b.exact);
  assert.ok(a.assessment.rate<b.assessment.rate);
  assert.equal(b.assessment.simulated,1);
  for(const change of [{minutes:'High'},{pace:'Med'},{defense:'Weak'},{phase:'PO'},{secs:299}]){
    assert.deepEqual(analyze([...rows,{...perfect[0],...change}]).assessment,a.assessment);
  }
  const {anchor,simulated,rate}=a.assessment;
  assert.equal(rate,(5*(1+simulated)+3*anchor)/13);
  // The printed PPG checks the reading. It never moves the estimate.
  for(const ppg of [20,20.6,50,null])assert.deepEqual(analyze(rows,{...card,ppg}).assessment,a.assessment);
  // The anchor is the mean of the same-minutes games, whatever their other hints.
  const busy=analyze([...rows,...rows.map(g=>({...g,pace:'Fast',points:30}))]);
  assert.equal(busy.assessment.ppg,25);assert.ok(busy.assessment.rate>rate);
  assert.equal(analyze(rows,card,19).assessment.rate,rate);
  assert.ok(analyze(rows,card,20).assessment.rate<rate);
});
test('no result field, date lookup, screenshot result sheet or reveal supplies features',()=>{
  const a=analyze(rows);
  assert.deepEqual(analyze(rows,{...card,date:game.date,targetDate:'2015-10-21',game_id:'X',points:88,shots:[22,22,0,0,44,44]}).assessment,a.assessment);
  C.checkDate(a.player,card,game.date);
  assert.deepEqual(analyze(rows).assessment,a.assessment);
  for(const label of ['ROUND 1 WINNERS','MIN FG 3PT FT','Allen Iverson scored 24 points']){
    assert.deepEqual(C.readText('Line 17.5\nExample 2015-20 Slow Elite Med\n'+label,roster).cards,[]);
    assert.ok(C.readBatch([[{t:label}]],roster).error);
  }
});
test('all tracked cards use exact candidate shots and game counts across sample switches',()=>{
  for(const board of Object.values(boards))for(const c of board.cards)for(const sample of Object.keys(C.samples)){
    const r=C.analyze(roster,c,board.line,sample), a=r.assessment;
    assert.equal(a.shots.covered,r.exact.n);
    assert.equal(a.shots.fg.attempts,r.exact.n?r.games.reduce((sum,g)=>sum+g.shots[1],0):null);
    if(a.rate!=null)assert.ok(a.rate>=0 && a.rate<=1);
  }
});
test('importer selects only tracked identities and rejects duplicates and inconsistent lines',async()=>{
  const {shootingSeason,fields}=await import('../shooting.mjs');
  const season={year:2017,games:[['0021600001','2016-12-01','AAA','BBB',0,0,0,0,[[1,20],[2,0]],[]]]};
  const p={team_tricode:'AAA',person_id:1,points:20,...Object.fromEntries(fields.map((k,i)=>[k,game.shots[i]]))};
  const read=boxes=>shootingSeason(season,new Map([['0021600001',boxes]]),{}).rows;
  assert.deepEqual(read([p,{person_id:7}]),[['0021600001',1,game.shots],['0021600001',2,null]]);
  assert.equal(read([{...p,free_throws_made:null}])[0][2],null);
  assert.throws(()=>read([p,p]));
  assert.throws(()=>read([{...p,three_pointers_made:5}]));
  assert.throws(()=>read([{...p,team_tricode:'BBB'}]));
});
test('dated review is invariant to target, same-season, future and card PPG changes',()=>{
  const p=roster.find(x=>x.name==='Kevin Durant' && x.era===2015);
  const target=p.games.find(g=>g.date==='2017-01-12');
  const c={pid:p.id,name:p.name,era:p.era,pace:target.pace,minutes:target.minutes,defense:target.defense};
  const before=C.analyzeBefore([p],c,17.5,'rs',target.date);
  assert.ok(before.base.n>0 && before.player.games.every(g=>g.end<2017));
  const changed={...p,ppg:0,games:p.games.map(g=>g.end>=2017?
    {...g,points:100,shots:[50,50,0,0,0,0],pace:'Fast',defense:'Weak',minutes:'Low'}:g)};
  assert.deepEqual(C.analyzeBefore([changed],{...c,ppg:before.base.mean+.5},17.5,'rs',target.date),before);
  assert.equal(C.analyzeBefore([p],c,17.5,'rs','2016-07-01').assessment.rate,null);
  assert.equal(C.analyzeBefore([p],c,17.5,'rs',p.games.at(-1).date).base.n,0);
  const known={id:1,name:card.name,era:2015,games:[...rows,{...game,date:'2018-01-01',end:2018,points:0,shots:null}]};
  const r=C.analyzeBefore([known],{...card,ppg:20.5},19.5,'rs','2018-01-01');
  assert.deepEqual(r.assessment,analyze(rows).assessment);
  assert.equal(r.exact.n,10);
});

test('season sensitivity drops related games together and leaves the rate unchanged',()=>{
  const plays=[{end:2016,points:21},{end:2016,points:25},{end:2017,points:20},{end:2018,points:13}];
  assert.deepEqual(C.seasonSensitivity(plays,20),{seasons:3,low:0,high:2/3});
  assert.deepEqual(C.seasonSensitivity(plays.slice(0,2),20),{seasons:1,low:null,high:null});
  assert.deepEqual(C.seasonSensitivity([],20),{seasons:0,low:null,high:null});
  assert.equal(C.summary(plays,20).rate,.5);
  assert.deepEqual(C.coverage([null,{n:0,rate:null},{n:10,rate:.2},{n:1,rate:1}]),
    {rated:2,unrated:2,thin:1,median:.6});
  assert.equal(C.coverage([]).median,null);
});
test('ambiguous target dates fail closed, even with other eligible seasons',()=>{
  const p={id:1,name:card.name,era:2015,games:[{...game,end:2016,date:'2015-11-15'},...rows]};
  const r=C.analyzeBefore([p],card,17.5,'rs',game.date);
  assert.equal(r.error,'Ambiguous target date');
  assert.equal(r.exact.rate,null);
  assert.equal(r.assessment.rate,null);
  assert.equal(C.checkDate(p,card,game.date),null);
});
