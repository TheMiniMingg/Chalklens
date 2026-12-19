const test=require('node:test');
const assert=require('node:assert/strict');
const {linkRuns,paired,summarize,replay}=require('./validate-dated.cjs');
test('connect repeat games across runs transitively and keep unknowns out of metrics',()=>{
  const rows=linkRuns([['a',1],['b',1],['b',2],['c',2],['d',null],['e',null]]
    .map(([run,game])=>({run,game})));
  assert.equal(new Set(rows.map(x=>x.cluster)).size,3);
  assert.equal(rows[0].cluster,rows[3].cluster);
  const unk=replay({run:'a',date:null,game:null,points:null},null);
  assert.equal(unk.status,'unrevealed');
  assert.equal(unk.clear,null);
  assert.equal(summarize([unk]).common,null);
});
test('paired cluster resampling is deterministic and uses the same events',()=>{
  const rows=linkRuns([{run:'a',game:1,clear:0,history:0,est:.5},
    {run:'a',game:2,clear:1,history:1,est:.5},
    {run:'b',game:3,clear:0,history:0,est:.5}]);
  const result=paired(rows);
  assert.deepEqual(result.clusterPercentiles95,[.25,.25]);
  assert.deepEqual(result,paired(rows));
  assert.equal(result.clusters,2);
  assert.equal(paired(rows.slice(0,2)).clusterPercentiles95,null);
  assert.equal(summarize([...rows,{history:.5,clear:0,est:null}]).common.cards,3);
});
test('chronological control ignores target and future box, pace, minutes, PPG and grades',()=>{
  const {predictor}=require('./validate-shooting.cjs');
  const game={phase:'RS',secs:1900,points:25,pace:'Slow',minutes:'Med',defense:'Avg',end:2016,shots:[10,20,2,4,3,4]};
  const prior=Array.from({length:5},(_,i)=>({...game,date:'2015-11-0'+(i+1)}));
  const p={name:'Fixture',id:9,era:2015,ppg:27,games:[...prior,{...game,end:2017,date:'2016-11-02'}]};
  const run=player=>predictor(player,2017)('2016-11-02','Avg');
  assert.ok(run(p).values.length===6);
  const changed={...game,minutes:'High',pace:'Fast',defense:'Weak',points:90,shots:null};
  assert.deepEqual(run(p),run({...p,ppg:0,games:[...prior,
    {...changed,end:2017,date:'2016-10-01'}, {...changed,end:2017,date:'2016-11-02'},
    {...changed,end:2018,date:'2017-11-02'}]}));
  assert.equal(predictor(p,2017)('2016-11-02',null).reason,'noPriorDefense');
  assert.equal(predictor(p,2016),null);
  assert.throws(()=>predictor(p,2017)('2015-11-01','Avg'));
});
