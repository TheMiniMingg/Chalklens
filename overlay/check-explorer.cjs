// Exercise the actual generated drawRecords function and compare table rows
// and summary for each filter. The WebKit check also drives the real controls.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const folder=process.env.CHALK_VERIFY_BUNDLE==='1'?'../build/ChalkLens.app/Contents/Resources':'../build';
const filename=process.argv[1].endsWith('check-explorer.cjs') && process.env.CHALK_REFERENCE_VIEWER;
const html=fs.readFileSync(filename||__dirname+'/'+folder+'/Chalkboard.html','utf8');
const archive=JSON.parse(html.match(/<script type=application\/json id=review>(.*?)<\/script>/)[1]);
const code=html.slice(html.indexOf('function drawRecords()'),html.indexOf("for(const id of ['logScope'"));

function render(scope,kind,round='',query=''){
  const rows=[];
  const fields={logScope:{value:scope},logKind:{value:kind},roundFilter:{value:round},logQuery:{value:query},
    logSummary:{},recordRows:{replaceChildren(){rows.length=0},insertRow(){const r=[];rows.push(r);return r}}};
  vm.runInNewContext(code+'\ndrawRecords()',{
    archive,$:id=>fields[id],norm:x=>x.toLowerCase(),eraLabel:x=>x,addCell:(row,x)=>{row.push(x);return {}}
  });
  const label=fields.logSummary.textContent;
  const unknown=rows.filter(r=>r[5]==null).length;
  const picks=rows.filter(r=>r[7]==='Yes');
  const unscored=picks.filter(r=>r[5]==null).length;
  const plural=(n,noun)=>n+' '+noun+(n===1?'':'s');
  assert.ok(label.includes(' · '+plural(rows.length,'row')+' · '+plural(unknown,'unknown score')+' · '),label);
  assert.ok(label.includes(plural(picks.length,'pick')+' ('+unscored+' unscored)'),label);
  return {counts:[rows.length,unknown,picks.length,unscored],label};
}
test('Full archive shows the unknown scores in all observations and retains pick-only clear totals',()=>{
  const {counts,label}=render('all','all');
  assert.deepEqual(counts,[591,279,120,2]);
  assert.match(label,/84 of 118 scored picks cleared/);
});
test('My picks shows two hidden rows, including after scope changes',()=>{
  assert.deepEqual(render('all','picks').counts,[120,2,120,2]);
  assert.deepEqual(render('playtest','picks').counts,[96,2,96,2]);
  assert.deepEqual(render('playtest','all').counts,[420,166,96,2]);
});
test('Saved rounds handles hidden-only, hints, round, player and empty filters',()=>{
  assert.deepEqual(render('all','unscored').counts,[2,2,2,2]);
  assert.deepEqual(render('all','different').counts,[95,0,34,0]);
  assert.deepEqual(render('all','all','8').counts,[10,5,1,0]);
  assert.deepEqual(render('all','all','8','Chris Paul').counts,[1,1,0,0]);
  assert.deepEqual(render('all','all','8','no such player').counts,[0,0,0,0]);
});
