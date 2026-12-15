const assert=require('node:assert/strict');
const test=require('node:test');
const C=require('./model.cjs');
const {roster,boards,thresholds}=C.prepare(require('../build/overlay-data.json'));
const sga={pid:1628983,name:'Shai Gilgeous-Alexander',era:2020,pace:'Med',defense:'Weak',minutes:'High'};
test('SGA five-season boundaries use season end, not calendar year',()=>{
  const recent=C.analyze(roster,sga,17.5);
  const earlier=C.analyze(roster,{...sga,era:2015},17.5);
  assert.deepEqual([recent.base.over,recent.base.n,recent.exact.over,recent.exact.n],[283,309,43,44]);
  assert.deepEqual([earlier.base.over,earlier.base.n,earlier.exact.over,earlier.exact.n],[52,152,14,22]);
  assert.deepEqual([recent.minutes.n,recent.withPace],[160,84]);
  assert.equal(C.analyze(roster,sga,17.5,'rs').base.n,310);
  assert.equal(C.analyze(roster,sga,17.5,'finishers').base.n,170);
  assert.equal(C.analyze(roster,sga,17.5,'six').base.n,310);
  for(const r of [recent,earlier]) assert.ok(r.games.every(g=>g.end>r.player.era && g.end<=r.player.era+5 && g.phase==='RS'));
});
test('no substitution for missing data, malformed years or a different player',()=>{
  for(const fields of [{era:2010},{era:null},{pid:977},{pid:null},{pace:null},{name:'Shai'},{minutes:'Very high'}]){
    const result=C.analyze(roster,{...sga,...fields},17.5);
    assert.ok(result.error);assert.equal(result.adjusted,undefined);
  }
  const p=roster.find(p=>p.id===sga.pid && p.era===2020);
  const empty=C.analyze([{...p,games:[]}],sga,17.5);
  assert.equal(empty.adjusted,null);assert.equal(empty.exact.rate,null);
  assert.equal(C.analyze(roster,sga,null).error,'Set line');
  assert.equal(C.readEra('2015 - 25'),null);
  assert.equal(C.readEra('2020 – 2025'),2020);
});
test('strict line clears, ties stay in denominator, estimates change with line',()=>{
  assert.deepEqual(C.summary([16,17,18].map(points=>({points})),17),{n:3,over:1,under:1,push:1,mean:17,rate:1/3});
  assert.ok(C.analyze(roster,sga,25.5).adjusted<C.analyze(roster,sga,17.5).adjusted);
});
test('recorded ten-card boards reproduce independent SQL counts in board order',()=>{
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(require('node:path').join(__dirname,'../build/overlay.sqlite'),{readOnly:true});
  const exact=db.prepare(`SELECT date,points FROM research WHERE phase='RS'
    AND player_id=? AND era=? AND pace=? AND defense=? AND minutes=? ORDER BY date DESC`);
  try {
    for(const b of Object.values(boards)) {
      assert.equal(b.cards.length,10);
      for(const c of b.cards) {
        const r=C.analyze(roster,c,b.line);
        const rows=exact.all(c.pid,c.era,c.pace,c.defense,c.minutes);
        assert.deepEqual(r.games.map(g=>g.date),rows.map(g=>g.date));
        assert.equal(r.exact.over,rows.filter(g=>g.points>b.line).length);
        assert.ok(r.base.n>=r.minutes.n && r.minutes.n>=r.withPace && r.withPace>=r.exact.n);
        assert.equal(C.opponents(r.games).reduce((sum,g)=>sum+g.n,0),r.exact.n);
        if (!rows.length || rows.length===r.minutes.n) assert.equal(r.adjusted,null);
        else assert.ok(Number.isFinite(r.adjusted) && r.adjusted>=0 && r.adjusted<=1);
      }
    }
  } finally {
    db.close();
  }
});
test('pasted text normalizes spelling, medium defense and short ending years',()=>{
  const input=C.readText("Line to beat 17.5\nJonas Valanciunas 2020-25 14.2 Med Med Medium\nD’Angelo Russell 2015 — 2020 Fast Weak Med",roster);
  assert.equal(input.line,17.5);
  assert.equal(input.cards[0].pid,202685);
  assert.equal(input.cards[0].defense,'Avg');
  assert.equal(input.cards[1].pid,1626156);
});
test('two-column capture, split labels, overlapping scans and conflicting lines',()=>{
  const b=(t,x,y,w=.18)=>({t,x,y,w,h:.025});
  const boxes=[b('Line to beat',.05,.02),b('15.5',.05,.06),b('PICK TWO PLAYERS TO GO OVER 15.5',.2,.12,.6)];
  for(const [i,x] of [.12,.62].entries()){
    boxes.push(b(i?'Damian Lillard':'Brandon Jennings',x,.35,.25),b(i?'2020 - 2025':'2010 - 2015',x,.39,.24),
      b('Pace',x,.45),b('Slow',x+.18,.45,.1),b(i?'Opp Def. Elite':'Opp Def. Weak',x,.5,.26),b('Minutes High',x,.55,.26));
  }
  const parsed=C.readImage(boxes,roster);
  assert.equal(parsed.line,15.5);
  assert.deepEqual(parsed.cards.map(c=>[c.pid,c.pace,c.defense,c.minutes]),[[201943,'Slow','Weak','High'],[203081,'Slow','Elite','High']]);
  assert.equal(C.merge(parsed.cards,parsed.cards).duplicates,2);
  assert.equal(C.merge(parsed.cards,[{...parsed.cards[0],minutes:'Low'}]).conflicts,1);
  assert.equal(C.merge(boards['1'].cards,[sga]).overflow,1);
  const conflict=C.readImage([...boxes,b('Over 17.5',.02,.92)],roster);
  assert.equal(conflict.line,null);assert.equal(conflict.conflict,true);
});
if (process.env.OCR_FIXTURE) test('Vision text and box geometry round-trip',()=>{
  const boxes=JSON.parse(require('node:fs').readFileSync(process.env.OCR_FIXTURE,'utf8'));
  const input=C.readImage(boxes,roster);
  assert.equal(input.line,17.5);
  assert.deepEqual(input.cards.map(c=>[c.pid,c.era,c.pace,c.defense,c.minutes]),[
    [1628983,2020,'Med','Weak','High'],[203081,2020,'Slow','Elite','High'],
    [201943,2010,'Slow','Weak','High'],[977,2000,'Fast','Avg','High']]);
});
test('weighted estimate uses grade distances, strict outcomes and only the same minutes band',()=>{
  const player=roster.find(p=>p.id===sga.pid&&p.era===sga.era);
  const game={...player.games[0],phase:'RS',research:1,pace:sga.pace,defense:sga.defense,minutes:sga.minutes,points:18};
  const games=[game,{...game,defense:'Avg',points:17},{...game,defense:'Elite',points:16},
               {...game,pace:'Fast',defense:'Elite',points:30},{...game,minutes:'Low',points:100},
               {...game,phase:'PO',points:100},{...game,research:0,points:100}];
  const r=C.analyze([{...player,games}],sga,17);
  assert.deepEqual([r.base.n,r.minutes.n,r.withPace,r.exact.n],[5,4,3,1]);
  assert.ok(Math.abs(r.adjusted-(27+8)/(27+18+12+8))<1e-12);
  assert.equal(C.analyze([{...player,games:[game]}],sga,17).adjusted,null);
  assert.equal(C.analyze([{...player,games:games.slice(1)}],sga,17).adjusted,null);
});
test('candidate games and opponents are independent of line, PPG and score',()=>{
  const r=C.analyze(roster,sga,17.5);
  const other=C.analyze(roster,{...sga,ppg:30},33.5);
  assert.deepEqual(r.games,other.games);
  assert.deepEqual(C.opponents(r.games).slice(0,3),[{opp:'DAL',n:5},{opp:'POR',n:4},{opp:'SAC',n:4}]);
  assert.equal(C.spread(r.games).toFixed(3),'6.214');
  assert.equal(C.spread([r.games[0]]),null);
  assert.deepEqual(C.ranges(sga,thresholds[2020]),{minutes:'≥ 35',pace:'98.4 to < 103.5',defense:'≥ 112.6'});
  for(const g of r.games)assert.ok(g.secs>=2100 && g.paceValue>=98.4 && g.paceValue<103.5 && g.drtg>=112.6);
});
test('overlapping readings can fill a blank, but cannot silently overwrite PPG or hints',()=>{
  const missing={...sga,minutes:null,ppg:null};
  assert.deepEqual(C.merge([missing],[{...sga,ppg:29.3}]).cards,[{...sga,ppg:29.3}]);
  assert.equal(missing.minutes,null);
  const conflict=C.merge([{...sga,ppg:29.3}],[{...sga,ppg:14.6}]);
  assert.equal(conflict.conflicts,1);
  assert.equal(conflict.cards[0].ppg,29.3);
});
test('read a points label, keep ambiguous lines unset and exclude unrelated numbers',()=>{
  const card='Shai Gilgeous-Alexander 2020-25 29.3 Med Weak High';
  assert.equal(C.readText('Points to beat: 17,5\n'+card,roster).line,17.5);
  assert.equal(C.readText(card,roster).line,null);
  for(const label of ['Target 17.5 / Over 20.5', 'Line 17.5\nLine 21.5']){
    const r=C.readText(label+'\n'+card,roster);
    assert.equal(r.conflict,true);
    assert.equal(r.line,null);
  }
  const box=(t,y)=>({t,x:.2,y,w:.5,h:.04});
  assert.equal(C.readImage([box('Points to beat',0),box('20',.04)],roster).line,20);
  assert.equal(C.readImage([box('Over 18.5 or over 17.5',0)],roster).conflict,true);
});
test('each sample respects the player, era and known exit switches',()=>{
  const card={...sga,minutes:'Low'};
  const game=roster.find(p=>p.id===sga.pid && p.era===sga.era).games.find(g=>g.date==='2022-01-28');
  Object.assign(card,{pace:game.pace,defense:game.defense,minutes:game.minutes});
  for(const sample of Object.keys(C.samples)){
    const r=C.analyze(roster,card,19.5,sample);
    assert.equal(r.games.includes(game),sample==='rs'||sample==='both'||(sample==='six'&&game.secs>=360));
    if(sample==='po')assert.ok(r.games.every(g=>g.phase==='PO'));
    if(sample==='research')assert.ok(r.games.every(g=>g.research && g.secs>0));
  }
});

