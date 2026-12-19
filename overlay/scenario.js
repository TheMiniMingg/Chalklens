'use strict';
// Board selection is ephemeral. The live list uses only the accepted frame's
// round. Neither control is part of a bookmark or stored evaluation.
const money=cents=>'$'+(cents/100).toFixed(2).replace(/\.00$/,'');
function moveLabel(round){
  return round===1?'Entry → R1':round===9?'R8 banked':'R'+(round-1)+' → R'+round;
}
const roundControl=$('offerRound');
for(let r=1;r<=9;r++)roundControl.add(new Option(moveLabel(r),String(r)));
let boardTerms,boardIssue='',boardPicks=null;
function setOffer(context={}){
  boardTerms=context.terms;
  roundControl.value=Ladder.board(context.round)?String(context.round):'';
  roundControl.disabled=Ladder.board(context.round);
  $('plan').value=context.changed?'other':'guide';
  $('plan').disabled=!!context.changed;
}
roundControl.onchange=$('plan').onchange=()=>render();
let snapshotExpiry;
$('confirmOffers').onchange=()=>{
  clearTimeout(snapshotExpiry);
  render(true);
  if($('confirmOffers').checked)snapshotExpiry=setTimeout(()=>{
    if($('confirmOffers').checked)render();
  },30000);
};
$('confirmLive').onchange=()=>renderLive(true);
$('livePlan').onchange=()=>renderLive();
// How the cash-out tip judges a board. Play safe unless Max EV was chosen, and
// remembered like the autosave setting. It only changes a note in this panel.
const tipKey='chalk.lens.cashtip';
try{if(window.localStorage.getItem(tipKey)==='ev'){$('tipEV').checked=true;$('tipSafe').checked=false;}}catch{}
$('tipSafe').onchange=$('tipEV').onchange=()=>{
  try{window.localStorage.setItem(tipKey,$('tipEV').checked?'ev':'safe');}catch{} // else for this session only
  renderLive(true,true);
};
$('liveEst').onchange=()=>{renderLive();bridge?.postMessage({action:'badgeEmphasis',value:!$('liveEst').checked});};
// The checkbox is a temporary assertion about the rendered offers. Never
// trust a restored form value or keep it across page suspension.
function forgetOffers(){
  if($('confirmOffers').checked)render();
  if($('confirmLive').checked)renderLive();
}
window.addEventListener('pagehide',forgetOffers);
window.addEventListener('pageshow',forgetOffers);
window.addEventListener('visibilitychange',()=>{if(document.hidden)forgetOffers();});
const rankAttr=mark=>mark?' data-rank="'+mark+'"':'';
function marker(mark){
  if(!mark)return '';
  return '<span class="rank" aria-label="'+(mark==='top'?'Highest':'Within five percentage points')+'">'+
    (mark==='top'?'★':'◆')+'</span>';
}
// stars: the ranking behind ★ and ◆, Typical unless Est is compared.
function showScenario(live,ranking,items,blocked='',stars=ranking){
  if(sheet.open&&$('comparisonMath')?.dataset?.scope===(live?'live':'board'))sheet.close();
  const {metric,best,rated}=ranking;
  const ack=live?'confirmLive':'confirmOffers';
  const round=live?liveRound:Number(roundControl.value);
  const guide=$(live?'livePlan':'plan').value==='guide'&&(live||Ladder.termsOK(round,boardTerms));
  const picks=live?livePicks:boardPicks;
  const pickIssue=Ladder.pickIssue(round,picks);
  if(!blocked&&pickIssue&&(guide||picks.length))blocked=pickIssue;
  if(!blocked&&metric==='Est'&&items.some(i=>i.checkPPG))blocked='Check PPG · Est unavailable';
  const area=$(live?'liveScenario':'scenario');
  area.hidden=false;
  const key=metric;
  const model=Ladder.step(round,best,guide);
  const {threshold,state,now,next}=model;
  const status=$(live?'liveStep':'step');
  const note=$(live?'liveBasis':'basis');
  if(live)$('liveMove').textContent=round?moveLabel(round):'Round ?';
  const symbol={climb:'>',cash:'<',even:'='}[state];
  const ready=!blocked&&!!symbol&&Ladder.complete(items,metric);
  $(ack+'Label').hidden=!ready;
  if(!ready)$(ack).checked=false;
  const verified=ready&&$(ack).checked;
  const outcome=verified?{climb:'Favors climb',cash:'Favors cash',even:'Break-even'}[state]:
    ready?'Assessed only':'Incomplete';
  let summary;
  if(blocked)summary=blocked+' · no comparison';
  else if(state==='complete')summary='R8 banked · ladder complete';
  else if(state==='unknown')summary=live?'Round unknown · no comparison':'Set banked rung → offered board';
  else if(state==='schedule')summary='Schedule unverified or changed · unavailable';
  else if(state==='entry')summary='No cash yet · need 2 hits from different teams';
  else if(rated&&best===null)summary='No card has '+Ladder.leastMatches+'+ matches · no comparison';
  else if(!ready)summary='Incomplete · '+key+' '+rated+'/10 · no comparison';
  else if(!verified)summary='Assessed only · confirm all 10 for comparison';
  else{
    const digits=best!==threshold&&pct(best)===pct(threshold)?4:1;
    const fmt=v=>(100*v).toFixed(digits)+'%';
    summary=outcome+' · top '+key+' '+fmt(best)+' '+symbol+' '+fmt(threshold);
    if(best!==threshold&&fmt(best)===fmt(threshold))summary=outcome+' · top '+key+' just '+(best>threshold?'above ':'below ')+fmt(threshold);
  }
  status.textContent=summary;
  status.className=verified?'decision':'';
  const formula=blocked?'':now&&ready?'1 step · '+money(now)+' / '+money(next)+' · ':
    state==='entry'?'Pair eligibility & joint odds unknown · ':'';
  const assumption=!live&&picks===null&&now&&!blocked?'Assume 1 pick · ':'';
  note.textContent='Ladder only · '+assumption+formula+key+' '+rated+'/10';
  $(live?'liveCondition':'condition').textContent=!blocked&&now&&!ready?'Check all offers before comparing':'';
  $(live?'liveKey':'rankKey').textContent=stars.metric==='Typical'?'★ Best Typical   ◆ ≤2 pts':'★ Best '+stars.metric+'   ◆ ≤5 pp';
  $(live?'liveKey':'rankKey').title='Ranked cards need '+Ladder.leastMatches+'+ matched games';
  const control=$(live?'liveMath':'ladderMath');
  const show=()=>{
    if(control.onclick!==show||area.hidden||live&&paused)return;
    explainStep(round,guide&&!blocked,metric,items,live,verified&&$(ack).checked,summary,best);
  };
  control.onclick=show;
}
function explainStep(round,guide,metric,items,live,confirmed,summary,best){
  const {now,next,threshold,state}=Ladder.step(round,null,guide);
  let detail='<p class="warning">'+esc(summary)+'</p>';
  if(now&&confirmed&&Ladder.complete(items,metric)&&Ladder.probability(best)){
    const offers=items.map(({card,rates,result,exact})=>{
      const score=rates[metric];
      const tiedDisplay=score!==null&&score!==threshold&&(100*score).toFixed(4)===(100*threshold).toFixed(4);
      const label=score==null?'Unavailable':tiedDisplay?(score<threshold?'Just below':'Just above')+' break-even':(100*score).toFixed(4)+'% · '+
        ({climb:'Above',cash:'Below',even:'Break-even'})[Ladder.step(round,score,true).state];
      const counts=exact||result?.exact;
      const basis=(metric==='H'&&counts?.n?' · '+counts.over+'/'+counts.n:'')+(rates.n<Ladder.leastMatches?' · not ranked':'');
      return '<li><span>'+esc(card.name)+basis+'</span><b>'+label+'</b></li>';
    }).join('');
    const gross=best*next;
    const delta=gross-now;
    const difference=Math.abs(delta)<0.005?(best===threshold?'$0':'less than $0.00005'):'$'+(Math.abs(delta)/100).toFixed(5);
    const relation=best===threshold?'equal gross values':difference+(best>threshold?' above cash':' below cash');
    detail='<section id="stepEquation" class="precision"><h3>Banked R'+(round-1)+' → board R'+round+'</h3>'+
      '<p>Cash now = <strong>'+money(now)+'</strong>. One pick clears → take '+money(next)+' immediately. A miss pays $0.</p>'+
      '<p>Break-even = '+money(now)+' ÷ '+money(next)+' = <strong>'+(100*threshold).toFixed(4)+'%</strong>.</p>'+
      '<p>Suppose p equals the top '+metric+' rate ('+(100*best).toFixed(4)+'%). Continue = p × '+money(next)+' + (1 − p) × $0 ≈ <strong>$'+(gross/100).toFixed(5)+'</strong>, '+relation+'.</p>'+
      '<p>Gross guide amounts for a $5 entry. Only one step. Future choices, pool prizes and points are excluded. Neither matched history nor experimental Est gives calibrated odds. A hidden game or later games can be in the sample.</p></section>'+
      '<p>'+esc(live?C.samples.rs:C.samples[$('sample').value])+'. H = games over the line / games matching player, era and all three hints. W weighs every same-minutes game by how likely it is to have printed the pace and defense hints, and is not ranked. Est uses the experimental blend. Display rounded, comparison uses full precision.</p>'+
      '<h3>Current offers · '+metric+' · line '+(live?liveLine:line)+'</h3><ul class="offerMath">'+offers+'</ul>'+
      '<p>Each row compares one assessed offer to break-even using unrounded values. The summary compares the highest rate among cards with '+Ladder.leastMatches+'+ matched games. The others are marked not ranked. A board result requires 10 distinct rated players and your confirmation that they are current and eligible.</p>'+
      '<h3>Separate guide comparison</h3><p>The guide’s continuing-value cutoff here is '+pct(Ladder.continuing(round))+
      ' if every remaining pick has the same independent probability p. Work back from R8 using the larger of cash now and p × next value. The panel uses only one step.</p>';
  }
  startSheet('Cash or continue · math',
    (live?'<span id="liveCalculation"></span>':'')+
    '<div id="comparisonMath" data-scope="'+(live?'live':'board')+'">'+detail+'</div>'+
    '<p>What if these were the available offers before the cash decision? Confirm the banked rung, timing and gross payouts. Only rated offers here enter the calculation. Rewind has 10 cards. Confirm all 10 belong to one board before interpreting a result.</p>'+
    '<p>Captured boards need an explicit one-pick instruction after R1. Unknown or conflicting instructions block the comparison. Reset and scan the full instruction again. Hand-entered scenarios assume the guide pick count.</p>'+
    '<p>Check PPG withholds captured Est from ranking and guidance when card PPG is missing, conflicting or unsuitable. Unsuitable means more than 1 point from our average over games of 5+ minutes. A smaller gap is only noted. Rescan or correct the printed PPG and reconfirm. H and W do not use the printed PPG.</p>'+
    '<p>Live capture clears the board after 15 seconds without a readable image buffer. Repeated images keep the stream active even if the source is frozen. Verify the board and reset if unsure. Snapshot confirmation lasts up to 30 seconds.</p>'+
    '<p>Offer timing and actual terms must be checked against the current board.</p>'+
    '<p>Gross guide payouts for a $5 entry. A separate pool can award points even on a miss. Pool prizes and points are excluded. Total contest value is unknown.</p>'+
    '<h3>Entry → board R1</h3><p>No cash before R1. Both players must clear and be on different teams. Team eligibility and joint odds are unknown. No pair is inferred.</p>'+
    '<p>To recover $5 by taking $6.25 immediately at R1 requires 80% joint success. Only with equal, independent chances would that mean √0.8 ≈ 89.4427% each.</p>'+
    '<h3>Reading the marks</h3><p>★ marks all leaders and ◆ everyone else within five percentage points of the best, inclusive. Only cards with '+Ladder.leastMatches+' or more matched games are ranked. The others keep their rate but get no mark, and the comparison ignores them too. This is a visual rule only. It measures no uncertainty. Marks use displayed tenths. The ladder compares the highest unrounded value to the exact gross payout ratio.</p>'+
    '<p>Selected basis · '+(metric==='H'?'H, matched history':'Est, experimental estimate')+'. Board order, Games and History use H. Est sort or the live Est switch uses only Est. Neither is validated hidden-draw odds.</p>'+
    '<h3>Check the gross schedule</h3><p>'+Ladder.cash.slice(1).map((c,i)=>'R'+(i+1)+' '+money(c)).join(' · ')+
    '. One pick after R1. “If guide” assumes this schedule. Choose “Unknown” to turn the comparison off. Reset between boards, even when the line repeats.</p>');
}
