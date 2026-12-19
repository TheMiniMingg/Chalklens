// Read-only comparison of the two actual app bundles. No app or OCR launch.
// Pass explicit .app paths, in order: frozen 22, successor 23.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const sha=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
const apps=process.argv.slice(2).map(p=>path.resolve(p));
assert.equal(apps.length,2);
const names=['1.13.4 (22)','1.13.5 (23)'];
const common=['model.cjs','overlay-data.json','history.py','history-index.json','league.zip'];
const samples=['rs','six','research','finishers','both','po'];
function readBundle(app,i){
  const dir=path.join(app,'Contents'),folder=path.join(dir,'Resources');
  const info=JSON.parse(execFileSync('plutil',['-convert','json','-o','-',path.join(dir,'Info.plist')]));
  assert.equal(info.CFBundleShortVersionString+' ('+info.CFBundleVersion+')',names[i]);
  const file=n=>path.join(folder,n),read=n=>fs.readFileSync(file(n),'utf8');
  const files=['../Info.plist','../MacOS/ChalkLens',...fs.readdirSync(folder).sort()];
  const hashes=Object.fromEntries(files.map(n=>[n,sha(fs.readFileSync(file(n)))]));
  const html=read('ChalkLens.html'),model=read('model.cjs'),json=read('overlay-data.json');
  for(const block of ['<script>'+model+'</script>','<script type="application/json" id="data">'+json+'</script>']){
    assert.ok(html.includes(block),'inline resource mismatch in '+names[i]);
  }
  const archive=html.match(/<script type="application\/json" id="evaluations">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(archive);
  const manifest=JSON.parse(archive);
  assert.equal(manifest.model,hashes['model.cjs']);
  assert.equal(manifest.data,hashes['overlay-data.json']);
  assert.equal(manifest.archive,hashes['league.zip']);
  hashes['inline evaluations']=sha(archive);
  const C=require(file('model.cjs')), d=C.prepare(JSON.parse(json));
  // Same inputs in every bundle, with both card and sample PPG paths.
  const card={name:'Kenyon Martin',pid:2030,era:2000,minutes:'Med',pace:'Slow',defense:'Weak',ppg:15.2};
  const checks=[];
  function evaluate(roster,card,line,sample){
    const {player,games,...result}=C.analyze(roster,card,line,sample);
    assert.ok(result.exact && result.assessment,card.name);
    // Compare all scores, filters, flags and selected rows. Keep only their hash in the report.
    checks.push({card,line,sample,rows:sha(JSON.stringify(games)),result});
    return result;
  }
  const kenyon=evaluate(d.roster,card,13.5,'rs');
  const fallback=evaluate(d.roster,{...card,ppg:null},13.5,'rs');
  assert.equal(kenyon.exact.over,9); assert.equal(kenyon.exact.n,12);
  assert.equal(kenyon.base.n,353); assert.equal(kenyon.assessment.ppg,15.2);
  assert.equal(kenyon.assessment.useCard,true);
  assert.equal(fallback.assessment.useCard,false);assert.equal(fallback.assessment.ppg,kenyon.base.mean);
  assert.equal((100*kenyon.assessment.rate).toFixed(1),'72.7');
  for(const b of Object.values(d.boards))for(const c of b.cards)for(const sample of samples){
    evaluate(d.roster,c,b.line,sample);
  }
  const extra=execFileSync('python3',['-I','-B',file('history.py'),'[[3,2000]]'],{encoding:'utf8'});
  const supplemental=C.prepare({roster:JSON.parse(extra)}).roster;
  const grant=evaluate(supplemental,{name:'Grant Long',pid:3,era:2000,pace:'Med',defense:'Avg',minutes:'Med'},6.5,'rs');
  assert.ok(grant.exact.n>0);
  assert.equal(grant.assessment.rate,null);
  const frames=Array.from({length:5},(_,index)=>C.overlayFrame(
    JSON.parse(read('Preview-'+(index+1)+'.json')),[...d.roster,...d.candidates],d.roster,'rs'));
  assert.equal(frames.flatMap(f=>f.marks).length,10);
  const results={checks,frames,onDemand:sha(extra)};
  const example=r=>({over:r.exact.over,n:r.exact.n,H:r.exact.rate,Est:r.assessment.rate,
    reason:r.assessment.reason,PPG:r.assessment.ppg,cardPPG:r.assessment.useCard,baseN:r.base.n,baseMean:r.base.mean});
  return {app,version:names[i],hashes,results,summary:{moduleAndInlineMatch:true,
    independentNumericOutputSHA256:sha(JSON.stringify(results)),n:checks.length,
    withEst:checks.filter(e=>e.result.assessment.rate!=null).length,
    noH:checks.filter(e=>e.result.exact.rate==null).length,
    previewMarks:frames.flatMap(f=>f.marks).length,
    kenyon:example(kenyon),fallback:example(fallback),supplemental:example(grant)}};
}
const bundles=apps.map(readBundle);
const allNames=new Set(bundles.flatMap(b=>Object.keys(b.hashes)));
const [base,candidate]=bundles;
const differences=[{comparedTo:base.version,differingFiles:[...allNames].filter(
  k=>candidate.hashes[k]!==base.hashes[k])}];
for(const name of common)assert.equal(candidate.hashes[name],base.hashes[name],name);
assert.deepEqual(candidate.results,base.results,'numeric difference');
assert.equal(bundles[1].hashes['inline evaluations'],bundles[0].hashes['inline evaluations']);
assert.deepEqual(differences[0].differingFiles,['../Info.plist','../MacOS/ChalkLens','ChalkLens.html']);
console.log(JSON.stringify({algorithm:'SHA-256',differences,bundles:bundles.map(({results,...report})=>report)},null,2));