test('five two-column screenshots combine into ten cards without crossing the center seam',()=>{
  const b=(t,x,y,w=.15,h=.017)=>({t,x,y,w,h});
  const pages=[];
  for(let i=0;i<10;i+=2) {
    const page=[b('Line to beat',.39,.25,.2),b('15.5 pts',.395,.28,.2,.04)];
    for(const [j,c] of boards[3].cards.slice(i,i+2).entries()){
      const x=.07+.475*j;
      page.push(b(String(c.ppg.toFixed(1)),x+.28,.45,.11,.033),b('Avg. PPG',x+.25,.50,.14),
        b(c.name,x,.55,.3),b(c.era+' - '+(c.era+5),x,.58,.17),
        b('Pace',x,.61,.08),b(c.pace,x+.27,.61,.09),
        b('Opp Def',x,.65,.14),b(c.defense,x+.27,.65,.09),
        b('Minutes',x,.68,.14),b(c.minutes,x+.27,.68,.09));
    }
    pages.push(page);
  }
  for (const [j,boxes] of pages.entries()) {
    const {marks,missing}=C.overlayFrame(boxes,roster,roster);
    assert.equal(marks.length,2);
    assert.deepEqual(missing,[]);
    for(const [i,mark] of marks.entries()) {
      assert.ok(mark.left>i/2 && mark.right<=(i+1)/2 && mark.right-mark.left>.15);
      assert.equal(mark.rate,C.analyze(roster,boards[3].cards[2*j+i],15.5).adjusted);
    }
  }
  const first=pages[0];
  for(const column of [0,1]) {
    const partial=first.filter(b=>!b.t.includes(' - ') || Math.floor(b.x*2)===column);
    const result=C.overlayFrame(partial,roster,roster);
    assert.deepEqual(result.marks,[C.overlayFrame(first,roster,roster).marks[column]]);
    const cropped=partial.filter(b=>b.t!=='High' || Math.floor(b.x*2)!==column);
    assert.deepEqual(C.overlayFrame(cropped,roster,roster).marks,[]);
  }
  assert.deepEqual(C.overlayFrame(first.slice(2),roster,roster).marks,[]);
  assert.deepEqual(C.overlayFrame([...first,b('Line 20.5',.2,.07)],roster,roster).marks,[]);
  assert.deepEqual(C.overlayFrame(first.filter(t=>t.t!=='High'),roster,roster).marks,[]);
  const unknown=C.overlayFrame(first,roster,[]);
  assert.deepEqual(unknown.marks.map(m=>m.rate),[null,null]);
  assert.deepEqual(unknown.missing,[[200746,2010],[1884,2005]]);
  const batch=C.readBatch([...pages,pages[1]],roster);
  assert.equal(batch.line,15.5);
  const merged=C.merge([],batch.cards);
  assert.deepEqual(merged.cards,boards[3].cards);
  assert.equal(merged.duplicates,2);
  assert.equal(C.readBatch([pages[0],[]],roster).unreadable,1);
  assert.ok(C.readBatch([pages[0],[b('Line 16.5',.39,.25)]],roster).error);
});
test('invalid targets never produce an estimate',()=>{
  for(const line of [-1,NaN,Infinity,10.23,101,null,'17.5']){
    assert.equal(C.analyze(roster,sga,line).error,'Set line');
  }
});
test('live badges use only the current frame and are placed beside the correct card',()=>{
  const b=(t,x,y,w=.12,h=.019)=>({t,x,y,w,h});
  const boxes=[b('Line to beat',.4,.2,.2),b('17.5 pts',.41,.24,.18)];
  for(const [i,c] of [sga,boards['3'].cards[1]].entries()){
    const x=.07+.475*i;
    boxes.push(b(c.name,x,.4,.33),b(C.eraLabel(c.era),x,.43,.17),
      b('Pace',x,.48),b(c.pace,x+.28,.48,.08),
      b('Opp Def',x,.52),b(c.defense,x+.28,.52,.08),
      b('Minutes',x,.56),b(c.minutes,x+.28,.56,.08));
  }
  const frame=items=>C.overlayFrame(items,roster,roster);
  const {marks}=frame(boxes);
  assert.equal(marks.length,2);
  assert.ok(marks[0].right<.5 && marks[1].left>.5);
  assert.deepEqual(marks.map(m=>m.rate),[sga,boards['3'].cards[1]].map(c=>C.analyze(roster,c,17.5).adjusted));
  assert.equal(frame(boxes.slice(2)).marks.length,0);
  assert.equal(frame([...boxes,b('Over 18.5',.1,.1)]).marks.length,0);
  assert.equal(frame(boxes.slice(0,-1)).marks.length,1);
  assert.equal(frame(boxes.map(g=>g.t===sga.name?{...g,t:'Unknown Name'}:g)).marks[0].rate,null);
});
test('request only verified names, IDs and eras absent from the embedded roster',()=>{
  const [player]=require('../build/overlay-data.json').candidates;
  const dir=[...roster,player];
  const other={name:player.name,era:player.era,pid:player.id};
  assert.deepEqual(C.missingHistory(roster,dir,[sga,other,other]),[[player.id,player.era]]);
  for(const bad of [{name:'Bad OCR'},{era:1995},{pid:0}])
    assert.deepEqual(C.missingHistory(roster,dir,[{...other,...bad}]),[]);
  const copied=C.readText('Line 17.5\n29.3, Avg. PPG, Shai Gilgeous-Alexander, 2020 - 2025, Pace, Med, Opp Def, Weak, Minutes, High',roster);
  assert.deepEqual(copied.cards,[{...sga,ppg:29.3}]);
});

test('two amounts immediately below one line label stay unresolved',()=>{
  const box=(t,x,y,w)=>({t,x,y,w,h:.03});
  const result=C.readImage([box('Line to beat',.35,.1,.3),box('17.5',.36,.15,.1),box('19.5',.51,.15,.1)],roster);
  assert.equal(result.line,null);
  assert.equal(result.conflict,true);
});
test('explicit fields survive reordering and contradictory hints are never scored',()=>{
  const prefix='Line 17.5\nShai Gilgeous-Alexander 2020-25 ';
  const [card]=C.readText(prefix+'Minutes High Pace Med Defense Weak',roster).cards;
  assert.deepEqual(card,{...sga,ppg:null});
  const [bad]=C.readText(prefix+'Pace Slow Pace Fast Defense Weak Minutes High',roster).cards;
  assert.equal(C.analyze(roster,bad,17.5).error,'Check hints');
});
