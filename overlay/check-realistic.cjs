const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const R=require('./realistic.cjs'),C=require('./model.cjs'),L=require('./ladder.cjs');
const {roster}=C.prepare(require('../build/overlay-data.json'));
const near=(a,b,by,why='')=>assert.ok(Math.abs(a-b)<=by,why+' '+a+' is not '+b);
const player=(id,era)=>roster.find(p=>p.id===id&&p.era===era);
const hints=s=>Object.fromEntries(s.split(' ').map((v,i)=>[['pace','defense','minutes'][i],v]));

// From the calibration audit: H, W and Realistic on the data that Lens uses.
const audited=[['Andre Iguodala',2738,2005,'Fast Avg High',16.5,1,.65,.64,.7144],
  ['Rashard Lewis',1740,2005,'Slow Elite High',14.5,1,.8947,.8861,.8733],
  ['Joe Johnson',2207,2005,'Med Weak High',21.5,2,.5938,.527,.5454],
  ['Chauncey Billups',1497,2005,'Slow Weak High',20.5,3,.6364,.5732,.5783],
  ['Metta World Peace',1897,2000,'Slow Avg High',19.5,4,.4167,.4629,.5128],
  ['Ray Allen',951,2000,'Med Weak High',23.5,5,.5652,.5676,.5578],
  ["D'Angelo Russell",1626156,2020,'Slow Elite Med',24.5,6,0,.1932,.3067]];
