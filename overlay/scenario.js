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
$('livePlan').onchange=()=>renderLive();
// How the cash-out tip judges a board. Play safe unless Max EV was chosen, and
// remembered like the autosave setting. It only changes a note in this panel.
const tipKey='chalk.lens.cashtip';
try{if(window.localStorage.getItem(tipKey)==='ev'){$('tipEV').checked=true;$('tipSafe').checked=false;}}catch{}
$('tipSafe').onchange=$('tipEV').onchange=()=>{
  try{window.localStorage.setItem(tipKey,$('tipEV').checked?'ev':'safe');}catch{} // else for this session only
  renderLive(true,true);
  if(cards.length&&!$('scenario').hidden)render(); // the Board view's need line too
};
$('liveEst').onchange=()=>{renderLive();bridge?.postMessage({action:'badgeEmphasis',value:!$('liveEst').checked});};
const rankAttr=mark=>mark?' data-rank="'+mark+'"':'';
function marker(mark){
  if(!mark)return '';
  return '<span class="rank" aria-label="'+(mark==='top'?'Highest':'Close to the highest')+'">'+
    (mark==='top'?'★':'◆')+'</span>';
}
// The board's status and the Math sheet. No go-on verdict here: on a round 2+
// board the need line ("Holding $X · Play safe needs N%+") is the only one.
// stars: the ranking behind ★ and ◆, Typical unless Est is compared.
function showScenario(live,ranking,items,blocked='',stars=ranking){
  if(sheet.open&&$('comparisonMath')?.dataset?.scope===(live?'live':'board'))sheet.close();
  const {metric}=ranking;
  const round=live?liveRound:Number(roundControl.value);
  const guide=$(live?'livePlan':'plan').value==='guide'&&(live||Ladder.termsOK(round,boardTerms));
  const picks=live?livePicks:boardPicks;
  const pickIssue=Ladder.pickIssue(round,picks);
  if(!blocked&&pickIssue&&(guide||picks.length))blocked=pickIssue;
  if(!blocked&&metric==='Est'&&items.some(i=>i.checkPPG))blocked='Check PPG · Est unavailable';
  const area=$(live?'liveScenario':'scenario');
  area.hidden=false;
  const {state}=Ladder.step(round,null,guide);
  const status=$(live?'liveStep':'step');
  const note=$(live?'liveBasis':'basis');
  if(live)$('liveMove').textContent=Ladder.board(round)?'R'+round:'R?';
  const mode=$('tipEV').checked?'ev':'safe';
  let summary;
  if(blocked)summary=blocked+' · no comparison';
  else if(state==='complete')summary='R8 banked · ladder complete';
  else if(state==='unknown')summary=live?'Round unknown · no comparison':'Set banked rung → offered board';
  else if(state==='schedule')summary='Schedule unverified or changed · unavailable';
  else if(state==='entry')summary='No cash yet · need 2 hits from different teams';
  // Round 2-8 on the guide: the live panel shows the need line under the
  // Cash-out tip once all ten are read; the Board view shows it here.
  else summary=live?'':needText(mode,round);
  status.textContent=summary;
  status.className='';
  // Only while cards are still being read: it says Lens is waiting.
  const key=stars.metric,rated=stars.rated;
  note.textContent=items.length&&rated<10?key+' '+rated+'/10':'';
  $(live?'liveCondition':'condition').textContent='';
  $(live?'liveKey':'rankKey').textContent=key==='Typical'?'★ Best Typical   ◆ ≤2 pts':'★ Best '+key+'   ◆ ≤5 pp';
  $(live?'liveKey':'rankKey').title='Ranked cards need '+Ladder.leastMatches+'+ matched games';
  const control=$(live?'liveMath':'ladderMath');
  const show=()=>{
    if(control.onclick!==show||area.hidden||live&&paused)return;
    explainStep(round,guide&&!blocked,metric,items,live,summary);
  };
  control.onclick=show;
}
// The Math sheet: what each mode needs on this board, and each card's Typical.
function explainStep(round,guide,metric,items,live,summary){
  const mode=$('tipEV').checked?'ev':'safe';
  let detail=summary?'<p class="warning">'+esc(summary)+'</p>':'';
  if(guide&&Ladder.board(round)&&round>1){
    const {now,next,threshold}=Ladder.step(round,null,true);
    // The raw Typical against the raw need, written as the strip writes them
    // (shownPair), so the label never reads the other way (numbers audit 2, S2).
    const pairs=items.map(({rates})=>rates?.n>=Ladder.leastMatches&&Ladder.probability(rates?.Typical)?shownPair(rates.Typical,mode,round):null);
    // 1.14.5 (L6): when a card needs one decimal to read the right way, so does
    // the chosen mode's need above it, as on the strip (needText).
    const decimal=pairs.some(p=>p?.decimal);
    const need=m=>m===mode&&decimal?decimalNeed(m,round):needPercent(m,round)+'%+';
    // The Board view opens the sheet with its need line: in one decimal too,
    // so the labels never read the other way against it (1.14.5 math need audits, S1/F1).
    if(decimal&&summary===needText(mode,round)){summary=needText(mode,round,{need:decimalNeed(mode,round)});detail='<p class="warning">'+esc(summary)+'</p>';}
    const say=m=>{const text=(m==='safe'?'Play safe':'Max EV')+' needs '+need(m);return m===mode?'<b>'+text+'</b>':text;};
    const offers=items.map(({card,rates},i)=>{
      const pair=pairs[i];
      const label=!(rates?.n>=Ladder.leastMatches)?'not ranked':pair==null?'no Typical':
        'Typical '+pair.best+' · '+(pair.under?'below need':'at or above need');
      const est=metric==='Est'&&Ladder.probability(rates?.Est)?' · Est '+pct(rates.Est)+' experimental':'';
      return '<li><span>'+esc(card.name)+'</span><b>'+esc(label+est)+'</b></li>';
    }).join('');
    detail+='<section id="stepEquation" class="precision"><h3>Holding '+dollars(now)+' on board R'+round+'</h3>'+
      '<p>Holding '+dollars(now)+'. '+say('safe')+'. '+say('ev')+'.</p>'+
      '<p>Max EV goes on when the average payout of going on beats the cash, if later rounds pass as often as the top pick really did on Dec 19–20 '+
      '(254 games: R2 65%, R3 65%, R4 62%, R5 53%, R6–R8 36%). Play safe does the same, but a loss counts more, as if you had about 20 entries ($100) besides what you hold. '+
      'Those rates are good to several points either way and are refit after the 1,000-run test.</p>'+
      '<h3>Current offers · Typical · line '+(live?liveLine:line)+'</h3><ul class="offerMath">'+offers+'</ul>'+
      '<p>On Dec 19–20 Typical matched fair R2+ cards (56.3% shown, 55.3% cleared), but the top pick ran high: 66.1% shown and 64.1% passed on R2–R4, 54.2% and 46.0% from R5; '+
        'H ran about 6 points high and Est about 4 on R2–R4 picks. The tip compares the top badge with the need: in R2–R4 it fires 5 points under it, from R5 as soon as the badge is under it. '+
        'No tip doesn’t mean go on: under the need in R2–R4, and from R5, the strip says so.</p></section>';
  }
  startSheet('Cash or continue · math',
    (live?'<span id="liveCalculation"></span>':'')+
    '<div id="comparisonMath" data-scope="'+(live?'live':'board')+'">'+detail+'</div>'+
    '<p>Captured boards need an explicit one-pick instruction after R1. Unknown or conflicting instructions turn the need line off. Reset and scan the full instruction again. Hand-entered scenarios assume the guide pick count.</p>'+
    '<p>Check PPG withholds captured Est when card PPG is missing, conflicting or unsuitable. Unsuitable means more than 1 point from our average over games of 5+ minutes. A smaller gap is only noted. H, W and Typical do not use the printed PPG.</p>'+
    '<p>Live capture clears the board after 15 seconds without a readable image buffer. Repeated images keep the stream active even if the source is frozen. Verify the board and reset if unsure.</p>'+
    '<p>Offer timing and actual terms must be checked against the current board.</p>'+
    '<p>Gross guide payouts for a $5 entry. A separate pool can award points even on a miss. Pool prizes and points are excluded. Total contest value is unknown.</p>'+
    '<h3>Entry → board R1</h3><p>No cash before R1. Both players must clear and be on different teams. Team eligibility is unknown. Once all ten are read, the panel shows the chance that the two top cards both clear, from their Typical.</p>'+
    '<h3>Reading the marks</h3><p>★ marks the best Typical in whole percent, ties broken by H, and ◆ every other card within 2 points of it. Without a round, or with another sample, ★ follows H and ◆ is within 5 percentage points. With the Est switch on, both follow Est. Only cards with '+Ladder.leastMatches+' or more matched games are marked. The others keep their rate but get no mark.</p>'+
    '<p>Board order, Games and History use H. Neither H nor Est is validated hidden-draw odds.</p>'+
    '<h3>Check the gross schedule</h3><p>'+Ladder.cash.slice(1).map((c,i)=>'R'+(i+1)+' '+money(c)).join(' · ')+
    '. One pick after R1. “Game guide” assumes this schedule. Choose “Unknown” to turn the need line and the tip off. Reset between boards, even when the line repeats.</p>');
}
