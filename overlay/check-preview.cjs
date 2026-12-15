// The native samples must yield the same rates as live OCR of the test pages.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Chalk=require('./model.cjs');
const {roster,boards}=Chalk.prepare(require('../build/overlay-data.json'));
test('all preview labels match the printed board and live test rates',()=>{
  const expected=[867,883,741,767,886,951,786,723,904,925];
  const pages=Array.from({length:5},(_,i)=>require('../build/test-pages/page-'+(i+1)+'.json'));
  const batch=Chalk.readBatch(pages,roster);
  assert.equal(batch.line,boards[3].line);
  assert.deepEqual(batch.cards,boards[3].cards);
  const marks=pages.flatMap(boxes=>Chalk.overlayFrame(boxes,roster,roster).marks);
  assert.deepEqual(marks.map(m=>Math.round(m.rate*1000)),expected);
  assert.ok(marks.every(m=>(m.right-m.left)*380>=45));
});