test('Realistic gives the audited value for seven cards, the same every time',()=>{
  const again=(()=>{delete require.cache[require.resolve('./realistic.cjs')];return require('./realistic.cjs');})();
  for(const [name,pid,era,text,line,round,H,W,want] of audited){
    const c={name,pid,era,...hints(text)},r=C.analyze(roster,c,line),got=R.rate(r.player,c,line,round);
    near(r.exact.rate,H,.00006,name+' H');near(r.weighted.rate,W,.00006,name+' W');
    near(got,want,.01,name);
    // Another start, another order and another number of draws before it change nothing.
    again.rate(r.player,{...c,pace:'Med'},line,8);
    assert.equal(again.rate(r.player,c,line,round),got);
    near(R.simulate(r.player,c,line,round,20000),want,.004,name+' over 20,000 draws');
  }
});
// The recipe written out once more, a label at a time and with other random numbers.
function plainly(p,card,line,round,draws){
  const t=R.tuning,games=p.games.filter(C.counted),logit=q=>Math.log(q/(1-q)),shown=card.pace+card.defense+card.minutes;
  let a=20261218,mass=0,sum=0;
  const random=()=>(a=Math.imul(a,48271)>>>0,(a%2147483647)/2147483647);
  const draw=odds=>{const u=random();return u<odds[0]?0:u<odds[0]+odds[1]?1:2;};
  const odds=games.map(g=>[C.bandOdds(g.paceValue+.2,p.cut.pace_med,p.cut.pace_fast,2.9),C.bandOdds(g.drtg-.2,p.cut.def_avg,p.cut.def_weak,.4)]);
  for(let j=0;j<draws;j++){
    const cells={};
    games.forEach((g,i)=>{
      const cell=cells[C.bands.pace[draw(odds[i][0])]+C.bands.defense[draw(odds[i][1])]+g.minutes]??={n:0,over:0};
      const weight={Low:.6155,Med:1.1129,High:1}[g.minutes];
      cell.n+=weight;if(g.points>line)cell.over+=weight;
    });
    if(!cells[shown])continue;
    const chance=c=>c.n*Math.exp(-2.2057*(logit(Math.min(.98,Math.max(.02,c.over/c.n)))-t.target[round])**2);
    const w=chance(cells[shown])/Object.values(cells).reduce((s,c)=>s+chance(c),0);
    mass+=w;sum+=w*cells[shown].over/cells[shown].n;
  }
  return mass?sum/mass:null;
}
test('the fast draw agrees with the recipe written out',()=>{
  for(const [id,era,text,line,round] of [[2738,2005,'Fast Avg High',16.5,1],[1626156,2020,'Slow Elite Med',24.5,6],[1897,2000,'Med Weak Low',8.5,3],[203081,2015,'Med Weak High',30.5,7],[201939,2010,'Slow Elite High',22.5,8]]){
    const c=hints(text),p=player(id,era);
    near(R.simulate(p,c,line,round,20000),plainly(p,c,line,round,4000),.015,p.name);
  }
});
test('nothing is shown without a round, a history, readable hints or a card that could be dealt',()=>{
  const p=player(2738,2005),c=hints('Fast Avg High');
  assert.ok(R.rate(p,c,16.5,1));
  for(const round of [0,9,null,undefined,1.5,'1'])assert.equal(R.rate(p,c,16.5,round),null);
  for(const bad of [undefined,null,{},{...p,cut:undefined},{...p,games:undefined}])assert.equal(R.rate(bad,c,16.5,1),null);
  for(const k of ['pace','defense','minutes'])assert.equal(R.rate(p,{...c,[k]:null},16.5,1),null);
  for(const line of [null,NaN,-1])assert.equal(R.rate(p,c,line,1),null);
  // Twenty games of High minutes can never be dealt as a Low card.
  const high={...p,games:p.games.filter(g=>C.counted(g)&&g.minutes==='High').slice(0,20)};
  assert.equal(R.rate(high,hints('Fast Avg Low'),16.5,1),null);
  assert.equal(R.rate({...p,games:[]},c,16.5,1),null);
});
test('whole percents round halves up, in one place',()=>{
  for(const [x,shown] of [[.785,79],[.645,65],[.525,53],[.6449,64],[0,0],[1,100],[.5,50]])assert.equal(R.whole(x),shown,x);
  assert.doesNotMatch(fs.readFileSync(__dirname+'/panel.js','utf8'),/Math\.round\([^)]*(?:chance|needs)/);
});
// 1.14.1: the badges and the star use Typical (Realistic.rate) and nothing else of it.
test('Realistic reaches the badges and the star only as Realistic.rate; its tuning and tip stay in the panel',()=>{
  assert.ok([R.tuning,...Object.values(R.tuning).filter(x=>typeof x==='object')].every(Object.isFrozen));
  const text=f=>fs.readFileSync(__dirname+'/'+f,'utf8');
  for(const f of ['model.cjs','journal.cjs','runs.js','book.js','Reader.swift'])
    assert.doesNotMatch(text(f),/realistic|usualBest/i,f);
  for(const f of ['ladder.cjs','Overlay.swift','Scoring.swift','Lens.swift'])
    assert.doesNotMatch(text(f),/usualBest|tuning|cashOut|Realistic\.(?!rate\b|whole\b)\w+/,f);
  assert.deepEqual([...text('Scoring.swift').matchAll(/Realistic\.(\w+)\(/g)].map(m=>m[1]),['rate']);
  // The same whole percent everywhere.
  for(const x of [0,.005,.6449999999,.645,.6449,1])assert.equal(R.whole(x),L.whole(x));
});

// The usual best card as the audit had it, from a larger set of boards.
const audit=[null,null,.677,.661,.640,.583,.471,.471,.471];
const ten=(best,...more)=>[best,...more,...Array(10)].slice(0,10).map(c=>({n:12,chance:.3,read:true,...c}));
test('the worth of each payout and what both modes want, against the audit',()=>{
  const worth=[1.85,2.74,4.14,6.47,11.09,23.55,50,100],ev=[45.7,48.3,50.3,49.6,42.5,40,50],safe=[59,61.3,62,59.9,58.5,55.3,69.9];
  R.worth('ev',audit).slice(1).forEach((v,i)=>near(v,worth[i],.0051,'V'+(i+1)));
  for(let i=0;i<7;i++){
    near(100*R.needs('ev',i+2,audit),ev[i],.051,'Max EV R'+(i+2));
    near(100*R.needs('safe',i+2,audit),safe[i],.051,'Play safe R'+(i+2));
  }
  // 1.14.4: the needs look ahead at how often the top pick really passed (Dec 19-20),
  // as the math check and the every-number audit worked them out.
  const real={ev:[56.4,58.5,59.1,55.0,50.0,40.0,50.0],safe:[61.9,63.1,62.0,59.9,58.5,55.3,69.9]};
  for(let i=0;i<7;i++)for(const mode of ['ev','safe'])near(100*R.needs(mode,i+2),real[mode][i],.051,'real '+mode+' R'+(i+2));
  assert.deepEqual(R.tuning.pickPass.slice(2).map(p=>Math.round(1000*p)/1000),[.645,.648,.622,.529,.361,.361,.361]);
  // With nothing above worth a try, each payout is worth itself.
  assert.deepEqual(R.worth('ev',audit.map(()=>0)).slice(1),L.cash.slice(1).map(v=>v/500));
  // R8 by hand: 50x now or 100x. Max EV wants a half, Play safe ln(70/20) / ln(120/20).
  near(R.needs('ev',8),.5,1e-12);near(R.needs('safe',8),Math.log(3.5)/Math.log(6),1e-12);
});
test('the auditor’s boards: who suggests the cash',()=>{
  // 1.14.4: from R5 the tip speaks as soon as the best is under the need (R8 .47 under Max EV's .5, R5 .56 under Play safe's .599).
  const boards=[[2,.66,0,0],[7,.45,0,1],[7,.34,1,1],[8,.47,1,1],[8,.44,1,1],[6,.5,0,1],[5,.56,0,1],[1,.05,0,0]];
  for(const table of [undefined,audit]){
    const tips=(round,cards,...solved)=>['ev','safe'].map(mode=>Number(!!R.cashOut(mode,round,cards,solved.length?solved[0]:false,table)));
    for(const [round,chance,...want] of boards)assert.deepEqual(tips(round,ten({chance,n:20})),want,'R'+round+' '+chance);
    const all4=ten({}).map(c=>({...c,n:4}));
    assert.deepEqual(tips(8,all4),[0,0]);
    assert.deepEqual(tips(8,ten({chance:.3,n:20},{read:false})),[0,0]);
    assert.deepEqual(tips(8,ten({chance:.4,n:20},{chance:.72,n:5})),[0,0]); // a card with 5 games counts (.72 is over both R8 needs)
    for(const solved of [true,null,undefined])assert.deepEqual(tips(8,ten({chance:.3,n:20}),solved),[0,0]);
    // A strong card on R2 keeps both quiet. A very weak R8 board moves both.
    assert.deepEqual(tips(2,ten({chance:.85,n:30})),[0,0]);
    assert.deepEqual(tips(8,ten({chance:.2,n:30})),[1,1]);
  }
});
test('a tip needs the best card a full margin short in R2-R4, any way short from R5, and says what it went by',()=>{
  assert.equal(R.tuning.margin,.05);assert.equal(R.tuning.sharpFrom,5);
  assert.deepEqual([2,3,4,5,6,7,8].map(R.margin),[.05,.05,.05,0,0,0,0]);
  for(const mode of ['ev','safe'])for(let round=2;round<9;round++){
    const least=R.needs(mode,round),edge=least-R.margin(round);
    const tip=chance=>R.cashOut(mode,round,ten({chance:.1,n:200},{chance,n:20}),false);
    assert.equal(R.cashOut(mode,round,ten({chance:least,n:20}),false),null);
    if(round<5){
      assert.equal(tip(edge+1e-9),null,mode+' R'+round);
      assert.deepEqual(tip(edge),{mode,round,hold:L.cash[round-1]/500,chance:edge,needs:least});
      // The two whole percents never look alike.
      assert.ok(R.whole(edge)<R.whole(least));
    }else{
      // From R5 the top badge runs 6-9 points high (Dec 19-20), so under the need is short enough.
      const under=least-1e-9;
      assert.deepEqual(tip(under),{mode,round,hold:L.cash[round-1]/500,chance:under,needs:least});
    }
  }
});
test('cards with under 5 games or no Realistic are passed over, and ten must be read',()=>{
  const tip=(...cards)=>R.cashOut('safe',8,ten(...cards),false);
  assert.equal(tip({chance:.4},{chance:.9,n:4}).chance,.4);
  assert.equal(tip({chance:.4},{chance:.9,n:undefined}).chance,.4);
  assert.equal(tip({chance:.4},{chance:null,n:50}).chance,.4);
  assert.equal(tip({chance:.9,n:5}),null);
  assert.equal(R.cashOut('safe',8,ten({}).map(c=>({...c,chance:null})),false),null);
  for(const mode of ['safe','ev']){
    assert.ok(R.cashOut(mode,8,ten({}),false));
    for(const round of [0,1,9,null,undefined,2.5,'8'])assert.equal(R.cashOut(mode,round,ten({}),false),null);
    for(const list of [ten({}).slice(1),[...ten({}),ten({})[0]],ten({read:undefined}),null,undefined])assert.equal(R.cashOut(mode,8,list,false),null);
  }
  for(const mode of ['','EV',null,undefined])assert.equal(R.cashOut(mode,8,ten({}),false),null);
});
