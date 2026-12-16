// The native samples must yield the same rates as live OCR of the test pages.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Chalk=require('./model.cjs');
const {roster,boards}=Chalk.prepare(require('../build/overlay-data.json'));
test('all preview labels match the printed board and live test rates',()=>{
  const expected=[895,882,875,733,944,897,800,800,875,903];
  const pages=Array.from({length:5},(_,i)=>require('../build/test-pages/page-'+(i+1)+'.json'));
  const batch=Chalk.readBatch(pages,roster);
  assert.equal(batch.line,boards[3].line);
  assert.deepEqual(batch.cards,boards[3].cards);
  const marks=pages.flatMap(boxes=>Chalk.overlayFrame(boxes,roster,roster).marks);
  assert.deepEqual(marks.map(m=>Math.round(m.rate*1000)),expected);
  assert.ok(marks.every(m=>(m.right-m.left)*380>=45));
});

test('one-card crops and crops with margins retain the actual hints',()=>{
  const page=require('../build/test-pages/page-1.json');
  for(const [x,right,expected] of [[0,.5,[0]],[.5,1,[1]],[-.25,1,[0,1]],[0,1.36,[0,1]]]){
    const boxes=page.filter(b=>b.x+b.w/2>=x && b.x+b.w/2<right)
      .map(b=>({...b,x:(b.x-x)/(right-x),w:b.w/(right-x)}));
    const parsed=Chalk.readImage(boxes,roster);
    assert.deepEqual(parsed.cards,expected.map(i=>boards[3].cards[i]));
  }
});
