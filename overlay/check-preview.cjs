// The native samples must yield the same rates as live OCR of the test pages.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const bundle=process.env.CHALK_VERIFY_BUNDLE==='1'?'../build/ChalkLens.app/Contents/Resources/':null;
const Chalk=require(bundle?bundle+'model.cjs':'./model.cjs');
const {roster,boards}=Chalk.prepare(require(bundle?bundle+'overlay-data.json':'../build/overlay-data.json'));
const preview=i=>require((bundle?bundle+'Preview-':'../build/test-pages/page-')+i+'.json');
test('all preview labels match the printed board and live test rates',()=>{
  // Card 4 (Sam Cassell 2000-05) is 11/15: the 2000-05 minutes fix moved his 2004-11-06 game (32:00 -> 33:03) into Med.
  const expected=[895,882,875,733,944,897,800,833,875,903];
  const pages=Array.from({length:5},(_,i)=>preview(i+1));
  const batch=Chalk.readBatch(pages,roster);
  assert.equal(batch.line,boards[3].line);
  assert.deepEqual(batch.cards,boards[3].cards);
  const marks=pages.flatMap(boxes=>Chalk.overlayFrame(boxes,roster,roster).marks);
  assert.deepEqual(marks.map(m=>Math.round(m.rate*1000)),expected);
  assert.deepEqual(marks.map(m=>m.estimate),boards[3].cards.map(c=>Chalk.analyze(roster,c,15.5).assessment.rate));
  assert.ok(marks.some(m=>m.estimate!=null && m.estimate!==m.rate));
  assert.ok(marks.every(m=>(m.right-m.left)*380>=45));
});

test('one-card crops and crops with margins retain the actual hints',()=>{
  const page=preview(1);
  for(const [x,right,expected] of [[0,.5,[0]],[.5,1,[1]],[-.25,1,[0,1]],[0,1.36,[0,1]]]){
    const boxes=page.filter(b=>b.x+b.w/2>=x && b.x+b.w/2<right)
      .map(b=>({...b,x:(b.x-x)/(right-x),w:b.w/(right-x)}));
    const parsed=Chalk.readImage(boxes,roster);
    assert.deepEqual(parsed.cards,expected.map(i=>boards[3].cards[i]));
  }
});
