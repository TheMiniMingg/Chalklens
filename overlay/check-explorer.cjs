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
  assert.deepEqual(render('all','different').counts,[88,0,31,0]);
  assert.deepEqual(render('all','all','8').counts,[10,5,1,0]);
  assert.deepEqual(render('all','all','8','Chris Paul').counts,[1,1,0,0]);
  assert.deepEqual(render('all','all','8','no such player').counts,[0,0,0,0]);
});
// The page's own script, run without a browser.
class Element{
  constructor(){this.children=[];this.value='';this.textContent='';this.options=[];this.dataset={}}
  setAttribute(){} checkValidity(){return true}
  get valueAsNumber(){return Number(this.value)}
  append(x){this.children.push(x)}
  insertRow(){return this.insertCell()}
  insertCell(){const el=new Element();this.append(el);return el}
  add(o){if(!this.options.length)this.value=o.value;this.options.push(o)}
  replaceChildren(...options){this.value='';this.children=[];this.options=[];options.forEach(x=>this.add(x))}
}
async function page(){
  const el={},get=id=>el[id]??=new Element();
  for(const id of ['review','eraPoints'])get(id).textContent=html.split('id='+id+'>')[1].split('</script>')[0];
  Object.entries({line:'17.5',rosterLine:'17.5',split:'9',phase:'2',sample:'all'}).forEach(([id,v])=>{get(id).value=v;});
  const ctx=vm.createContext({window:{scrollTo(){}},Blob,Response,DecompressionStream,atob,
    document:{getElementById:get,querySelectorAll:()=>[],createElement:()=>new Element()},
    Option:class{constructor(t,v){this.value=String(v);this.textContent=t}}});
  const run=code=>vm.runInContext(code,ctx);
  run(html.split('<script>')[1].split('</script>')[0]);
  await get('showDatabase').onclick();
  assert.equal(get('database').hidden,false,get('loading').textContent);
  return {get,run};
}
const C=require('./model.cjs'),raw=require(folder==='../build'?'../build/overlay-data.json':'../build/ChalkLens.app/Contents/Resources/overlay-data.json');
test('Filtering a game log by the hints of a card counts the games that H counts',async()=>{
  const {get,run}=await page(),{roster}=C.prepare(raw);
  // By the page, by H and by the stored labels.
  const counts=(p,pace,defense,minutes,line)=>{
    run('showGames('+[p.id,p.era,line,...[pace,defense,minutes].map(x=>JSON.stringify(x))]+')');
    const {exact}=C.analyze(roster,{pid:p.id,name:p.name,era:p.era,pace,defense,minutes},line);
    assert.deepEqual([run('filtered.length'),run('filtered.filter(g=>g[3]>'+line+').length')],[exact.n,exact.over],[p.name,p.era,pace,defense,minutes].join(' '));
    const stored=raw.roster.find(x=>x.id===p.id&&x.era===p.era).games
      .filter(g=>g[11]==='RS'&&g[5]>=300&&g[8]===pace&&g[9]===defense&&g[10]===minutes).length;
    return [exact.n,stored];
  };
  const player=(id,era)=>roster.find(p=>p.id===id&&p.era===era);
  // Two cards from recorded R1 and R2 boards. Jerami Grant's defenses go by NBA.com's
  // ratings. Three of Eddie Jones's games ran under 38:54, kept as 39:00.
  assert.deepEqual(counts(player(203924,2020),'Slow','Elite','High',15.5),[27,15]);
  assert.deepEqual(counts(player(224,2000),'Slow','Elite','High',19.5),[34,37]);
  const moved={};
  for(const p of roster)for(const pace of C.bands.pace)for(const defense of C.bands.defense)for(const minutes of C.bands.minutes){
    if(![2000,2020].includes(p.era)&&(pace!=='Med'||defense!=='Avg'))continue;
    const [n,stored]=counts(p,pace,defense,minutes,17.5);
    moved[p.era]=(moved[p.era]??0)+(n!==stored);
  }
  // Only the two corrected eras differ from the stored labels.
  assert.ok(moved[2020]>500&&moved[2000]>50,JSON.stringify(moved));
  assert.deepEqual([moved[2005],moved[2010],moved[2015]],[0,0,0]);
  // By hand on all appearances, the page says why the count may be higher.
  get('sample').value='all';get('sample').onchange();
  assert.match(get('detail').textContent,/H on the board counts only games of 5\+ minutes\./);
  run('showGames(203081,2015,17.5)');
  assert.equal(get('sample').value,'all');
  assert.doesNotMatch(get('detail').textContent,/H on the board/);
});
test('Saved rounds shows the labels that the game log shows',async()=>{
  const {run}=await page();
  const log=new Map(JSON.parse(run('JSON.stringify(all.map(p=>p[6].map(g=>[p[0]+"/"+g[0],g.slice(7,10)])).flat())')));
  const rows=archive.records.filter(r=>r.log_defense!=null);
  assert.equal(rows.length,312);
  for(const r of rows)assert.deepEqual([r.log_pace,r.log_defense,r.log_minutes],log.get(r.player_id+'/'+r.game_date),r.player);
  const whole=rows.filter(r=>['consistent','band_difference'].includes(r.result)&&r.app_pace&&r.app_defense&&r.app_minutes);
  const agree=k=>whole.filter(r=>r['log_'+k]===(k==='defense'?r.app_defense.replace('Med','Avg'):r['app_'+k])).length;
  assert.deepEqual([whole.length,agree('minutes'),agree('pace'),agree('defense'),whole.filter(r=>r.result==='consistent').length],[279,279,203,263,191]);
  assert.match(html,/Across 279 revealed cards, minutes agreed on 279, pace on 203, defense on 263 and all three on 191\./);
});
