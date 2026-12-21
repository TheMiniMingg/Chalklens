// The odds method: 5+ minute games, NBA.com defense for 2020-25, true minutes
// for 2000-05, the weighted rate W, and what small samples may show.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const root=path.join(__dirname,'..');
const C=require('./model.cjs'),J=require('./journal.cjs');
const {panel}=require('./check-panel.cjs');
const {compare,load}=require('./check-stats.cjs');
const corrected=require('./corrected.cjs');
const payload=require('../build/overlay-data.json');
const eraPoints=JSON.stringify(require('../build/era-points.json'));
const {roster,thresholds}=C.prepare(payload);
const near=(a,b,by)=>assert.ok(Math.abs(a-b)<=by,a+' is not within '+by+' of '+b);
const iguodala={name:'Andre Iguodala',pid:2738,era:2005,pace:'Fast',defense:'Avg',minutes:'High'};

test('reference card: Iguodala 2005-10, fast, average defense, high minutes, over 16.5',()=>{
  const r=C.analyze(roster,iguodala,16.5);
  assert.deepEqual([r.exact.over,r.exact.n],[13,20]);
  near(r.weighted.rate,.64,.0005);near(r.weighted.n,23.45,.01);
  assert.equal(r.weighted.small,false);
  near(r.assessment.rate,.6364,.0001);
  assert.equal(r.assessment.ppg,r.minutes.mean);
});
test('W agrees with a second calculation over every same-minutes game',()=>{
  // Simpson's rule on the normal density, nothing shared with the model.
  const area=(a,b)=>{const n=2000,h=(b-a)/n;let s=0;
    for(let i=0;i<=n;i++)s+=(i===0||i===n?1:i%2?4:2)*Math.exp(-((a+i*h)**2)/2);return s*h/3/Math.sqrt(2*Math.PI);};
  const band=(x,lo,hi,sd,i)=>area(...[[-12,Math.max(-12,(lo-x)/sd)],[(lo-x)/sd,(hi-x)/sd],[Math.min(12,(hi-x)/sd),12]][i].map(v=>Math.max(-12,Math.min(12,v))));
  for(const [card,line] of [[iguodala,16.5],[{name:'Kobe Bryant',pid:977,era:2005,pace:'Med',defense:'Elite',minutes:'Med'},29.5],
    [{name:'Jimmy Butler',pid:202710,era:2015,pace:'Slow',defense:'Weak',minutes:'High'},19.5]]){
    const r=C.analyze(roster,card,line),cut=thresholds[card.era];
    let n=0,over=0;
    for(const g of r.player.games){
      if(g.phase!=='RS'||g.secs<300||g.minutes!==card.minutes)continue;
      const w=band(g.paceValue,cut.pace_med,cut.pace_fast,2.9,C.bands.pace.indexOf(card.pace))*
        band(g.drtg,cut.def_avg,cut.def_weak,.4,C.bands.defense.indexOf(card.defense));
      n+=w;if(g.points>line)over+=w;
    }
    near(r.weighted.n,n,1e-6);near(r.weighted.rate,over/n,1e-7);
  }
  for(const x of [-9,0,94,97.2,130])near(C.bandOdds(x,92,97.2,2.9).reduce((a,b)=>a+b),1,1e-12);
});
test('NBA.com ratings replace ours for 2020-25 only, and nothing stored changes',()=>{
  const db=corrected();
  const moved=db.prepare(`SELECT t.era,count(*) n,sum(t.defense<>g.defense) defense,sum(t.minutes<>g.minutes) minutes,
    sum(t.defense<>g.defense AND t.phase='PO') po FROM temp.games t JOIN main.games g USING(game_id,player_id) GROUP BY 1`).all();
  assert.deepEqual(moved.map(r=>[r.era,r.defense,r.minutes,r.po]),[[2000,0,308,moved[0].po],[2005,0,0,0],[2010,0,0,0],[2015,0,0,0],[2020,4295,0,303]]); // 2000-05 true minutes: 257 tracked games until 1.14.2, 35 more in 1.14.3, 16 more in 1.14.5
  const teams=db.prepare(`SELECT DISTINCT t.season_end,t.opponent FROM temp.games t JOIN main.games g USING(game_id,player_id)
    WHERE t.defense<>g.defense`).all();
  db.close();
  assert.equal(teams.length,29);
  const stored=new Map(payload.roster.map(p=>[p.id+'/'+p.era,p]));
  for(const p of roster){
    const raw=stored.get(p.id+'/'+p.era);
    p.games.forEach((g,i)=>{
      if(p.era===2020)assert.equal(g.drtg,payload.nbaDefense[g.end][g.opp]);
      else assert.deepEqual([g.drtg,g.defense],[raw.games[i][7],raw.games[i][9]]);
    });
  }
  assert.equal(Object.values(payload.nbaDefense).flatMap(Object.values).length,150);
  const bad=structuredClone(payload.nbaDefense);delete bad[2024].BOS;
  assert.throws(()=>C.prepare({...payload,nbaDefense:bad}),/No NBA.com defensive rating/);
});
test('revealed cards: defense 71 of 72 in 2020-25, minutes 44 of 44 in 2000-05, other eras unchanged',()=>{
  const db=corrected();
  const rows=db.prepare(`SELECT era,app_minutes=log_minutes m,replace(app_defense,'Med','Avg') d,player_id,game_id FROM review
    WHERE phase='RS' AND points IS NOT NULL AND hint_status='complete'`).all();
  const game=db.prepare('SELECT defense,minutes FROM temp.games WHERE player_id=? AND game_id=?');
  const shown=db.prepare('SELECT app_minutes FROM review WHERE player_id=? AND game_id=?');
  const out={};
  for(const r of rows){
    const g=game.get(r.player_id,r.game_id),o=out[r.era]??=[0,0,0];
    o[0]++;o[1]+=g.defense===r.d;o[2]+=g.minutes===shown.get(r.player_id,r.game_id).app_minutes;
  }
  db.close();
  assert.deepEqual(out,{2000:[44,41,44],2005:[50,47,50],2010:[48,43,48],2015:[65,61,65],2020:[72,71,72]});
});
test('true minutes cover tracked and on-demand players and have an off switch',()=>{
  const listed=Object.entries(payload.trueMinutes).flatMap(([id,dates])=>Object.entries(dates).map(([date,[before,after]])=>({id:Number(id),date,before,after})));
  assert.equal(listed.length,1282);
  // Changes of more than a minute are in a file of their own. 1.14.3 swaps in
  // those up to two minutes and Hamilton's confirmed 40:09; 1.14.4 also Damon
  // Jones's 123 s row, confirmed by Basketball-Reference (34:05). 1.14.5 adds
  // 67 rows of two minutes or less that the earlier rebuild had passed over.
  const over=fs.readFileSync(path.join(root,'inputs/minutes_overlay_2000_05_over60.txt'),'utf8').trim().split(';').flatMap(part=>{
    const [game,players]=part.split(':');
    return players.split(',').map(item=>({game,id:Number(item.split('=')[0]),after:Number(item.split('=')[1])}));
  });
  assert.equal(over.length,151);
  const more=fs.readFileSync(path.join(root,'inputs/minutes_overlay_2000_05_more.txt'),'utf8').trim().split(';').flatMap(part=>{
    const [game,players]=part.split(':');
    return players.split(',').map(item=>({game,id:Number(item.split('=')[0]),after:Number(item.split('=')[1])}));
  });
  assert.equal(more.length,67);
  assert.equal(new Set(more.map(r=>r.game+'/'+r.id)).size,67);
  for(const r of more)assert.ok(!over.some(o=>o.game===r.game&&o.id===r.id),'in two lists');
  const {roster:everyone}=load([...new Set([...listed,...over].map(r=>r.id+'/2000'))]);
  const find=(list,r)=>list.find(p=>p.id===r.id&&p.era===2000).games.find(g=>g.date===r.date);
  const off=C.prepare(payload,false).roster;
  const cut=thresholds[2000],tracked=new Set(off.filter(p=>p.era===2000).map(p=>p.id));
  let moved=0;
  for(const r of listed){
    const g=find(everyone,r);
    assert.equal(g.secs,r.after);
    assert.equal(g.minutes,C.gradeMinutes(r.after,cut));
    moved+=C.gradeMinutes(r.before,cut)!==g.minutes;
    if(tracked.has(r.id))assert.equal(find(off,r).secs,r.before);
  }
  assert.equal(moved,1282);
  assert.equal(listed.filter(r=>Math.abs(r.after-r.before)>60).length,168); // all 151 over a minute, Jacobsen and 16 of the 1.14.5 rows
  assert.deepEqual(listed.filter(r=>Math.abs(r.after-r.before)>120).map(r=>r.id).sort(),[1800,1888,2418]);
  const db=new DatabaseSync(path.join(root,'build/nba.sqlite'),{readOnly:true});
  const row=db.prepare('SELECT date,seconds,minutes FROM games WHERE game_id=? AND player_id=? AND era=2000');
  let tracked2=0,held=0;
  for(const r of over){
    assert.ok(everyone.some(p=>p.id===r.id&&p.era===2000));
    const g=row.get(r.game,r.id);if(!g)continue; // not tracked
    tracked2++;
    const now=find(roster,{id:r.id,date:g.date}),gap=Math.abs(g.seconds-r.after);
    assert.ok(gap>60);
    const confirmed={1888:2409,1800:2045}[r.id];
    if(gap<=120||confirmed){
      // The stored row is unchanged; Lens uses the true time when it loads.
      assert.deepEqual(payload.trueMinutes[r.id][g.date],[g.seconds,confirmed??r.after]);
      assert.equal(now.secs,payload.trueMinutes[r.id][g.date][1]);
    }else{
      held++;
      assert.deepEqual([now.secs,now.minutes],[g.seconds,g.minutes]);
      assert.equal(payload.trueMinutes[r.id]?.[g.date],undefined);
    }
  }
  // Every 1.14.5 row is used as listed, within two minutes of its box score.
  let tracked3=0;
  for(const r of more){
    const g=row.get(r.game,r.id);
    if(g){
      tracked3++;
      assert.deepEqual(payload.trueMinutes[r.id][g.date],[g.seconds,r.after]);
      assert.equal(find(roster,{id:r.id,date:g.date}).secs,r.after);
    }
    const day=listed.find(x=>x.id===r.id&&x.after===r.after);
    assert.ok(day&&Math.abs(day.after-day.before)<=120);
  }
  assert.equal(tracked3,16);
  db.close();
  assert.equal(tracked2,35);
  assert.equal(held,0); // 1.14.4: no row over two minutes is left on its box score
  // Bosh on 2005-03-11 was stored as 48:00 and played 43:24. Same band, so it
  // is not listed. Jacobsen was stored as 33:43 and played 28:00.
  assert.deepEqual(payload.trueMinutes[2418]['2005-02-13'],[2023,1680]);
  // Ilgauskas stays as stored. Foster played 38:33, stored as 39:00.
  assert.equal(payload.trueMinutes[980]?.['2004-03-27'],undefined);
  assert.deepEqual(payload.trueMinutes[1902]['2004-12-17'],[2340,2313]);
  const changed=structuredClone(payload);
  Object.values(changed.trueMinutes[977]??changed.trueMinutes[1717])[0][0]--;
  assert.throws(()=>C.prepare(changed),/Stored minutes changed/);
});
test('printed PPG is checked against games of 5+ minutes, never blanked quietly',()=>{
  const p=C.findPlayer(roster,'Andre Iguodala',2005),known=Math.round(p.ppg*10)/10;
  const state=ppg=>C.ppgCheck({ppg},p).state;
  assert.deepEqual([0,.1,.2,1,1.1].map(d=>state(Math.round((known+d)*10)/10)),['match','match','near','near','check']);
  assert.equal(state(null),'missing');
});
test('every recorded card: our 5+ minute average rounds to the printed PPG or sits 0.1 away',()=>{
  const {rows}=compare();
  assert.equal(rows.length,229);
  assert.equal(rows.filter(r=>r.exact).length,196);
  assert.equal(rows.filter(r=>r.state==='match').length,228);
  // One misread recording. Another recording of the same player shows 23.4.
  assert.deepEqual(rows.filter(r=>r.state!=='match').map(r=>[r.name,r.era,r.ppg,r.known,r.state]),[['Michael Redd',2005,19.3,23.4,'check']]);
});
test('one game of 5+ minutes: fraction and flag only, no Est, W or SD',()=>{
  const zoran=load(['204054/2010']).roster.find(p=>p.id===204054);
  const game=zoran.games.find(C.counted);
  const card={name:zoran.name,pid:zoran.id,era:2010,pace:game.pace,defense:game.defense,minutes:game.minutes};
  const line=game.points-.5,r=C.analyze([zoran],card,line);
  assert.deepEqual([r.count,r.exact.over,r.exact.n],[1,1,1]);
  assert.equal(r.assessment.rate,null);assert.match(r.assessment.reason,/Fewer than 5 games/);
  assert.equal(r.weighted.rate,null);assert.match(r.weighted.reason,/Fewer than 5 games/);
  const {window,el,messages,detail}=panel(true);
  el('eraPoints').textContent=eraPoints;
  el('dashboard').onclick();
  window.lensResult({text:`Line ${line}\n${zoran.name} 2010-15 ${card.pace} ${card.defense} ${card.minutes}`});
  const asked=messages.findLast(m=>m.action==='history');
  assert.deepEqual(JSON.parse(JSON.stringify(asked.value)),[[204054,2010]]);
  window.lensResult({history:JSON.parse(require('node:child_process').execFileSync('python3',['-c',
    `import json
from pathlib import Path
from overlay.history import lookup
print(json.dumps(lookup(Path('.'),json.load(open('build/history-index.json')),[[204054,2010]])))`],{cwd:require('node:path').join(__dirname,'..')}))});
  const list=el('rows').innerHTML;
  assert.match(list,/Small sample · 1 game</);assert.match(list,/Pts SD needs 2 games/);
  assert.match(list,/1 \/ 1/);assert.doesNotMatch(list,/100/);
  assert.match(list,/W —/);
  detail(0);
  const sheet=el('sheet').innerHTML;
  assert.match(sheet,/Small sample · 1 game of 5\+ minutes in this era\. Est and W need 5\./);
  // The interval may reach 100%. The rate itself is never printed as one.
  assert.match(sheet,/H = 1 \/ 1 · small sample/);
  assert.doesNotMatch(sheet.replace(/[\d.]+% – 100\.0%/,''),/100(\.0)?%/);
  el('eraDisclosure').open=true;el('eraDisclosure').ontoggle();
  assert.match(el('eraValues').innerHTML,/5\+ min.*Small sample · 1 game.*Needs 2.*All games: mean .* n 16 /);
});
test('a one-match card keeps its rate and flag but never gets the star, on the board and live',()=>{
  const once={name:"Amar'e Stoudemire",pid:2405,era:2005,pace:'Slow',defense:'Weak',minutes:'High'};
  const x=C.analyze(roster,once,16.5).exact;
  assert.deepEqual([x.over,x.n],[1,1]);
  const {window,el}=panel(true);
  el('dashboard').onclick();
  window.lensResult({text:"Line 16.5\nAmar'e Stoudemire 2005-10 Slow Weak High\nAndre Iguodala 2005-10 17.2 Fast Med High"});
  const [first,second]=el('rows').innerHTML.split('<button').slice(1);
  assert.match(first,/Stoudemire/);assert.match(first,/1 \/ 1/);assert.match(first,/gold/);
  assert.doesNotMatch(first,/data-rank|★|◆/);
  assert.match(second,/Iguodala/);assert.match(second,/data-rank="top"/);assert.match(second,/★/);
  const rows=[once,{...iguodala,ppg:17.2}].map(card=>{
    const r=C.analyze(roster,card,16.5);return {card,line:16.5,...r.exact,estimate:r.assessment.rate};});
  const live=panel(true);
  live.window.overlayStatus('Connected');
  live.window.liveFrame(rows,2,false,{picks:[1]},0);
  // 1.14.3: best first, so the starred card heads the list and the unranked one follows.
  const [b,a]=live.el('liveRows').innerHTML.split('class="liveRow"').slice(1);
  assert.match(b,/Iguodala/);
  assert.match(a,/Stoudemire/);assert.match(a,/1 \/ 1/);assert.match(a,/gold/);
  assert.doesNotMatch(a,/data-rank|★|◆/);
  assert.match(b,/data-rank="top"/);assert.match(b,/★/);
  // Alone on the board, nothing is ranked and nothing is compared.
  live.window.invalidateLive(1);live.window.liveFrame(rows.slice(0,1),3,false,{picks:[1]},1);
  assert.doesNotMatch(live.el('liveRows').innerHTML,/data-rank/);
  // The need line decides going on; the status says nothing of it.
  assert.equal(live.el('liveStep').textContent,'');
});
test('a player with 5 to 19 games gets the flag and keeps the rates',()=>{
  const p=C.findPlayer(roster,'Andre Iguodala',2005);
  const some=n=>({...p,games:p.games.filter(C.counted).filter(g=>g.minutes==='High').slice(0,n)});
  for(const [n,rated] of [[4,false],[5,true],[19,true]]){
    const r=C.analyze([some(n)],{...iguodala,pace:some(n).games[0].pace,defense:some(n).games[0].defense},10.5);
    assert.equal(r.count,n);
    assert.equal(r.weighted.reason?.startsWith('Fewer')??false,!rated);
  }
});
test('the panel shows W beside H, and the era figures lead with 5+ minute games',()=>{
  const {window,el,detail}=panel(true);
  el('eraPoints').textContent=eraPoints;
  el('dashboard').onclick();
  window.lensResult({text:'Line 16.5\nAndre Iguodala 2005-10 17.2 Fast Med High'});
  const list=el('rows').innerHTML;
  assert.match(list,/13 \/ 20/);assert.match(list,/65\.0%/);assert.match(list,/W 64\.0% · 23\.[45] g/);
  assert.doesNotMatch(list,/Small sample/);
  detail(0);
  const sheet=el('sheet').innerHTML;
  assert.match(sheet,/H · history.*65\.0%.*W · weighted.*64\.0%.*Est.*63\.6%/);
  el('eraDisclosure').open=true;el('eraDisclosure').ontoggle();
  const games=roster.find(p=>p.id===2738&&p.era===2005).games.filter(C.counted),n=games.length;
  const mean=games.reduce((s,g)=>s+g.points,0)/n,sd=Math.sqrt(games.reduce((s,g)=>s+(g.points-mean)**2,0)/(n-1));
  const html=el('eraValues').innerHTML;
  for(const v of [mean.toFixed(2),sd.toFixed(2),String(Math.max(...games.map(g=>g.points)))])assert.ok(html.includes(v),v);
  assert.ok(html.indexOf('5+ min')<html.indexOf('All games:'));
});
test('an evaluation saved by the previous version still opens, unchanged and labelled',()=>{
  const old=require('./earlier-evaluation.json');
  const open=record=>{
    const raw=JSON.stringify(record),key='chalk.lens.evaluation.1.'+record.id;
    return J.open(()=>({length:1,key:()=>key,getItem:()=>raw,setItem(){throw Error('No write expected')}}));
  };
  assert.equal(old.method,J.earlier);assert.notEqual(old.method,J.method);
  const kept=open(old);
  assert.equal(kept.warning,'');assert.deepEqual(kept.records,[old]);
  for(const change of [b=>b.offers[0].result.assessment.rate=.5,b=>b.offers[0].result.assessment.useCard=false,
    b=>b.method=J.method,b=>b.method='H/Est 3']){
    const bad=structuredClone(old);change(bad);
    assert.equal(open(bad).records.length,0,String(change));
  }
});
