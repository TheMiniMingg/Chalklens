// Compare the literal scripts and embedded payload, including the version in
// the signed app when invoked with --app. No window or capture permission.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),build=path.join(root,'build');
const read=(folder,name)=>fs.readFileSync(path.join(folder,name),'utf8');
const json=read(build,'overlay-data.json');
let expected=read(__dirname,'panel.html');
for(const name of ['panel.css','model.cjs','ladder.cjs','realistic.cjs','journal.cjs','scenario.js','review.js','runs.js','book.js','panel.js'])expected=expected.replace('%%'+name+'%%',()=>read(__dirname,name));
const ledger=read(build,'evaluations.json'),manifest=JSON.parse(ledger);
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex');
assert.deepEqual(manifest.boards,JSON.parse(read(root,'history/offers.json')).boards);
assert.equal(manifest.model,sha(read(__dirname,'model.cjs')));
assert.equal(manifest.data,sha(json));
assert.equal(manifest.archive,sha(fs.readFileSync(path.join(build,'league.zip'))));
expected=expected.replace('%%EVALUATIONS%%',()=>ledger);
expected=expected.replace('%%ERA_POINTS%%',()=>read(build,'era-points.json'));
expected=expected.replace('%%DATA%%',()=>json);
assert(read(build,'ChalkLens.html')===expected,'HTML is stale');
const data=JSON.parse(json);
assert.equal(data.roster.length,260);
assert.equal(data.shootingSources.length,25);
assert.equal(data.roster.reduce((n,p)=>n+p.games.length,0),90868);
assert.deepEqual(data.nbaDefense,JSON.parse(read(root,'inputs/season_defense_nba_2020.json')));
assert.equal(Object.values(data.trueMinutes).reduce((n,days)=>n+Object.keys(days).length,0),1215);
console.log('Exact HTML parity including inline model, JS, CSS and data');
if(process.argv.includes('--app')){
  const resources=path.join(build,'ChalkLens.app/Contents/Resources');
  for(const name of ['ChalkLens.html','Chalkboard.html','overlay-data.json','league.zip','history-index.json','model.cjs','ladder.cjs','realistic.cjs','history.py','ladder_book.py']){
    const source=['history.py','model.cjs','ladder.cjs','realistic.cjs','ladder_book.py'].includes(name)?__dirname:build;
    assert(fs.readFileSync(path.join(source,name)).equals(fs.readFileSync(path.join(resources,name))),name);
  }
  console.log('Bundle model, history, database, HTML and archive match');
}
if(process.argv.includes('--app')){
  const contents=path.join(build,'ChalkLens.app/Contents');
  assert.equal(read(contents,'Info.plist'),read(__dirname,'Info.plist'));
  assert.match(read(contents,'Info.plist'),/CFBundleShortVersionString<\/key><string>1\.14\.3</);
  assert.match(read(contents,'Info.plist'),/CFBundleVersion<\/key><string>28</);
  assert.equal(data.candidates.length,3935);
  for(let page=1;page<=5;page++)for(const ext of ['json','png']){
    assert(fs.readFileSync(path.join(contents,'Resources','Preview-'+page+'.'+ext))
      .equals(fs.readFileSync(path.join(build,'test-pages','page-'+page+'.'+ext))));
  }
  console.log('1.14.3 build 28, 3935 candidates and all 5 preview pairs match');
}
