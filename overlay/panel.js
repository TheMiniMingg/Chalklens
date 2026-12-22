'use strict';
const $=id=>document.getElementById(id);
const C=Chalk, data=C.prepare(JSON.parse($('data').textContent)), {roster,boards}=data;
const bridge=window.webkit?.messageHandlers?.lens;
// The standalone page has only the embedded roster. In the Mac app,
// additional names are searchable but hold no games until a card is loaded.
const directory=bridge?[...roster,...data.candidates]:roster;
let pendingHistory=[];
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct=x=>Ladder.probability(x) ? (100*x).toFixed(1)+'%' : x==null?'—':'Invalid';
const num=x=>Number.isFinite(x) ? x.toFixed(1) : '—';
const ratio=x=>x.over+' / '+x.n;
const extreme=x=>x?.n>0 && (x.over===0 || x.over===x.n);
// With under five games of 5+ minutes behind a player, H shows its fraction only.
const tooFew=count=>count<C.limits.estimateGames;
// Under 5 matched games a percentage would look like a rating, so the count
// shows instead, as on the badge (3 / 4, not 75.0%). Such a card is never ranked.
const historical=(x,count)=>x?.n&&(tooFew(count)||x.n<Ladder.leastMatches)?ratio(x):extreme(x)?(x.over?'100% hist.':'0% hist.'):pct(x?.rate);
const gameCount=n=>n+(n===1?' game':' games');
const smallNote=count=>count<C.limits.flagGames?'Small sample · '+gameCount(count):'';
// W beside H: the weighted rate and how many games it is worth.
function weightedRate(w){
  if(!w)return '';
  const title=w.rate==null?w.reason:'Weighted by how likely each same-minutes game would print these pace and defense hints. Worth '+
    w.n.toFixed(1)+' games.'+(w.small?' Under '+C.limits.weightedGames+' is a small sample.':'');
  return '<small class="weighted'+(w.small||w.rate==null?' gold':'')+'" title="'+esc(title)+'">W '+
    (w.rate==null?'—':pct(w.rate)+' · '+w.n.toFixed(1)+' g')+'</small>';
}
// "Typical this round" under H: the chance once the hints can be off by a band and the way the
// game picks its cards counts. Only to read: it ranks no better than H, so H stays the
// headline and the order. Nothing without a round from 1 to 8.
function realisticRate(value,w){
  if(value==null)return '';
  const thin=!w||w.small||w.rate==null;
  return '<small class="weighted realistic'+(thin?' gold':'')+'" title="H adjusted for this round. '+
    'The hints can differ from ours by a band, and the game seems to pick its cards near a target for each round. Provisional. The ★ and the badges on the game use it. Cards with fewer than 5 matched games are not ranked by it.'+
    (thin?' Small sample.':'')+'">Typical this round: '+Realistic.whole(value)+'%</small>';
}
// The headline for a ranked card (5+ matched games): Typical, the number on its badge.
// H, the raw match rate, moves to the line below. Board order, Games and History still use H.
const typicalTitle='Typical this round: the matched rate adjusted for this round. The hints can differ from ours by a band, '+
  'and the game seems to pick its cards near a target for each round. Provisional. The badge and the star use this number, '+
  'ties broken by the raw match rate (H). The live list is sorted best first by the same rule.';
function headline(value,n){
  return n>=Ladder.leastMatches&&Ladder.probability(value)?Realistic.whole(value)+'%':null;
}
// counts: over/n, where nothing beside the line shows them already.
const rawLine=(x,counts=true)=>'Raw match '+pct(x.rate)+(counts?' · '+x.over+'/'+x.n:'');
// A card's rates for the star: H and Est as before, and Typical when H exists.
const withTypical=(rates,typical)=>rates.H==null?rates:{...rates,Typical:typical()};
// How far the printed PPG is from ours, when it is close but not equal.
const ppgGap=r=>r?.ppg?.state==='near'?'PPG '+num(r.ppg.gap)+' off':'';
const paths={
  open:'M3 5h7l2 3h9v12H3ZM3 17l5-5 4 4 3-3 6 6',
  add:'M12 5v14M5 12h14',close:'M6 6l12 12M18 6 6 18',next:'m9 6 6 6-6 6',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 2.83c-.8.27-1 1-1 2.17M12 17h.01',
  pin:'m9 4 11 11M10 5l-5 7-2 1 8 8 1-2 7-5M7 17l-5 5',
  scan:'M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3M3 12h18',
  paste:'M9 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M9 3h6v4H9ZM8 12h8M8 16h5'
};
const icon=(id,size=16)=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[id]+'"/></svg>';
for (const id of ['pin','help','open','scan','paste','add']) $(id).innerHTML=icon(id)+$(id).textContent;
if (bridge) document.body.classList.add('mac','launching');
else {$('paste').textContent='Paste text';$('paste').className='primary';}
for (const k of Object.keys(boards)) $('board').add(new Option('Example '+k,k));
for (const [key,label] of Object.entries(C.samples)) $('sample').add(new Option(label,key));
const sheet=$('sheet');
let compact=true,currentGroup,liveGroup;
let cards=[], line=null, example='', myBoard={cards:[],line:null}, last=null, pinned=true;
$('view').onclick=()=>{
  compact=!compact;
  document.body.classList.toggle('compact',compact);
  $('view').textContent=compact?'Details':'Compact';
  $('view').title=compact?'Show card details and sample controls':'Show historical counts and rates';
  render();
};
function message(text='',warn=false,undo=false) {
  const box=$('message'); box.hidden=!text; box.className=warn?'warn':'';
  box.innerHTML='<span class="flex">'+esc(text)+'</span>'+(undo?'<button id="undo">Undo</button>':'')+
    '<button id="dismiss" aria-label="Dismiss">'+icon('close',13)+'</button>';
  $('dismiss').onclick=()=>message();
  if (undo) $('undo').onclick=()=>{if(last){showBoard(last,last.example);last=null;}};
}
function startSheet(title,body) {
  sheet.onkeydown=null;
  sheet.innerHTML='<div class="sectionHead"><h2 class="flex" id="sheetTitle">'+esc(title)+'</h2><button id="close" aria-label="Close" class="icon">'+icon('close',18)+'</button></div><div class="body">'+body+'</div>';
  $('close').onclick=()=>sheet.close();
  if (!sheet.open) sheet.showModal();
  else $('close').focus({preventScroll:true});
  sheet.scrollTop=0;
}
sheet.onclick=e=>{if(e.target===sheet && (e.clientX<sheet.offsetLeft || e.clientX>sheet.offsetLeft+sheet.offsetWidth ||
    e.clientY<sheet.offsetTop || e.clientY>sheet.offsetTop+sheet.offsetHeight)) sheet.close();};
let rejectedHeader=null;
function showBoard(board,id='') {
  rejectedHeader=null;
  setOffer(board.context);
  boardIssue=board.issue||'';
  if(board.context?.changed&&board.context.terms&&Ladder.board(board.context.round)&&
      !Ladder.termsOK(board.context.round,{...board.context.terms,picks:[]}))boardIssue='Schedule changed · reset';
  boardPicks=board.picks??(board.context?.terms?Ladder.mergePicks([],board.context.terms):null);
  currentGroup=board.group||newGroup();
  cards=board.cards.map(c=>({...c})); line=board.line; example=id;
  $('board').value=id; $('line').value=line??''; $('scroller').scrollTop=0; message(); render();storageStatus();
}
function boardCopy(){
  return {cards:cards.slice(),line,example,group:currentGroup,issue:boardIssue,picks:boardPicks,
    context:{terms:boardTerms,changed:$('plan').value==='other',round:roundControl.disabled?Number(roundControl.value):0}};
}
function snapshot(){last=boardCopy();}
function setMyBoard() {if(example)setOffer();example='';$('board').value='';}
function reset() {
  snapshot();showBoard({cards:[],line:null});message('Ready for a new board.',false,true);
}
$('reset').onclick=reset;
$('board').onchange=e=>{
  if (!example) myBoard=boardCopy();
  const id=e.target.value;
  showBoard(id?boards[id]:myBoard,id);
};
$('sort').onchange=()=>{render();$('scroller').scrollTop=0;};
$('sample').onchange=()=>{$('sort').onchange();remember();};
$('line').onchange=()=>remember();
$('line').oninput=()=>{
  setOffer();
  const raw=$('line').value.trim().replace(',','.');
  line=/^\d+(\.\d*)?$/.test(raw) && C.validLine(Number(raw)) ? Number(raw) : null;
  render();
};
$('line').onkeydown=e=>{if(e.key==='Enter')e.target.blur();};
for(const [id,change] of [['plus',.5],['minus',-.5]]) $(id).onclick=()=>{
  if(line==null){$('line').focus();return;}
  setOffer();
  line=Math.max(0,Math.min(100,Math.round((line+change)*100)/100));
  $('line').value=line;render();remember();
};
function evaluate(card) {return C.analyze(roster,card,line,$('sample').value);}
// The sample that H counts by is the only one the deal is worked out for.
const boardRound=()=>$('sample').value==='rs'?Number(roundControl.value)||0:0;
const boardRealistic=(c,r)=>realisticRate(Realistic.rate(r.player,c,line,boardRound()),r.weighted);
function describeHistory(rows) {
  const {rated,unrated,thin,median}=C.coverage(rows);
  return [rated+' rated',unrated?unrated+' unrated':'',rated?'history median '+pct(median):'',
    thin?thin+' under 10 games':''].filter(Boolean).join(' · ');
}
function render(confirmation=false) {
  $('line').classList.toggle('long',$('line').value.length>4);
  const invalid=line==null && $('line').value!=='';
  $('line').setAttribute('aria-invalid',String(invalid));
  $('line').title=invalid?'Use a whole or half point from 0 to 100':'Points to beat';
  const order=$('sort').value;
  const items=cards.map((card,i)=>{
    const result=evaluate(card),x=result.exact;
    const checkPPG=boardPicks!==null&&['rs','six'].includes($('sample').value)&&
      ['check','missing'].includes(result.ppg?.state);
    const rates=card.stale||card.invalid||card.mismatch||card.eligible===false?
      {H:null,Est:null}:withTypical(Ladder.rates(x,checkPPG?null:result.assessment?.rate),
        ()=>result.error?null:Realistic.rate(result.player,card,line,boardRound()));
    const value=({estimate:rates.Est,rate:rates.H,n:rates.H!=null?x.n:null,slot:-i})[order]??-100;
    return {card,i,result,value,rates,checkPPG};
  }).sort((a,b)=>b.value-a.value);
  $('add').disabled=!example && cards.length>=10;
  window.Book?.sightBoard(example?[]:cards.map(c=>({...c,known:knownPPG(c)})),line,Number(roundControl.value)||0,boardPicks,
    currentGroup===reviewedGroup);
  const pending=items.filter(x=>x.result.error).length;
  const compare=order==='estimate';
  $('boardContext').hidden=!cards.length || line==null;
  const ranking=Ladder.rank(items.map(x=>x.rates),compare?'Est':'H');
  // The star follows the badge number, Typical, unless Est is compared.
  const stars=compare?ranking:Ladder.rank(items.map(x=>x.rates),'Typical');
  items.forEach((item,j)=>{item.mark=stars.marks[j];});
  showScenario(false,ranking,items,example?'Example board':boardIssue||
    (pendingHistory.length?'Loading':line==null?'Check line':''),stars);
  $('coverage').textContent=describeHistory(items.map(x=>x.rates.H==null?null:x.result.exact));
  const estimates=items.filter(x=>x.rates.Est!=null).length;
  $('poolNote').textContent=compact?(compare?'Experimental Est':'H = matched history')+' · draw odds unknown':
    (compare?'Experimental Est on '+estimates+' / '+cards.length+' cards. ':'')+
    'H = matched history · draw odds unknown. History may include the hidden game and later games.';
  $('poolNote').title='History may include the hidden game and later games.';
  $('sampleNote').textContent=$('sample').value==='rs'?'':C.samples[$('sample').value];
  $('count').innerHTML=(example?'<b class="exampleFlag">Example '+esc(example)+'</b> · ':'')+
    '<b>'+cards.length+' / 10</b>'+(compact?'':' cards')+(invalid?' · <span class="gold">Whole or half points</span>':pending?' · <span class="gold">'+pending+' unresolved</span>':line!=null?' · '+(Math.floor(line)+1)+'+ pts':' · enter a line');
  if(!cards.length){
    $('rows').innerHTML='<div class="empty">'+icon('scan')+'<h2>See matched clear rates</h2><p>'+
      (bridge?'Capture the line and cards or paste a screenshot. Scroll and capture more of the same round. Start a new board between rounds.':'Paste one card per line or add a player and select the three hints.')+
      '</p><button id="manual" class="secondary">Add a player</button><button class="link" id="example">Try an example board</button></div>';
    $('manual').onclick=()=>edit();$('example').onclick=()=>{$('board').value='1';$('board').onchange({target:$('board')});};
    return;
  }
  // A close call at the top: each card in the band says where its games land (1.14.2).
  const close=closeCall(stars,items.map(x=>x.rates)),room=r=>r.exact?.n?cushion(r.games,line):null;
  if(compact){
    $('rows').innerHTML=closeNote(close)+items.map(({card:c,i,result:r,mark,rates,checkPPG})=>{
      const n=r.exact?.n, small=n>0 && n<10;
      const typical=r.error||!r.weighted?null:headline(Realistic.rate(r.player,c,line,boardRound()),n);
      const label=r.error || typical || historical(r.exact,r.count);
      const tooltip=[c.name,C.eraLabel(c.era),[c.pace,c.defense,c.minutes].map(k=>k||'?').join(' / '),
        n?ratio(r.exact)+' cleared':'',label,ppgGap(r),smallNote(r.count)].filter(Boolean).join(' · ');
      return '<button class="quickCard" data-index="'+i+'"'+rankAttr(mark)+' title="'+esc(tooltip)+'">'+
        marker(mark)+'<span class="quickPlayer"><span class="quickName"><span class="qn">'+esc(c.name)+'</span>'+(window.Book?.tag(c,'board')||'')+'</span>'+pointsSD(c,r.player,ppgGap(r))+
        cushionNote(room(r),line,mark,close)+'</span>'+
        (small?'<span class="dot" aria-label="Under ten matches"></span>':'')+
        '<span class="quickSide">'+
        (compare?'<small class="est '+(r.assessment?.small?'gold':'')+'">'+(checkPPG?'Check PPG':'Est '+pct(rates.Est))+'</small>':'')+
        (n>=Ladder.leastMatches&&!tooFew(r.count)?'<small class="matchedCount">'+ratio(r.exact)+'</small>':'')+
        (typical?'<small class="weighted realistic">'+esc(rawLine(r.exact,false))+'</small>':boardRealistic(c,r))+weightedRate(r.weighted)+'</span>'+
        '<span class="quickValue'+(r.error || small || extreme(r.exact)?' gold':'')+'"'+(typical?' title="'+esc(typicalTitle)+'"':'')+'>'+esc(label)+'</span></button>';
    }).join('');
  } else $('rows').innerHTML=closeNote(close)+'<div class="grid head"><span>#</span><span>Player · Era</span><span title="All games in the chosen era and sample">Overall</span><span title="Games matching all three hints">Matched</span></div>'+
    items.map(({card:c,i,result:r,mark,rates,checkPPG})=>{
      const x=r.exact, small=x?.n>0 && x.n<10;
      const hints=[c.pace,c.defense,c.minutes].map(k=>esc(k||'?')).join('<span class="sep">/</span>');
      const ppg=c.ppg==null?'':'<span class="ppg">'+num(c.ppg)+' PPG &nbsp;·</span>', few=tooFew(r.count);
      return '<button class="grid card" data-index="'+i+'"'+rankAttr(mark)+' title="'+esc(c.name)+' · '+C.eraLabel(c.era)+' · '+[c.pace,c.defense,c.minutes].map(k=>esc(k||'?')).join(' / ')+' · Pace / Defense / Minutes">'+
        marker(mark)+'<span class="slot">'+(i+1)+'</span><span class="player"><span class="titleline"><span class="name">'+esc(c.name)+'</span>'+(window.Book?.tag(c,'board')||'')+'<span class="years">'+C.eraLabel(c.era)+'</span>'+(compare?'<b class="est '+(r.assessment?.small?'gold':'')+'">'+(checkPPG?'Check PPG':'Est '+pct(rates.Est))+'</b>':'')+'</span><span class="meta">'+ppg+hints+'</span>'+pointsSD(c,r.player,ppgGap(r))+cushionNote(room(r),line,mark,close)+'</span>'+
        (!x?'<span class="error">'+esc(r.error)+'</span>':
          '<span class="numeric"><strong>'+(few?ratio(r.base):pct(r.base.rate))+'</strong><small>'+(few?'':ratio(r.base))+'</small></span>'+
          '<span class="numeric rate'+(small||few||extreme(x)?' gold':'')+'"><strong>'+(x.n&&few?ratio(x):pct(x.rate))+'</strong><small>'+(!x.n?'No match':few?'':ratio(x))+'</small>'+boardRealistic(c,r)+weightedRate(r.weighted)+'</span>')+
        '<span class="chev">'+icon('next',13)+'</span></button>';
    }).join('');
  for(const row of $('rows').querySelectorAll('button')) row.onclick=()=>{
    const i=Number(row.dataset.index);
    if (evaluate(cards[i]).games) detail(i); else edit(i);
  };
}
function distribution(games,line) {
  if(!games.length) return '';
  const max=Math.max(...games.map(g=>g.points)), width=Math.max(5,Math.ceil((max+1)/8));
  const bins=Array.from({length:Math.ceil((max+1)/width)},(_,i)=>games.filter(g=>Math.floor(g.points/width)===i));
  const high=Math.max(...bins.map(bin=>bin.length));
  return '<div class="chart">'+bins.map((bin,i)=>{
    const r=C.summary(bin,line),range=(i*width)+'–'+(i*width+width-1);
    const color='linear-gradient(to bottom,var(--teal) '+pct(r.rate??0)+',#56656a '+pct(r.rate??0)+')';
    return '<div class="bin" title="'+range+' points · '+r.over+' over out of '+r.n+'"><span>'+r.n+'</span><i style="height:'+(r.n*58/high)+'px;background:'+color+'"></i><span>'+range+'</span></div>';
  }).join('')+'</div>';
}
// One checked regular-season sample for the visible SD and score disclosure.
// Never derive it from the current hint matches, displayed PPG or filtered rows.
let eraIndex;
function eraSample(player){
  if(!player)return null;
  if(!eraIndex){
    const raw=$('eraPoints')?.textContent;
    if(!raw)return null;
    eraIndex=new Map(JSON.parse(raw).map(row=>[row[0]+'/'+row[2],row]));
  }
  const row=eraIndex.get(player.id+'/'+player.era);
  if(!row)return null;
  const [,,era,n,total,high,low,sd]=row,years=row.slice(8,13);
  const [zero,excluded,excludedPO]=row.slice(13);
  const raw=player.games.filter(g=>g.phase==='RS');
  // The prepared games omit game IDs. Match the single verified exception
  // by exact identity, date, team, opponent, seconds and score or fail closed.
  const rs=excluded?raw.filter(g=>!(player.id===922&&era===2000&&g.date==='2004-12-27'&&
    g.team==='DET'&&g.opp==='NJN'&&g.secs===2520&&g.points===0)):raw;
  if(!n||raw.length!==n+excluded||rs.length!==n||years.length!==5||!Number.isInteger(high)||!Number.isInteger(low)||
     years.some((count,i)=>rs.filter(g=>g.end===era+i+1).length!==count)||
     rs.some(g=>!Number.isInteger(g.points)||g.points<0||g.end<=era||g.end>era+5)||
     rs.reduce((s,g)=>s+g.points,0)!==total)return null;
  return {era,n,total,high,low,sd,years,zero,excluded,excludedPO,games:rs};
}
// The figures shown first: regular-season games of 5+ minutes, the average the
// cards print. The all-games row above must check out first.
function playerStats(player){
  const all=eraSample(player);
  if(!all)return null;
  const games=all.games.filter(C.counted),points=games.map(g=>g.points),n=games.length;
  return {all,era:all.era,n,small:n<C.limits.flagGames,
    mean:n?points.reduce((s,v)=>s+v,0)/n:null,sd:n<C.limits.sdGames?null:C.spread(games),
    high:n?Math.max(...points):null,low:n?Math.min(...points):null,
    seasons:new Set(games.map(g=>g.end)).size};
}
function pointsSD(card,player,note='') {
  if(!card?.pid||card.stale||card.mismatch||card.invalid||card.eligible===false)return '';
  const p=player?.id===card.pid&&player.era===card.era?playerStats(player):null;
  const sd=p?.sd!=null?p.sd.toFixed(2):p&&p.n<C.limits.sdGames?'needs 2 games':'unavailable';
  const sample=p?'5+ min'+(p.small?'':' · '+p.n+' g')+' · '+p.seasons+'/5 yr'+(p.all.excluded?' · partial':''):'';
  const context=(p?C.eraLabel(p.era)+' · '+gameCount(p.n)+' of 5+ minutes · '+p.seasons+'/5 yr. ':'')+
    'Regular-season points standard deviation (SD). Lower means less variation around this player’s own mean. It does not imply a higher scorer or better pick.';
  return '<span class="pointsSD" title="'+esc(context)+'">'+(note?'<b class="gold">'+esc(note)+'</b> · ':'')+
    (p?.small?'<b class="gold">Small sample · '+gameCount(p.n)+'</b> · ':'')+'<b>Pts SD '+sd+'</b>'+
    (sample?' <span>· '+sample+'</span>':'')+'</span>';
}
// The tie-break line (1.14.2). On a close call, two or more cards marked ★ or ◆,
// each of them says how far its matching games (the same ones behind over/n)
// usually land from the line, and how many games that is: the middle game's
// points minus the line. Display only: no badge, mark or odds use it.
function cushion(games,line){
  if(!games?.length||!C.validLine(line))return null;
  const m=games.map(g=>g.points-line).sort((a,b)=>a-b),k=m.length>>1;
  return {margin:m.length%2?m[k]:(m[k-1]+m[k])/2,n:m.length};
}
const pointsText=v=>Number.isInteger(v)?String(v):v.toFixed(1);
const marked=m=>m==='top'||m==='near';
// The cards in the band at the top, or null when there is no close call.
function closeCall(stars,rates){
  const band=(stars?.marks||[]).map((m,i)=>marked(m)?i:-1).filter(i=>i>=0);
  if(band.length<2)return null;
  const value=i=>stars.metric==='Typical'?Ladder.whole(rates[i].Typical):Number((100*rates[i][stars.metric]).toFixed(1));
  const top=Math.max(...band.map(value));
  return {band:band.length,tied:band.filter(i=>value(i)===top).length,top,metric:stars.metric};
}
function closeNote(close){
  if(!close)return '';
  const at=pointsText(close.top)+'%'+(close.metric==='Typical'?'':' '+close.metric),within=(close.metric==='Typical'?2:5)+' pts'; // points, not percent (every-number audit, 1.14.4)
  // One line (1.14.3). The full caveat stays in the tooltip and How it works.
  const text=close.tied>1?'Tie at '+at+(close.tied<close.band?' (+'+(close.band-close.tied)+' within '+within+')':''):
    close.band+' within '+within+' of the top';
  return '<div class="closeCall" title="'+esc((close.tied>1?close.tied+' cards tied at '+at:'Close call: '+close.band+' cards within '+within+' of the top')+
    '. Near coin flips. The line under each card is context, not proven to pick better. It does not change the badges, the star or the odds.')+'">'+
    '<b>'+esc(text)+'</b> · tie-breaks unproven</div>';
}
function cushionNote(cu,line,mark,close){
  if(!close||!marked(mark)||!cu)return '';
  const side=cu.margin>0?'over':'under';
  const text=cu.margin===0?'On the line':(cu.margin>0?'+':'')+pointsText(Math.abs(cu.margin))+' '+side+' line';
  const title='The middle of this card’s '+gameCount(cu.n)+' that match all three hints scored '+pointsText(line+cu.margin)+
    ' against a line of '+pointsText(line)+': half of them scored more, half less. Context only: on past cards, more room '+
    'over the line did not pick better among cards this close. It does not change the badge, the star or the odds.';
  return '<span class="cushion" title="'+esc(title)+'"><b>'+esc(text)+'</b> · '+gameCount(cu.n)+'</span>';
}
const playerOf=c=>C.findPlayer(roster,c.name,c.era)||C.findPlayer(extraHistory,c.name,c.era);
function liveSD(c,row) {
  if(!recent.has(liveID(c))||row.invalid||row.reason==='Check hints'||!Ladder.validReading(row))return '';
  return pointsSD(c,playerOf(c),ppgGap(row));
}
function eraScoring(player) {
  const p=playerStats(player);
  if(!p)return '<p>Era points unavailable for this sample.</p>';
  const {era,n,total,high,low,sd,years,zero,excluded,excludedPO}=p.all;
  const cell=(label,value)=>'<section><div class="caps">'+label+'</div><strong'+(p.small?' class="gold"':'')+'>'+value+'</strong></section>';
  return '<p><b>5+ min</b> · '+C.eraLabel(era)+' · '+(p.small?'<b class="gold">Small sample · '+gameCount(p.n)+'</b>':p.n+' regular-season games')+
    ' · '+p.seasons+'/5 seasons played</p>'+
    '<div class="stats four">'+cell('Mean',p.mean==null?'—':p.mean.toFixed(2))+cell('High',p.high??'—')+cell('Low',p.low??'—')+
    cell('Points SD',p.sd==null?p.n<C.limits.sdGames?'Needs 2':'—':p.sd.toFixed(2))+'</div>'+
    '<p class="allGames">All games: mean '+(total/n).toFixed(2)+', SD '+(n>1&&Number.isFinite(sd)?sd.toFixed(2):'—')+', high '+high+', low '+low+', n '+n+
    ' · '+years.filter(Boolean).length+'/5 seasons. Checked against the stored era table.</p>'+
    (excluded?'<p>Partial sample · '+n+' of '+(n+excluded)+' rows. Disputed DNP on 2004-12-27 excluded here. The odds and card checks retain the original data.</p>':'')+
    (excludedPO?'<p>The disputed playoff DNP on 2022-04-26 is outside this sample.</p>':'')+
    (zero?'<p>All games include '+zero+' appearance(s) with a recorded clock of 0:00.</p>':'')+
    '<p>hoopR NBA · Regular season only, including zero points. Excludes disputed DNPs, playoffs, play-ins and Cup finals. No hint filter. The cards average games of 5+ minutes, so those come first.</p>'+
    '<p>Lower points SD means scores varied less around this player’s own mean in this five-year sample. It does not by itself mean a higher scorer or a better pick.</p>'+
    '<p>Sample SD = √[Σ(points − mean)² / (n − 1)] for n ≥ 2. Mean ± SD describes past scores and gives neither limits nor a prediction. These measures do not affect H, W or Est.</p>';
}
function detail(index,date='') {
  const c=cards[index], sample=$('sample').value;
  const r=date?C.analyzeBefore(roster,c,line,sample,date):evaluate(c);
  const mismatch=!date && ['near','check'].includes(r.ppg?.state);
  startSheet(c.name,
    '<div class="flexrow detailmeta"><b>'+C.eraLabel(c.era)+'</b> · '+esc(C.samples[sample])+'<span class="flex"></span><button id="edit" class="link">Edit card</button></div>'+
    '<p class="detailmeta">'+ (date?'Before target season · '+esc(date)+' · ':c.ppg==null?'':num(c.ppg)+' card PPG · ')+'5+ min '+(r.count===1&&!date?'—':samplePPG(r.player.ppg))+'</p>'+
    (!date&&boardPicks!==null&&['rs','six'].includes(sample)&&['check','missing'].includes(r.ppg?.state)?
      '<div class="warning">Check PPG. Any Est below is excluded from this board’s rankings and comparison.</div>':'')+
    (mismatch?'<div class="warning">Check the name, years and PPG. The card says '+num(c.ppg)+', and our average over games of 5+ minutes is '+num(r.ppg.known)+'.</div>':'')+
    (date?'':pointsSD(c,r.player,ppgGap(r))+'<details id="eraDisclosure" class="math precision"><summary>Era points · high, low &amp; SD · shows scores</summary><div id="eraValues"></div></details>')+
    evaluationView(c,r,line,sample,data.thresholds[c.era],date,date?0:boardRound())+
    '<details class="math dateCheck"'+(date?' open':'')+'><summary>Check a revealed game</summary>'+
      '<label class="flexrow">Game date <input type="date" id="gameDate"></label>'+
      '<p id="dateResult" role="status">Enter a date to recompute using earlier completed seasons. Clear it to return to the full era.</p>'+
      (date?'<button id="revealDate" class="secondary">Show target score and matchup</button>':'')+'</details>');
  if(!date){
    const disclosure=$('eraDisclosure'),values=$('eraValues');
    disclosure.ontoggle=()=>{values.innerHTML=disclosure.open?eraScoring(r.player):'';};
  }
  bindEvidence(c,r,line,date);
  // Each move resets consent to show scores.
  const order=Array.from($('rows').querySelectorAll('[data-index]'),el=>Number(el.dataset.index))
    .filter(i=>evaluate(cards[i]).games);
  const pos=order.indexOf(index);
  if(order.length>1) {
    const nav=document.createElement('nav');
    nav.className='paging';
    nav.innerHTML='<button class="icon" id="backCard" aria-label="Previous card">'+icon('next',15)+'</button>'+
      '<span>'+(pos+1)+' / '+order.length+'</span><button class="icon" id="nextCard" aria-label="Next card">'+icon('next',15)+'</button>';
    $('close').before(nav);
    function move(direction) {
      const next=order[(pos+direction+order.length)%order.length];
      detail(next);
      $(direction===1?'nextCard':'backCard')?.focus({preventScroll:true});
    }
    $('backCard').onclick=()=>move(-1);
    $('nextCard').onclick=()=>move(1);
    sheet.onkeydown=e=>{
      if (e.target.matches('input,select,textarea,#log') || e.metaKey || e.altKey || e.ctrlKey) return;
      if(e.key==='ArrowLeft' || e.key==='ArrowRight'){
        e.preventDefault(); move(e.key==='ArrowLeft'?-1:1);
      }
    };
  }
  $('edit').onclick=()=>edit(index);
  $('gameDate').value=date;
  $('gameDate').onchange=()=>detail(index,$('gameDate').value);
  if(date){
    $('dateResult').textContent='Dated comparison only. The target season, later games and card PPG are excluded.';
    $('revealDate').onclick=showReveal;
  }
  function showReveal(){
    $('revealDate').hidden=true;
    const found=C.checkDate(C.findPlayer(roster,c.name,c.era),c,date,sample);
    if(!found){
      $('dateResult').textContent='No unique appearance in this era. Check the date and years.';
      return;
    }
    const {game:g,excluded}=found;
    const time=Math.floor(g.secs/60)+':'+String(g.secs%60).padStart(2,'0');
    const rows=[['Pace',g.paceValue,g.pace,c.pace],['Opp. DRtg',g.drtg.toFixed(3),g.defense,c.defense],
                ['Minutes',time,g.minutes,c.minutes]];
    $('dateResult').innerHTML='<b>'+esc(g.team+(g.site==='H'?' vs ':' @ ')+g.opp)+' · '+g.points+' points · '+
      (g.points>line?'cleared':'did not clear')+'</b><br>'+
      (g.shots?'FG '+g.shots[0]+'/'+g.shots[1]+' · 3PT '+g.shots[2]+'/'+g.shots[3]+' · FT '+g.shots[4]+'/'+g.shots[5]+'<br>':'')+
      (excluded.length?'Excluded by '+excluded.join(', '):'Included in matched history for the full era')+
      '<br>Reveal only · excluded from the dated estimate.'+
      rows.map(([label,value,actual,wanted])=>'<br><span class="'+(actual===wanted?'teal':'gold')+'">'+
        esc(label+' '+value+' · '+actual+(actual===wanted?' ✓':' · card '+wanted))+'</span>').join('');
  }
}
function edit(i) {
  const prior=cards[i], adding=!prior, draft=prior?{...prior}:{};
  const replaceExample=adding && !!example;
  startSheet(adding?'Add a card':'Edit card',
    (replaceExample?'<div class="note">This starts your own board. Examples stay available in the board menu.</div>':'')+
    '<div class="field"><label for="search">Find a player and choose the printed era</label><input id="search" type="search" placeholder="Search by name…" autocomplete="off"></div>'+
    '<div id="choices"></div><div id="selected"></div>'+
    '<div class="flexrow"><div class="field"><label for="newLine">Points to beat</label><input id="newLine" type="number" min="0" max="100" step="0.5" placeholder="17.5"></div>'+
    '<div class="field"><label for="ppg">Card PPG · optional</label><input id="ppg" type="number" min="0" step="0.1" placeholder="—"></div></div>'+
    Object.entries(C.bands).map(([key,values])=>'<fieldset><legend>'+({pace:'Pace',defense:'Opponent defense',minutes:'Minutes'})[key]+'</legend>'+
      values.map(value=>'<button class="segment" data-field="'+key+'" data-value="'+value+'">'+(value==='Avg'?'Avg / Med':value)+'</button>').join('')+'</fieldset>').join('')+
    '<div id="issue" class="gold" role="status"></div><div class="flexrow endrow">'+(adding?'':'<button class="link danger" id="remove">Remove</button>')+
    '<span class="flex"></span><button class="secondary" id="cancel">Cancel</button><button class="primary" id="save">'+(adding?'Add card':'Save changes')+'</button></div>');
  $('search').value=prior?.name??'';$('newLine').value=replaceExample?'':line??'';$('ppg').value=draft.ppg??'';
  function populate(){
    const searched=C.norm($('search').value);
    const options=searched.length>=2 ? directory : roster;
    $('choices').innerHTML=options.map((p,j)=>C.norm(p.name).includes(searched)?
      '<button class="choice" data-id="'+j+'" aria-pressed="'+(p.id===draft.pid&&p.era===draft.era)+'">'+esc(p.name)+' <span>'+C.eraLabel(p.era)+'</span></button>':'').join('')||
      '<p>No history for this player. Untracked cards have no estimate.</p>';
    $('selected').innerHTML=draft.pid?'<div class="teal" style="margin-bottom:12px">'+esc(draft.name)+' · '+C.eraLabel(draft.era)+'</div>':'';
    for(const b of $('choices').querySelectorAll('button'))b.onclick=()=>{
      const p=options[Number(b.dataset.id)];
      if(prior && (p.id!==prior.pid || p.era!==prior.era) && $('ppg').valueAsNumber===prior.ppg)$('ppg').value='';
      Object.assign(draft,{name:p.name,pid:p.id,era:p.era});
      $('search').value=p.name;populate();
    };
  }
  function segments(){for(const b of sheet.querySelectorAll('.segment')){
    b.setAttribute('aria-pressed',String(draft[b.dataset.field]===b.dataset.value));
    b.onclick=()=>{draft[b.dataset.field]=b.dataset.value;segments();};
  }}
  $('search').oninput=()=>{draft.pid=null;draft.era=null;populate();};
  $('search').onkeydown=e=>{if(e.key==='Enter' && $('choices').childElementCount===1)$('choices').querySelector('button')?.click();};
  populate();segments();
  $('cancel').onclick=()=>sheet.close();
  if(prior)$('remove').onclick=()=>{snapshot();cards.splice(i,1);if(!cards.length)setOffer();setMyBoard();sheet.close();render();remember();message('Card removed.',false,true);};
  $('save').onclick=()=>{
    const target=$('newLine').valueAsNumber;
    const issue=t=>$('issue').textContent=t;
    if(!draft.pid)return issue('Select a player and era from the list.');
    if(!C.validLine(target) || !$('newLine').checkValidity())return issue('Use a whole or half point from 0 to 100.');
    if(Object.keys(C.bands).some(k=>!draft[k]))return issue('Choose all three hints.');
    if(!$('ppg').checkValidity())return issue('Check the displayed PPG.');
    if(!replaceExample && cards.some((c,j)=>j!==i && c.pid===draft.pid && c.era===draft.era))return issue('That player and era are already on this board.');
    draft.ppg=$('ppg').value?$('ppg').valueAsNumber:null;
    snapshot();
    if(replaceExample){cards=[];currentGroup=newGroup();}
    if(replaceExample||line!==target)setOffer();
    setMyBoard();line=target;$('line').value=line;
    if(adding)cards.push(draft);else cards[i]=draft;
    sheet.close();render();message(adding?'Card added.':'Card updated.',false,true);loadHistory();
  };
  if(adding)$('search').focus();
}
function how() {
  startSheet('How it works',
    (bridge?'<h3>Capture one board</h3><p>Use Capture area or press Control + Shift + Command + 4, drag around the cards and line, then click Paste. Open saved images with ⌘O. Scroll and repeat for the same round. Choose New board before the next round.</p><p>Live overlay follows the shared Chalkboard window. Scroll and pause to collect cards. Each frame needs a line and complete cards. A missing or doubtful average is marked Check PPG. On captured boards, Check PPG withholds Est from the list and comparison until a suitable card PPG is supplied. The printed PPG only checks that the right card was read. H, W and Est do not use it. Live uses regular-season games of 5+ minutes. The sample filter applies only in review. An unreadable round limits the list to this frame. Reset between boards if the line and round repeat. It never clicks, selects players or records video.</p>'+
      '<h3>The live panel</h3><p>Cards are listed best first, in the order of the ★: Typical in whole percent, then H, then the card read first. The ★ card is the largest, ◆ cards come next, and every other card takes one line. Cards that cannot be ranked (fewer than 5 matched games, Check hints, Rescan) come last. Board order lists the cards as they were read instead.</p>'+
      '<p>Above the cards, the strip says what you hold and what the chosen mode needs, draws the best pick against that need, and shows the cash-out tip when it fires; the tip also shows on the game, next to the line to beat. In R2–R4 it fires 5 points under the need; from R5, where the top badge runs high, as soon as the best is under it. In R2–R4 under the need by less, a note says no tip doesn’t mean go on and on the game the tip’s place shows Under the need; from R5 the note says the top badge runs high there. Both modes’ needs look ahead at how often the top pick really passed each later round (the Math sheet has the rates). On R1 it shows the chance that the two top cards both clear. Until all ten cards are read it says what it is waiting for. The top bar shows the round, the line and a dot that turns green once all ten cards are read and current. Saving is quiet: only what needs you is shown. Stop, Hide controls, Reset and Record picks are under ⋯.</p>'+
      '<p>The switches add to the base view and are remembered: Needs (both modes against the best pick, and the needs for every round), Stats (era, PPG, hints, raw match rate, games, W and points SD under each card), My picks (how often you picked each player in this era and how those picks did, from the ladder book, Lens 1.14.2 on), Who (the teams he played for in this era, his minutes a game and his points a game season by season, from the card’s own games; also on hover) and Odds (your real odds: how often you cleared each round with your own picks and your chance of reaching it, from your ladder book, each with its 95% range (±); a round shows a rate from 30 rounds played). Under ⋯, Board order lists the cards in the game’s order, Compact list puts the ★ and ◆ cards on one line too, and Edge estimates shows under the cards what the test runs say about profit: what the rule the night test picked (the ★, cash out after R4) gave back per $1 on each test, with its 95% range and how likely an edge is, and the same at your own rates once your ladder book has enough rounds. Click a card, or press Enter on it, and its badge blinks on the game. Est compares the experimental estimate and moves the ★ to it, as before, so it starts off with every overlay. Text size is under ⋯, or press ⌘+, ⌘− and ⌘0. No switch changes a number, a badge or the ★.</p><p>On the game, the ★ badge is filled yellow with a ★ before the number when it fits, the ◆ badge is tinted teal with a teal ring, and every other badge has white text and no ring. Orange text means fewer than 10 games or all or no clears; on the ★ badge an orange ring says it.</p>':'')+
    '<h3>Board history</h3><p>Choose History to revisit earlier rounds and player evaluations without changing the board. Local saving keeps committed boards and changed live lists on this device, including matched rows. Turn it off or delete a local snapshot in History. Examples are excluded. A saved time does not establish pre-reveal timing. Archived card reports keep their original values separate from any reconstruction. Choose Show calculation and inputs for the math. Show games and scores can expose the target and later games.</p>'+
    '<h3>Matched rate</h3><p>Count games strictly over the line and divide by all games matching the player, era, pace, opponent defense and minutes. Ties stay in the denominator. Regular-season games of 5+ minutes are included by default, the same games the cards average. Overall ignores the three hints. Orange flags fewer than 10 matches or all or no clears. A dash means no rate. The median counts each rated card once, including zero clears. Unrated cards are excluded and sorted last. Omit one season at a time to see how much the sample changes. These ranges measure sensitivity only. Choose Est in Sort to display the experimental comparison.</p>'+
    '<h3>Weighted rate · W</h3><p>The pace and defense figures behind the cards differ a little from ours, so a game close to a cutoff may have printed the other hint. W counts every game in the card’s minutes band by how likely it is to have printed both hints. “23.5 g” says how many full matches those weights are worth. Under 10 is orange. W never sets the star or the order.</p>'+
    '<h3>Typical this round</h3><p>Once a round is known, a card with 5+ matched games shows Typical, in whole percent, on its badge and as its headline. It is the matched rate adjusted for this round: the hints can differ from ours by a band, and the game seems to deal cards near a target for each round. The raw match rate (H, with one decimal) sits below it. The ★ and the yellow badge on the game go to the best Typical, ties broken by H; ◆ and teal mark cards within 2 points. Without a round, the star follows H as before. Fewer than 5 games show the count and are never starred. On round 1 the panel also shows the chance that the two top cards both clear. The live list is sorted best first by the same rule as the ★ (Board order under ⋯ shows the game’s order). Provisional.</p>'+
    '<h3>Close calls</h3><p>When two or more cards share the ★ and ◆ band, a note above the list says so, and each of those cards gets one more line, such as “+4.5 over line · 22 games”. It takes the same matching games as the over/n count and gives the middle game’s points minus the line: half of the games scored more. Inside 2 points the cards are near coin flips. The line and the game count are context, not proven to pick better: on past cards, more room over the line did no better at the same Typical, so the ★ stays on the best Typical. It changes no badge, mark or odds. The ladder book keeps it with the odds, and Runs › Picks by player counts how often you took the card with more room.</p>'+
    '<h3>Small samples</h3><p>Players with fewer than 20 games of 5+ minutes in the era are flagged. Under 5, Est and W are withheld and H shows only its fraction.</p>'+
    '<h3>What the hints mean</h3><p>We interpret 2015–2020 as the 2015–16 through 2019–20 seasons. Pace uses estimated possessions per 48 minutes. Defense uses the opponent’s regular-season defensive rating, NBA.com’s own for 2020–25 and our estimate before that. Med defense maps to Avg. Minutes are actual playing time. The experimental estimate (Est) combines the player’s average in the same minutes band with shooting and clears from the exact matches. These retrospective comparisons may include the hidden game and later games. A unique revealed date limits the detail view to completed seasons before the target season and drops card PPG. The board keeps its full-era history.</p>'+
    '<div class="warning">The app’s eligible games and draw weights are unknown. Of 279 revealed cards, minutes agreed on 279, pace on 203, defense on 263 and all three on 191. Historical frequencies can differ from draw odds.</div>'+
    '<p>'+new Set(roster.map(p=>p.id)).size+' loaded players across '+roster.length+' eras. Select a card to see cutoffs, counts, games and scores. Details changes the sample. The research sample removes known exits and zero clocks.</p>');
}
function readOffer(text,list){
  return {...C.readText(text,list),context:Ladder.context(text)};
}
function receive(input, freshCapture=false) {
  if(sheet.open || historyOpen()) return;
  const incoming=input.context||{};
  if(freshCapture||incoming.round&&rejectedHeader?.round&&incoming.round!==rejectedHeader.round)rejectedHeader=null;
  const changedRound=!!(incoming.round && !example && cards.length && incoming.round!==Number(roundControl.value));
  if(input.error||!input.cards.length||incoming.conflict||C.merge([],input.cards).conflicts){
    // A rejected header cannot grant permission or erase a restriction.
    // Even an empty batch can carry a negative instruction or payout.
    const negative=incoming.conflict||incoming.changed||incoming.terms?.picks?.includes(-1)||
      (!incoming.round&&['now','next','picks'].some(k=>incoming.terms?.[k]?.length));
    if(negative){
      rejectedHeader={round:incoming.round||0};
      if(cards.length&&!example)boardIssue='Check rejected header · reset';
    }
    setOffer();render();
    if(incoming.conflict){message('Round labels conflict. Read one board at a time.',true);return;}
  }
  if(input.error){message(input.error,true);return;}
  if (!input.cards.length) {
    message('No complete player eras found. Include the name, both years and hints, or add a card.',true);return;
  }
  if(C.merge([],input.cards).conflicts){
    message('Conflicting readings for the same player and era. Import one card at a time.',true);return;
  }
  const different=!example && cards.length && line!==null && input.line!=null && input.line!==line;
  const merged=C.merge(example?[]:cards,input.cards);
  function load(fresh) {
    snapshot();
    const result=fresh ? C.merge([],input.cards) : merged;
    const target=input.conflict ? null : input.line??((fresh||example)?null:line);
    const added=result.cards.length-((fresh||example)?0:cards.length);
    const continuing=!fresh&&!example&&cards.length>0;
    const context=input.conflict||input.unreadable||input.line==null?{}:{...incoming};
    if(continuing&&$('plan').value==='other')context.changed=true;
    const issue=rejectedHeader?'Check rejected header · reset':result.overflow?'Extra card · reset':input.unreadable?'Unreadable page · reset':continuing?boardIssue:'';
    const picks=Ladder.mergePicks(continuing?boardPicks:[],incoming.terms||{});
    // Keep the newest reading, including a missing PPG. A merge cannot
    // certify a value that disappeared on a later screenshot.
    for(const card of result.cards){
      const seen=input.cards.filter(c=>c.pid===card.pid&&c.era===card.era);
      if(seen.some(c=>c.ppg==null))card.ppg=null;
    }
    showBoard({cards:result.cards,line:target,context,issue,picks,group:continuing?currentGroup:null});
    const notes=[added+' added'];
    if(input.unreadable)notes.push(input.unreadable+' unreadable screenshots');
    if(result.duplicates)notes.push(result.duplicates+' overlapping');
    if(result.overflow)notes.push(result.overflow+' beyond 10 skipped');
    if(input.conflict)notes.push('conflicting lines, enter the line');
    else if(line==null)notes.push('enter the line');
    const missing=cards.filter(c=>!C.findPlayer(directory,c.name,c.era)||Object.keys(C.bands).some(k=>!c[k])).length;
    if(missing)notes.push(missing+' to check');
    message(notes.join(' · ')+'. Verify years and hints.',!!missing||line==null||!!result.overflow||!!input.unreadable,true);
    loadHistory();
  }
  if(freshCapture)load(true);
  else if(changedRound || different || merged.conflicts || (merged.overflow && cards.length && !example)){
    setOffer();render();
    startSheet('Start a new board?', '<p>'+(changedRound?'Check board R'+incoming.round+' before merging.':different?'The new line is '+input.line+' and the current line is '+line+'.':
      'The new cards conflict with this board or exceed ten players.')+' Keep this board, or start over with the new snapshot.</p>'+
      '<div class="flexrow endrow"><button id="stay" class="secondary">Keep current</button><button id="fresh" class="primary">Start new</button></div>');
    $('stay').onclick=()=>sheet.close();$('fresh').onclick=()=>{sheet.close();load(true);};
  }else load(false);
}
function pasteText(){
  startSheet('Paste card text','<p>Put the line first, then one player per row. Include both years, pace, defense and minutes.</p>'+
    '<textarea id="raw" placeholder="Line 17.5&#10;Shai Gilgeous-Alexander 2020–2025 Med Weak High"></textarea>'+
    '<div class="flexrow endrow"><button id="parse" class="primary">Read cards</button></div>');
  $('raw').focus();$('parse').onclick=()=>{const text=$('raw').value;sheet.close();receive(readOffer(text,roster));};
}
function loadHistory() {
  if(!bridge){remember();return;}
  pendingHistory=C.missingHistory(roster,directory,cards);
  if(!pendingHistory.length){remember();return;}
  busy(true);
  message('Checking '+pendingHistory.length+' player eras in the local archive…');
  bridge.postMessage({action:'history',value:pendingHistory});
}
function finishHistory(entries) {
  const valid=entries.filter(p=>pendingHistory.some(([pid,era])=>p.id===pid && p.era===era)
    && C.findPlayer(directory,p.name,p.era)?.id===p.id && Array.isArray(p.games) && p.games.length);
  roster.push(...C.prepare({...data,roster:valid}).roster);
  pendingHistory=[];
  render();remember();
  const missing=cards.filter(c=>!C.findPlayer(roster,c.name,c.era)).length;
  message(!valid.length?'Local history unavailable. Rebuild Lens from a full checkout.':
    'Loaded '+valid.length+' player eras.'+(missing?' '+missing+' untracked.':'')+' Verify years and hints.',
    !valid.length || !!missing,true);
}
function busy(on) {
  for (const id of ['pastView','activeView','homeHistory','area','pasteHome','attach','preview','choose','dashboard','scan','paste','add','open','help','method','view','return','sample','sort','board','line','plus','minus','reset']) $(id).disabled=on;
  $('rows').inert=on;
  $('scenario').inert=on;
  if(on)$('scenario').hidden=true;
  else render();
  if (!on) $('add').disabled=!example&&cards.length>=10;
}
let freshCapture=false;
function requestArea(){
  if(!bridge || historyOpen() || sheet.open || $('scan').disabled || $('captureTools').hidden || !['idle','choose'].includes(mode))return;
  freshCapture=document.body.classList.contains('launching');
  busy(true);
  bridge.postMessage({action:'area'});
}
window.areaSelected=()=>{
  if(document.body.classList.contains('launching'))details(true);
};
function request(action,value=null) {
  if(!bridge || historyOpen() || sheet.open || $('scan').disabled || document.body.classList.contains('launching'))return;
  busy(true);message(action==='scan'?'Finding Chalkboard…':'Reading on this Mac…');
  bridge.postMessage({action,value});
}
let dropped=null;
function nextDrop(){
  const f=dropped.files.shift();
  const reader=new FileReader();
  reader.onload=()=>bridge.postMessage({action:'image',value:reader.result.split(',')[1]});
  reader.onerror=()=>window.lensResult({error:'Could not open this screenshot.'});
  reader.readAsDataURL(f);
}
window.lensResult=payload=>{
  const fresh=freshCapture;
  freshCapture=false;
  if(dropped) {
    if(payload.pages){
      dropped.pages.push(...payload.pages);
      if(dropped.files.length){nextDrop();return;}
      payload.pages=dropped.pages;
    }
    dropped=null;
  }
  busy(false);message();
  if(payload.shortcut || payload.cancelled || (payload.error && document.body.classList.contains('launching'))){
    const note=payload.shortcut?'Direct capture unavailable. '+shortcutHint:payload.error || 'Selection cancelled. Your board is unchanged.';
    if(payload.shortcut)canCapture=false;
    if(document.body.classList.contains('launching'))window.overlayEnded(note);
    else message(note,!payload.cancelled);
    return;
  }
  if(pendingHistory.length)finishHistory(payload.history||[]);
  else if(payload.error){
    setOffer();render();
    message(payload.error,true);
    if(payload.screenAccess){
      const settings=document.createElement('button');
      settings.className='link';
      settings.textContent='Settings';
      settings.onclick=openSettings;
      $('message').insertBefore(settings,$('dismiss'));
    }
  }
  else if(payload.pages){
    const contexts=payload.pages.map(page=>Ladder.context(Ladder.screenText(page)));
    const context=Ladder.batchContext(contexts);
    receive({...C.readBatch(payload.pages,directory),context},fresh);
  }
  else if(payload.text)receive(readOffer(payload.text,directory),fresh);
};
$('help').onclick=$('method').onclick=how;
$('pin').onclick=()=>{pinned=!pinned;$('pin').setAttribute('aria-pressed',String(pinned));bridge.postMessage({action:'pin',value:pinned});};
$('area').onclick=$('scan').onclick=requestArea;
$('database').onclick=()=>bridge.postMessage({action:'database'});
$('pasteHome').onclick=()=>{freshCapture=true;details(true);request('paste');};
$('open').onclick=()=>request('open');
$('paste').onclick=()=>bridge?request('paste'):pasteText();
$('add').onclick=()=>edit();
window.addEventListener('paste',e=>{
  if(historyOpen() || sheet.open || e.target.matches('input,textarea'))return;
  if(document.body.classList.contains('launching')){
    if(bridge && !$('captureTools').hidden){e.preventDefault();$('pasteHome').click();}
    return;
  }
  e.preventDefault();
  if($('scan').disabled)return;
  const value=e.clipboardData.getData('text/plain');
  if(bridge && (!value || e.clipboardData.files.length))request('paste');
  else receive(readOffer(value,directory));
});
window.addEventListener('dragover',e=>{e.preventDefault();if(bridge&&!historyOpen()&&!sheet.open&&!document.body.classList.contains('launching'))$('drop').hidden=false;});
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('drop').hidden=true;});
window.addEventListener('drop',e=>{
  e.preventDefault();$('drop').hidden=true;
  if(historyOpen() || sheet.open || $('scan').disabled || document.body.classList.contains('launching'))return;
  const files=Array.from(e.dataTransfer.files);
  if(!bridge || !files.length || files.some(f=>!f.type.startsWith('image/'))){
    message('Drop screenshots in the Mac app, or paste text.',true);return;
  }
  if(files.length>10 || files.some(f=>f.size>25*1024*1024)){
    message('Choose up to 10 screenshots, each under 25 MB.',true);return;
  }
  dropped={files,pages:[]};
  busy(true);message('Opening screenshots…');nextDrop();
});
function openSettings(){bridge.postMessage({action:'settings'});}
$('access').onclick=openSettings;
const idleSummary=$('summary').textContent;
const shortcutHint='Press Control + Shift + Command + 4, drag around the line and cards, then click Paste.';
let mode='idle', canChoose=false, canCapture=false;
window.configureLens=(version,available,granted)=>{
  $('version').textContent='Lens '+version+' · OCR starting';
  canChoose=available;
  canCapture=!!granted;
  if(mode==='idle')window.overlayEnded();
};
window.readerReady=ok=>{
  $('version').textContent=$('version').textContent.replace('OCR starting',ok?'OCR ready':'OCR check failed');
};
window.waitingForReader=()=>{
  message('Starting text recognition. Your image is queued.');
  const cancel=$('dismiss');
  cancel.textContent='Cancel';
  cancel.setAttribute('aria-label','Cancel import');
  cancel.onclick=()=>bridge.postMessage({action:'cancelRead'});
};
// Only merge complete cards from stable frames. The Swift layer always
// positions badges from this frame alone, never from the accumulated list.
const recent=new Set();
const liveID=c=>c.era+'/'+c.pid;
// For the ladder book only. H, Est, review and History use the card's last good
// reading instead, which a break in the reading ends.
const ppgReads=new Map(); // each card's plausible PPG readings on this board
function readPPG(row){
  const v=row.card.ppg;
  if(v==null||row.invalid||row.checkPPG)return; // blank or implausible
  const id=liveID(row.card),counts=ppgReads.get(id)||new Map();
  ppgReads.set(id,counts.set(v,(counts.get(v)||0)+1));
}
// The value read most often. Two values read equally often are a conflict.
function keptPPG(card){
  const [a,b]=[...(ppgReads.get(liveID(card))||[])].sort((x,y)=>y[1]-x[1]);
  return {ppg:a&&a[1]>(b?.[1]||0)?a[0]:null,conflict:!!b&&a[1]===b[1]};
}
// What Lens data says this card's PPG is: the mean over regular-season games of
// 5+ minutes, to 0.1. That is the average the cards themselves show.
function knownPPG(card){
  const p=C.findPlayer(roster,card.name,card.era)||C.findPlayer(extraHistory,card.name,card.era);
  return p?.id===card.pid?[p.ppg].filter(Number.isFinite).map(v=>Math.round(v*10)/10):[];
}
// Where each card sits on the board: two per row, 0-9 from the top left.
// known: true once reading started at the top of the board, false after a frame
// contradicted an earlier position, null while the top has not been seen. A
// frame that shares no card with the earlier ones is taken as the next rows, but
// only right after the last known row (end): otherwise a row was passed over.
let boardOrder={known:null,slots:new Map()};
function placeCards(rows,top){
  if(top&&!boardOrder.known)boardOrder={known:true,slots:new Map()};
  const {slots}=boardOrder;
  let row=-1,y=null;
  const spots=rows.map(r=>{
    if(y===null||Math.abs(r.y-y)>r.height){row++;y=r.y;}
    return [liveID(r.card),2*row+(r.left<.5?0:1)];
  });
  const seen=spots.find(([id])=>slots.has(id));
  if(!seen&&slots.size&&!boardOrder.end&&boardOrder.known)boardOrder.known=false;
  const start=seen?slots.get(seen[0])-seen[1]:slots.size?2*Math.floor(Math.max(...slots.values())/2)+2:0;
  for(const [id,spot] of spots){
    const at=start+spot,taken=[...slots].find(([k,v])=>k===id||v===at);
    if(!taken)slots.set(id,at);
    else if((taken[0]!==id||taken[1]!==at)&&boardOrder.known)boardOrder.known=false;
  }
  const [firstRow,lastRow]=[Math.min,Math.max].map(f=>Math.floor(f(...slots.values())/2));
  if(lastRow-firstRow>4&&boardOrder.known)boardOrder.known=false; // a board has five rows
  boardOrder.end=spots.some(([id])=>Math.floor(slots.get(id)/2)===lastRow);
}
// The ten cards for the ladder book, in board order when that is proven.
// 1.14.5: every card read on this board so far, current or not, for the book
// to save marked partial if the round ends before all ten are current at once.
function readSoFar(){
  const cards=liveCards.filter(r=>!r.invalid&&r.reason!=='Check hints').map(({card})=>{
    const {ppg,conflict}=keptPPG(card);
    return {...card,ppg,known:conflict?[]:knownPPG(card)};
  });
  return {cards,line:liveLine,round:liveRound,picks:livePicks};
}
function bookBoard(){
  const cards=reviewable().map(({card})=>{
    const {ppg,conflict}=keptPPG(card);
    return {...card,ppg,known:conflict?[]:knownPPG(card)};
  });
  const at=c=>boardOrder.slots.get(liveID(c)),order=cards.map(at).sort((a,b)=>a-b);
  const whole=order.every((v,i)=>v===order[0]+i);
  if(boardOrder.known&&whole)cards.sort((a,b)=>at(a)-at(b));
  return {cards,ordered:boardOrder.known&&!whole?null:boardOrder.known};
}
// A card that cannot be read is read again on every later frame. Its note or tag
// appears only after 3 frames in a row with the problem, or a second when the
// screen stays still, and goes away the same way. One frame never changes it.
const settleFrames=3,settleTime=1000;
const unread=new Map(); // card ID, or '' for the number of cards without a name
function settle(id,now){
  let s=unread.get(id);
  if(!s){
    if(!now)return;
    unread.set(id,s={shown:0,next:0,frames:0,timer:null});
  }
  if(now===s.shown||!now!==!s.next){clearTimeout(s.timer);s.timer=null;s.frames=0;}
  s.next=now;
  if(now===s.shown){if(!now)unread.delete(id);return;}
  const change=()=>{
    clearTimeout(s.timer);
    Object.assign(s,{shown:s.next,frames:0,timer:null});
    if(!s.shown)unread.delete(id);
  };
  if(++s.frames>=settleFrames)change();
  else s.timer??=setTimeout(()=>{change();redrawLive();},settleTime);
}
function settleFrame(unnamed,ids=new Set()){
  settle('',unnamed);
  for(const id of new Set([...unread.keys(),...ids]))if(id)settle(id,ids.has(id)?1:0);
}
function forgetUnread(){
  for(const s of unread.values())clearTimeout(s.timer);
  unread.clear();
}
const rescanning=id=>!!unread.get(id)?.shown;
function unreadNote(){
  const n=unread.get('')?.shown;
  return n?n+(n===1?' card':' cards')+' unreadable · rescanning':'';
}
// The reader leaves out a card whose years or hints are incomplete. A row holds
// two cards, so one read alone shows that its neighbor is on screen unread.
function leftOut(frame,rows){
  const ids=new Set(),lines=[];
  let unnamed=0;
  if(!frame.every(r=>[r?.left,r?.y,r?.height].every(Number.isFinite)))return {ids,unnamed};
  for(const r of frame){
    const line=lines.at(-1);
    if(line&&Math.abs(r.y-line[0].y)<=1.6*r.height)line.push(r);else lines.push([r]);
  }
  for(const [r,other] of lines){
    const slot=!other&&rows.includes(r)?boardOrder.slots.get(liveID(r.card)):null;
    if(slot==null)continue;
    const id=[...boardOrder.slots].find(([,v])=>v===(slot^1))?.[0];
    if(liveCards.some(k=>liveID(k.card)===id))ids.add(id);else unnamed++;
  }
  return {ids,unnamed};
}
// The cash-out tip needs every card of the board read and nothing left to rescan.
// It appears once the same reading has held for as long as a note takes, and any
// other reading takes it down at once.
const steadyCash={key:'',frames:0,ready:false,timer:null};
function holdCash(key){
  const s=steadyCash;
  if(key!==s.key){clearTimeout(s.timer);Object.assign(s,{key,frames:0,ready:false,timer:null});}
  if(!key||s.ready)return;
  const change=()=>{clearTimeout(s.timer);Object.assign(s,{ready:true,timer:null});};
  if(++s.frames>=settleFrames)change();
  else s.timer??=setTimeout(()=>{change();redrawLive();},settleTime);
}
// The ten cards as the tip judges them, or null while anything is missing.
function cashCards(){
  if(!Ladder.board(liveRound)||liveRound===1||liveBlocked||unread.size||liveCards.length!==10||reviewable().length!==10)return null;
  const cards=liveCards.map(r=>({n:r.n,chance:Realistic.rate(playerOf(r.card),r.card,liveLine,liveRound),
    read:!r.checkPPG&&keptPPG(r.card).ppg!=null}));
  return cards.every(c=>c.read)?cards:null;
}
const cashKey=cards=>cards?JSON.stringify([liveRound,liveLine,cards,
  liveCards.map(r=>[liveID(r.card),r.card.pace,r.card.defense,r.card.minutes,keptPPG(r.card).ppg])]):'';
// 1.14.4: a tip that fires here also shows on the game, next to the line to
// beat (tipOnGame). Same rules; only its words go over, never a new verdict.
// Whenever the tip could show, the spot says what the chosen mode needs to go
// on; the tip replaces that line when it fires. On R1 it shows the both-clear chance.
// 1.14.3 draws the same comparison as a bar (best pick against the need) and,
// until the tip could speak, says what it is waiting for. No new verdict.
function showCash(){
  const cards=cashCards(),note=$('liveCash'),mode=$('tipEV').checked?'ev':'safe';
  const sure=cards&&steadyCash.ready&&cashKey(cards)===steadyCash.key&&$('livePlan').value==='guide'&&
    !Ladder.pickIssue(liveRound,livePicks)&&window.Book?.unsolved()!==false;
  const tip=sure?Realistic.cashOut(mode,liveRound,cards,false):null;
  // The best pick: the highest Typical among cards with 5+ matched games, as the tip takes it.
  const rated=sure?cards.filter(c=>c.n>=Ladder.leastMatches&&Ladder.probability(c.chance)):[];
  const top=rated.length?Math.max(...rated.map(c=>c.chance)):null;
  // Under the need: the raw best against the raw need, as the tip compares them
  // (every-number audit, 1.14.4: whole and rounded-up percents can disagree).
  const pair=top!=null&&liveRound>1?shownPair(top,mode,liveRound):null,under=!!pair?.under;
  const quiet=sure&&!tip?silentNote(liveRound,under):'';
  const text=tip?cashText(tip,liveRound):sure?needText(mode,liveRound,pair)+(quiet?'<small class="quiet">'+quiet+'</small>':''):bothText();
  note.hidden=!text;
  note.innerHTML=text;
  note.classList.toggle('fired',!!tip);
  // On the game too: the tip, or under the need a quiet note in its place, so
  // no tip there never reads as go on either.
  tipOnGame(tip||sure&&under?{title:tip?'Cash out '+dollars(Ladder.cash[liveRound-1]):'Under the need',
    detail:'Best '+pair.best+' · needs '+pair.need,...(tip?{}:{quiet:true})}:null);
  showMeter(sure?pair?.best??null:null,mode,under);
  $('cashTip').hidden=liveRound===1;
  const wait=!text&&Ladder.board(liveRound)&&!liveBlocked&&$('livePlan').value==='guide'&&!Ladder.pickIssue(liveRound,livePicks)?waitText():'';
  $('liveWait').hidden=!wait;
  $('liveWait').textContent=wait;
  // R1: the both-clear line already says both must clear on different teams.
  $('liveScenario').classList.toggle('both',liveRound===1&&!!text);
  showNeeds(sure?top:null,mode);
  showReal();
}
// The tip on the game: sent with this frame's generation, round and line, and
// again whenever any of them or the words change. Lens draws it only over that
// frame's board and takes it down with any other frame; no tip sends a bare
// cashTip, which takes it down at once.
// A frame first pauses the list and then draws it again, so within one frame
// only the end state is sent (tipBatch), not a take-down and the same tip again.
let tipSent='',tipShown=null,tipBatch=false;
function tipOnGame(tip){
  tipShown=tip;
  if(!tipBatch)sendTip();
}
function sendTip(){
  const tip=tipShown,value=tip?{action:'cashTip',generation:liveGeneration,round:liveRound,line:liveLine,title:tip.title,detail:tip.detail,...(tip.quiet?{quiet:true}:{})}:null;
  const key=value?JSON.stringify(value):'';
  if(key===tipSent)return;
  tipSent=key;
  bridge?.postMessage(value??{action:'cashTip'});
}
// What the need line or the both-clear chance waits for.
function waitText(){
  const read=reviewable().length;
  if(read<10)return 'Reading '+read+' of 10 cards';
  if(liveCards.some(r=>r.checkPPG||keptPPG(r.card).ppg==null))return 'A PPG is not read yet · scroll back to that card';
  if(unread.size)return 'Rescanning a card';
  // 1.14.4 (UI audit S1): a SOLVED board's answer is in the banner above; a
  // Conflict board has no answer, so no need line or tip either. Say so
  // instead of waiting for ever.
  const answer=window.Book?.answer?.();
  if(answer==='solved')return '';
  if(answer==='conflict')return 'Conflict board · no need line or tip';
  return liveRound===1?'':'Checking the board…';
}
// Best pick against the need, as shownPair writes it: the fill ends at the best pick,
// the tick stands at the need of the chosen mode (both with Needs on).
function showMeter(best,mode,under){
  const meter=$('liveMeter'),round=liveRound,show=best!=null&&round>1;
  meter.hidden=!show;
  $('liveBest').innerHTML=show?'Best <b>'+best+'</b>':'';
  if(!show)return;
  meter.classList.toggle('short',!!under);
  meter.style?.setProperty('--best',parseFloat(best)+'%');
  meter.style?.setProperty('--safe',needPercent('safe',round)+'%');
  meter.style?.setProperty('--ev',needPercent('ev',round)+'%');
  meter.dataset&&(meter.dataset.mode=mode);
}
// Needs (a switch): both modes against the best pick, and every round's needs.
function showNeeds(best,mode){
  const box=$('liveNeeds');
  box.hidden=!view.needs||!Ladder.board(liveRound);
  if(box.hidden)return;
  // Above or short by the raw chances, as the tip compares them; the gap in whole points.
  const round=liveRound,gap=m=>{
    if(best==null)return '';
    const d=100*(best-Realistic.needs(m,round)),n=Math.round(Math.abs(d));
    return d>=0&&n===0?' · best is at the need':' · best is '+(n||'just')+(d>=0?' above':' short');
  };
  const line=(m,name)=>'<p class="needRow'+(m===mode?' chosen':'')+'"><i class="key '+m+'"></i>'+name+' needs <b>'+needPercent(m,round)+'%+</b>'+gap(m)+'</p>';
  const rows=[2,3,4,5,6,7,8].map(r=>'<tr'+(r===round?' class="now"':'')+'><td>R'+r+'</td><td>'+dollars(Ladder.cash[r-1])+'</td><td>'+
    needPercent('safe',r)+'%</td><td>'+needPercent('ev',r)+'%</td></tr>').join('');
  $('needsBody').innerHTML=(round>1?line('safe','Play safe')+line('ev','Max EV'):'<p class="needRow">R1 pays nothing yet: both picks must clear.</p>')+
    '<table class="needTable"><caption>Needs by round · $5 entry</caption><thead><tr><th>Board</th><th>Holding</th><th>Play safe</th><th>Max EV</th></tr></thead><tbody>'+rows+'</tbody></table>';
}
const dollars=cents=>'$'+(cents%100?(cents/100).toFixed(2):String(cents/100));
// The least whole percent at which the mode goes on, rounded up, so "61%+" holds
// for every chance that clears the need.
const needPercent=(mode,round)=>Math.ceil(Number((100*Realistic.needs(mode,round)).toFixed(6)));
// 1.14.4 (math check, every-number audit): in R2-R4 the tip fires only 5 points
// under the need, so under the need by less no tip doesn’t mean go on. From
// R5 the top badge runs high (about 6 points at R5, 9 at R6, Dec 19-20): the tip
// fires as soon as the best is under the need (Realistic.margin), and above it
// the note says the badge runs high. Words only: no badge changes.
function silentNote(round,under){
  // From R5 a best under the need always fires the tip (margin 0), so only 'From R5' shows.
  if(round>=5)return 'From R5 the top badge runs 6–9 pts high: no tip doesn’t mean go on';
  return under?'Under the need: no tip doesn’t mean go on':'';
}
function needText(mode,round,pair){
  return 'Holding '+dollars(Ladder.cash[round-1])+' · '+(mode==='safe'?'Play safe':'Max EV')+' needs '+(pair?.need??needPercent(mode,round)+'%+');
}
// R1 needs both picks: the two top cards in the star's order (Typical in whole
// percent, then H in tenths, then slot), 5+ games each, once all ten are read.
function bothText(){
  const top=bothTop();
  if(!top)return '';
  return '<b>Pick 2 · both must clear · different teams</b><small>Top two both clear ≈ '+Realistic.whole(top[0].typical*top[1].typical)+'%</small>';
}
function bothTop(){
  if(liveRound!==1||liveBlocked||unread.size||liveCards.length!==10||reviewable().length!==10)return null;
  if(!liveCards.every(r=>recent.has(liveID(r.card))))return null;
  const tenths=v=>Number((100*v).toFixed(1).replace('.',''));
  const top=liveCards.map((r,slot)=>({slot,h:Ladder.rates(r,null).H,n:r.n,
    typical:Realistic.rate(playerOf(r.card),r.card,liveLine,1)}))
    .filter(x=>x.n>=Ladder.leastMatches&&Ladder.probability(x.h)&&Ladder.probability(x.typical))
    .sort((a,b)=>Realistic.whole(b.typical)-Realistic.whole(a.typical)||tenths(b.h)-tenths(a.h)||a.slot-b.slot).slice(0,2);
  return top.length<2?null:top;
}
// The need reads exactly as on the need line the tip replaces: dollars held,
// the need rounded up (shownPair).
function cashText({mode,hold,chance},round){
  const name=mode==='safe'?'Play safe':'Max EV',pair=shownPair(chance,mode,round);
  return '<b>Cash-out tip: take the '+dollars(Ladder.cash[round-1])+'</b><small>'+name+' needs '+pair.need+' · best '+pair.best+' · '+hold+'x</small>';
}
// The best and the need as shown together: whole percents (the need rounded
// up), unless those would say the opposite of the raw comparison, as a best of
// 59.6% against a need of 59.9% would (60% and 60%+). Then one decimal each,
// rounded so they still read the right way (every-number audit L4, 1.14.4).
// 1.14.5 (numbers audit 2, L6): the need in one decimal is always rounded up
// (decimalNeed), a best under it down, and a best at or over it down too but
// never under that need, so every card on the Math sheet reads the right way
// against one header need and stays as near its own badge as it can (math need
// audit B, L2: 63.49% shows 63.4%, not 63.5%, under a 63% badge).
function shownPair(top,mode,round){
  const raw=Realistic.needs(mode,round),need=needPercent(mode,round),best=Realistic.whole(top),under=top<raw;
  if(under===(best<need))return {best:best+'%',need:need+'%+',under};
  const shown=under?tenthDown(top):Math.max(Number(tenthDown(top)),Number(tenthUp(raw))).toFixed(1);
  return {best:shown+'%',need:decimalNeed(mode,round),under,decimal:true};
}
const tenthDown=v=>(Math.floor(Number((1000*v).toFixed(6)))/10).toFixed(1),tenthUp=v=>(Math.ceil(Number((1000*v).toFixed(6)))/10).toFixed(1);
const decimalNeed=(mode,round)=>tenthUp(Realistic.needs(mode,round))+'%+';
// The title is written again when the note changes between frames.
let titleText=()=>'';
function showTitle(text){
  titleText=text;
  const el=$('liveTitle'),words=text();
  el.textContent=el.title=words;
  // The dot: green once all ten are read, rated and current, amber otherwise.
  el.classList.toggle('ok',!paused&&liveCards.length===10&&reviewable().length===10&&recent.size===10&&!unread.size&&!liveBlocked);
}
function redrawLive(){
  if(mode!=='live')return;
  if(paused)showTitle(titleText);else renderLive(true,true);
}
// otherLine: another line read on this board, and on how many frames in a row (1.14.5).
let otherLine=null;
const newLineFrames=2;
let lineFrames=0; // frames read at the board's line (1.14.5, the fallback below)
let liveCards=[], livePicks=[], liveLine=null, liveRound=0, reviewing=false, liveBlocked='', paused=true, liveTitle='', reviewedGroup=null, rowsHTML='';
function pauseLive(){
  $('liveMath').onclick=null;
  if(sheet.open&&$('liveCalculation'))sheet.close();
  paused=true;
  $('liveScenario').hidden=true;
  $('liveStep').textContent=$('liveBasis').textContent='';
  $('liveCash').hidden=true;
  tipOnGame(null);
  $('liveWait').hidden=$('liveMeter').hidden=$('liveNeeds').hidden=$('liveReal').hidden=true;
  $('liveBest').innerHTML='';
  $('liveRows').hidden=true;
  $('liveCoverage').hidden=true;
  $('estCount').textContent='';
  $('reviewLive').disabled=true;
  window.Book?.holdLive();
}
function clearLive(keepGroup=false){
  if(!keepGroup){liveGroup=newGroup();forgetUnread();}
  holdCash('');
  recent.clear();
  ppgReads.clear();boardOrder={known:null,slots:new Map()};
  liveCards=[];livePicks=[];liveRound=0;liveLine=null;liveBlocked='';otherLine=null;lineFrames=0;
  window.Book?.sightLive([],null,0);
  $('livePlan').value='guide';
  $('livePlan').disabled=false;
  pauseLive();
  setRows('');
  $('liveCoverage').textContent='';
  // 1.14.4 (UI audit S4): no round until the next board is read; one idle title.
  $('liveMove').textContent='';
  showTitle(()=>idlePrompt);
}
$('clearLive').onclick=()=>{
  showMenu(false);
  clearLive();
  if(mode==='live')bridge.postMessage({action:'resetBoard'});
};
const reviewable=()=>liveCards.filter(r=>recent.has(liveID(r.card))&&!r.invalid&&r.reason!=='Check hints');
$('reviewLive').onclick=()=>{
  if(mode!=='live'||paused||$('reviewLive').disabled||!reviewable().length)return;
  reviewing=true;
  bridge.postMessage({action:'stopOverlay'});
};
function safeLive(row){
  const badHints=row.reason==='Check hints'||Object.keys(C.bands).some(k=>!C.bands[k].includes(row.card[k]));
  if(badHints||!Ladder.validReading(row)||row.reason&&row.n){
    return {card:row.card,line:row.line,n:0,over:0,rate:null,estimate:null,
      invalid:!badHints,reason:badHints?'Check hints':'Invalid reading'};
  }
  const pool=C.findPlayer(roster,row.card.name,row.card.era)?roster:extraHistory;
  const expected=C.analyze(pool,row.card,row.line);
  if(row.n){
    if(!expected.exact||expected.exact.n!==row.n||expected.exact.over!==row.over||
       row.estimate!=null&&(expected.assessment.rate==null||Math.abs(expected.assessment.rate-row.estimate)>1e-12))
      return {card:row.card,line:row.line,n:0,over:0,rate:null,estimate:null,
        invalid:true,reason:'Score mismatch'};
  }
  // The overlay sends H, Est and the badge's Typical. Typical must be the one
  // shown here for this round, or the card is not used.
  if(row.typical!=null){
    const own=row.n>=Ladder.leastMatches?Realistic.rate(playerOf(row.card),row.card,row.line,liveRound):null;
    if(!Ladder.probability(row.typical)||!Ladder.probability(own)||Math.abs(own-row.typical)>1e-12)
      return {card:row.card,line:row.line,n:0,over:0,rate:null,estimate:null,
        invalid:true,reason:'Score mismatch'};
  }
  // W, the games behind the player and the PPG check come from the same reading here.
  if(!expected.exact)return row;
  const extra={weighted:expected.weighted,count:expected.count,ppg:expected.ppg,cushion:cushion(expected.games,row.line)};
  return row.n&&['check','missing'].includes(expected.ppg.state)?{...row,...extra,checkPPG:true}:{...row,...extra};
}
const idlePrompt='Show the line and full cards'; // short enough for 334 px beside Runs (UI audit S4)
let liveGeneration=0;
window.invalidateLive=generation=>{
  if(generation<=liveGeneration)return;
  liveGeneration=generation;
  if(mode==='live'){
    pauseLive();
    showTitle(()=>['Checking current cards',unreadNote()].filter(Boolean).join(' · '));
  }
};
window.liveFrame=(...frame)=>{
  tipBatch=true;
  try{readFrame(...frame);}finally{tipBatch=false;sendTip();}
};
const readFrame=(rows,round,reset,terms={},generation=liveGeneration,top=false)=>{
  if(generation!==liveGeneration)return;
  if(mode!=='live'||reviewing)return;
  // A repeated empty frame with no header has no new panel state.
  // Native Runs still sees every accepted observation, including receipts.
  if(!reset&&!rows.length&&!Ladder.board(round)&&!liveCards.length&&!liveRound&&
     !unread.size&&paused&&$('liveTitle').textContent===idlePrompt)return;
  pauseLive();
  // Never bridge an unidentified frame, even when the next line is identical.
  if(!Ladder.board(round))round=0;
  if(reset)afterResults();
  if(reset || !round || round!==liveRound)clearLive(!reset&&!round&&!liveRound&&rows.length>0&&!!liveGroup);
  if(round&&!reset){
    liveRound=round; // Header evidence survives empty or wholly rejected rows.
    livePicks=Ladder.mergePicks(livePicks,terms);
    // The header stays up while a round is revealed. Only a frame with cards on
    // it can show that a round has started. 1.14.5: with the picks it asks for,
    // as "Make 1 pick" under Round 1 is a later round.
    if(rows.length)window.Book?.seenRound(round,livePicks,rows.map(r=>r?.card).filter(c=>c?.pid));
    if(!Ladder.termsOK(round,terms)){$('livePlan').value='other';$('livePlan').disabled=true;}
  }
  // A card whose name or years cannot be matched is skipped. The cards already
  // read on this line stay current.
  const original=rows;
  rows=rows.filter(r=>r?.card?.pid && C.findPlayer(directory,r.card.name,r.card.era)?.id===r.card.pid);
  const skipped=original.length-rows.length;
  if(reset || !rows.length){
    if(reset||!skipped||original.some(r=>r?.line!==liveLine))recent.clear();
    if(!reset)settleFrame(skipped);
    holdCash('');
    showTitle(()=>{
      const note=unreadNote();
      return liveCards.length?'Last read · '+liveCards.length+' / 10 · Line '+liveLine+' · '+(note||'paused'):
        note?'Check name or years · '+note:idlePrompt;
    });
    return;
  }
  // Cards outside the ten already read are another board, perhaps another run.
  if(liveCards.length===10)window.Book?.strangers(rows.filter(r=>!liveCards.some(k=>liveID(k.card)===liveID(r.card))).length,rows.length);
  const target=rows[0].line;
  if(!C.validLine(target)||rows.some(r=>r.line!==target)||(liveLine!=null && liveLine!==target)){
    // 1.14.5: a frame that reads another line is held, and the cards read on
    // this board stay current (Dec 20: frames that read Line 18.5 as 10.5 wiped
    // them, so some boards never had all ten). Lens holds such frames too, and
    // only sends another line once it is another board. Short-board audit A
    // (S3/S4): a misread line keeps the board's players, so cards of this board
    // hold the frame however long the misread lasts; other players than the ten
    // a board can hold are a new board at once. Otherwise the same other line on
    // 2 frames in a row is a new board, and with this board's players only once
    // it was read on more frames than this board's line (its first frame misread).
    const other=C.validLine(target)&&rows.every(r=>r.line===target)?target:null;
    otherLine=other!=null&&otherLine?.line===other?{line:other,frames:otherLine.frames+1}:{line:other,frames:1};
    const ids=new Set(rows.map(r=>liveID(r.card))),known=[...ids].filter(id=>liveCards.some(k=>liveID(k.card)===id)).length;
    const same=known>0&&2*known>=ids.size,fresh=ids.size-known;
    const newBoard=other!=null&&(!same&&fresh>0&&liveCards.length+fresh>10||
      otherLine.frames>=newLineFrames&&(!same||otherLine.frames>lineFrames));
    if(!newBoard){
      settleFrame(skipped);
      holdCash('');
      showTitle(()=>'Line changed · last read at Line '+liveLine+' · check or reset');
      return;
    }
    clearLive();
    liveRound=round;
    livePicks=Ladder.mergePicks(livePicks,terms);
    if(!Ladder.termsOK(round,terms)){$('livePlan').value='other';$('livePlan').disabled=true;}
  }
  otherLine=null;
  lineFrames++;
  const key=liveID;
  const seen=new Set(),incomplete=new Set(); // cards with a field missing on this frame
  liveLine=target;
  placeCards(rows,top===true);
  for(const input of rows){
    const row=safeLive(input);
    const id=key(row.card);
    readPPG(row);
    const i=liveCards.findIndex(r=>key(r.card)===id);
    if(seen.has(id)){
      if(i>=0)liveCards[i]={card:row.card,line:target,reason:'Check hints',n:0,over:0,rate:null};
      continue;
    }
    seen.add(id);
    const current=recent.has(id);
    recent.add(id);
    if(row.card.ppg==null&&!row.invalid&&row.reason!=='Check hints')incomplete.add(id);
    if(i<0){
      if(liveCards.length===10){liveBlocked='Extra card · reset';continue;}
      liveCards.push(row);
    }else{
      const prior=liveCards[i].card;
      if(row.reason==='Check hints' || Object.keys(C.bands).some(k=>prior[k]!==row.card[k])){
        liveCards[i]={card:prior,line:target,n:0,over:0,rate:null,reason:'Check hints'};
        continue;
      }
      const last=liveCards[i], old=prior.ppg, next=row.card.ppg;
      // A PPG that this frame did not show, such as one under the pinned header,
      // does not undo the same card's last good reading on this board. After a
      // break in the reading, or a conflict, a missing one stays missing.
      if(current&&incomplete.has(id)&&old!=null&&!last.invalid&&!last.checkPPG&&last.n===row.n&&last.over===row.over)continue;
      // Keep a missing or invalid estimate missing, including on overlap.
      // Do not substitute a panel score for the reading on this frame.
      liveCards[i]=old!=null&&next!=null&&old!==next&&!row.invalid ?
        {...row,card:{...row.card,ppg:null},estimate:null,checkPPG:true}:row;
    }
  }
  const left=leftOut(original,rows);
  settleFrame(skipped+left.unnamed,new Set([...incomplete,...left.ids]));
  paused=false;
  $('liveRows').hidden=false;
  $('reviewLive').disabled=!reviewable().length||!!liveBlocked;
  if(liveCards.every(r=>!r.invalid&&recent.has(liveID(r.card)))&&!liveBlocked)rememberLive();
  const read=reviewable().length;
  if(liveRound&&!liveBlocked){
    // SOLVED needs a frame in which every card was identified. 1.14.5: the
    // book also gets every card read so far, to save if the round ends first.
    if(read<10)window.Book?.progress(read,boardOrder.known,readSoFar());
    else{
      const {cards,ordered}=bookBoard();
      if(!skipped)window.Book?.sightLive(cards,liveLine,liveRound,livePicks,ordered);
      // One card without a name beside cards of the board just confirmed.
      // A PPG on this frame that differs counts even if earlier frames outvote it.
      else if(skipped===1&&original.length<=10&&original.every(r=>r.line===target)&&
        rows.every(r=>r.card.ppg==null||cards.some(c=>liveID(c)===liveID(r.card)&&c.ppg===r.card.ppg)))
        window.Book?.glimpse(cards,liveLine,liveRound,livePicks,ordered);
    }
  }
  holdCash(cashKey(cashCards()));
  const ready=liveCards.filter(r=>r.n>0&&recent.has(liveID(r.card))).length;
  $('liveCoverage').hidden=false;
  $('liveCoverage').textContent=describeHistory(liveCards.map(r=>recent.has(liveID(r.card))?r:null));
  $('estCount').textContent=liveCards.filter(r=>recent.has(liveID(r.card))&&!r.checkPPG&&Ladder.probability(r.estimate)).length+' / '+liveCards.length;
  // All ten seen and rated: just the line (the dot says the rest). Otherwise the counts.
  liveTitle=(liveCards.length===10&&ready===10?'Line '+target:liveCards.length+' / 10 seen · Line '+target+' · '+ready+' rated')+
    (liveBlocked?' · check board':liveCards.some(r=>r.invalid)?' · invalid':recent.size<liveCards.length?' · rescan':read<liveCards.length?' · check hints':liveRound?'':' · current frame only'); // the round has its own pill (1.14.3)
  renderLive();
};
// The ladder book's word in the status, only when something needs you (1.14.3):
// a saved board or logged picks say nothing there.
const bookStatus=()=>(window.Book?.status()||'').replace(/^(board saved|saving board|picks logged|\d+ of \d+ picks logged)( · |$)/,'');
// marksOnly: the note, tags or flags changed, not the rates or the comparison.
function renderLive(confirmation=false,marksOnly=false){
  if(paused||mode!=='live')return;
  showTitle(()=>[liveTitle,unreadNote(),liveRound&&!liveBlocked&&bookStatus()].filter(Boolean).join(' · '));
  const items=liveCards.map(r=>({card:r.card,checkPPG:r.checkPPG,exact:r,rates:recent.has(liveID(r.card))?
    withTypical(Ladder.rates(r,r.checkPPG?null:r.estimate),()=>Realistic.rate(playerOf(r.card),r.card,liveLine,liveRound)):{H:null,Est:null}}));
  const compare=$('liveEst').checked;
  const ranking=Ladder.rank(items.map(item=>item.rates),compare?'Est':'H');
  // The star and the overlay outline follow the badge number, Typical, unless Est is compared.
  const stars=compare?ranking:Ladder.rank(items.map(item=>item.rates),'Typical');
  // The ladder book keeps the odds shown with the board (1.14.2).
  if(liveRound&&!liveBlocked&&liveCards.length===10&&window.Book?.shown){
    const top=bothTop();
    window.Book.shown(liveCards.map((r,i)=>({card:r.card,typical:items[i].rates.Typical??null,h:items[i].rates.H??null,
      est:items[i].rates.Est??null,w:r.weighted?.rate??null,w_games:r.weighted?.n??null,n:r.n,over:r.over,mark:stars?.marks?.[i]||'',
      cushion:recent.has(liveID(r.card))&&r.n?r.cushion?.margin??null:null})),
      liveRound,liveLine,stars?.metric??null,top?top[0].typical*top[1].typical:null);
  }
  if(!marksOnly)showScenario(true,ranking,items,liveBlocked,stars);
  $('estNote').hidden=!compare;
  showCash();
  const close=closeCall(stars,items.map(item=>item.rates));
  // Best first (1.14.3), in the star's own order, unless Board order is on.
  const order=view.order?liveCards.map((r,i)=>i):starOrder(stars,items.map(item=>item.rates));
  setRows(closeNote(close)+order.map(i=>liveRow(i,stars.marks[i],close,compare,items[i].rates)).join(''));
}
// An unchanged list is not written again, so a row being clicked or focused
// with Tab stays the same element from one frame to the next.
function setRows(html){
  if(html===rowsHTML)return;
  rowsHTML=html;
  $('liveRows').innerHTML=html;
}
// The cards as the star ranks them: Typical in whole percent, then H in tenths
// (or the one rate that ranks without a round, or with Est compared), then the
// card read first. Cards that cannot be ranked keep their place after those.
function starOrder(stars,rates){
  const tenths=v=>Number((100*v).toFixed(1).replace('.',''));
  const key=r=>!(r?.n>=Ladder.leastMatches)?null:stars.metric==='Typical'?
    Ladder.probability(r.H)&&Ladder.probability(r.Typical)?[Ladder.whole(r.Typical),tenths(r.H)]:null:
    Ladder.probability(r[stars.metric])?[tenths(r[stars.metric]),0]:null;
  const keys=rates.map(key);
  return rates.map((r,i)=>i).sort((a,b)=>{
    const x=keys[a],y=keys[b];
    if(!x||!y)return x?-1:y?1:a-b;
    return y[0]-x[0]||y[1]-x[1]||a-b;
  });
}
// One card. ★ and ◆ rows are larger; every other row is one line. The rest of
// what 1.14.2 showed is one switch away (Stats, Est, My picks).
function liveRow(i,mark,close,compare,rates){
  let {card:c,over,n,rate,reason,small,checkPPG,weighted,count,cushion:cu}=liveCards[i];
  const current=recent.has(liveID(c));
  if(!current){n=0;reason='Rescan';weighted=null;}
  const few=tooFew(count);
  const chance=weighted?Realistic.rate(playerOf(c),c,liveLine,liveRound):null;
  const typical=weighted?headline(chance,n):null;
  const kept=keptPPG(c).ppg,noPPG=current&&(checkPPG||c.ppg==null);
  const ppg=!current?'Prior read':noPPG?'Check PPG'+(kept==null?'':' ('+num(kept)+' read)'):num(c.ppg)+' PPG';
  const hints=[c.pace,c.defense,c.minutes].map(esc).join('/');
  const value=typical||(n?historical({n,over,rate},count):esc(reason||'Check card'));
  const who=whoText(c);
  const stats=view.stats?'<small class="meta">'+C.eraLabel(c.era)+' · '+ppg+' · <span class="hints">'+hints+'</span></small>'+
    (n?'<small class="statLine">'+(typical?esc(rawLine({n,over,rate},false))+' · ':'')+(n>=Ladder.leastMatches&&!few?over+'/'+n:'')+'</small>':'')+
    (weighted&&!typical?realisticRate(chance,weighted):'')+weightedRate(weighted)+liveSD(c,liveCards[i]):'';
  return '<div class="liveRow"'+rankAttr(mark)+' data-slot="'+i+'"'+(current?' tabindex="0"':'')+' title="'+esc(c.name+' · '+C.eraLabel(c.era)+' · '+[c.pace,c.defense,c.minutes].join('/')+(who?'\n'+who:'')+(current?'\nClick to find it on the game':''))+'">'+
    '<div class="who"><b class="name">'+marker(mark)+'<span class="nm">'+esc(c.name)+'</span>'+(window.Book?.tag(c,'live')||'')+
    (rescanning(liveID(c))?'<span class="rescanTag">rescanning</span>':'')+(noPPG&&!view.stats?'<span class="ppgTag">'+esc(ppg)+'</span>':'')+'</b>'+
    (current?cushionNote(cu,liveLine,mark,close):'')+(view.who&&who?'<small class="whoLine">'+esc(who)+'</small>':'')+stats+(view.mine?mineLine(c):'')+'</div>'+
    '<div class="odds '+(n<10||few||extreme({n,over})?'gold':'teal')+'"><b'+(typical?' class="typical" title="'+esc((n<10||few||extreme({n,over})?(n<10||few?'Few games ('+n+')':'All or none of '+n+' cleared')+' · less sure. ':'')+typicalTitle)+'"':'')+'>'+value+'</b>'+
    (n&&compare?'<small class="experimental '+(small?'gold':'est')+'">Est '+pct(rates.Est)+'</small>':'')+'</div></div>';
}
// Who is he (1.14.3): for a player you never watched, where and how he played
// in this era, from the card's own regular-season games of 5+ minutes (the
// games the card averages). The teams with the most games and their seasons,
// minutes a game, and points a game season by season. Facts, not advice.
function whoText(c){
  const p=c?.pid?playerOf(c):null,s=p?.id===c.pid&&p.era===c.era?playerStats(p):null;
  const games=s?.all.games.filter(C.counted);
  if(!games?.length)return '';
  const teams=new Map(),seasons=new Map();
  for(const g of games){
    const t=teams.get(g.team)||{n:0,ends:new Set()};
    t.n++;t.ends.add(g.end);teams.set(g.team,t);
    const y=seasons.get(g.end)||{n:0,points:0};y.n++;y.points+=g.points;seasons.set(g.end,y);
  }
  // Seasons by their end year: 2010 is 2009-10. A team left and rejoined
  // shows both stretches, such as PHI 2005–07 & 2009–10.
  const spans=t=>{
    const ends=[...t.ends].sort((a,b)=>a-b),runs=[];
    for(const e of ends){const last=runs.at(-1);if(last&&e===last[1]+1)last[1]=e;else runs.push([e,e]);}
    return runs.map(([a,b])=>(a-1)+'–'+String(b).slice(2)).join(' & ');
  };
  const most=[...teams].sort((a,b)=>b[1].n-a[1].n||a[0].localeCompare(b[0])).slice(0,3);
  const top=most.sort((a,b)=>Math.min(...a[1].ends)-Math.min(...b[1].ends)||a[0].localeCompare(b[0])).map(([team,t])=>team+' '+spans(t));
  const minutes=Math.round(games.reduce((sum,g)=>sum+g.secs,0)/games.length/60);
  const ppg=[...seasons].sort((a,b)=>a[0]-b[0]).map(([,y])=>Math.round(y.points/y.n));
  return top.join(', ')+(teams.size>3?' +'+(teams.size-3)+' more':'')+' · '+minutes+' min · PPG by season '+ppg.join(' · ');
}
// What the live list shows beyond the essentials (1.14.3). Each extra opens in
// place and stays as it was left. Est is not among them: it moves the star, so
// it still starts off with every overlay.
const viewKey='chalk.lens.view',view={needs:false,stats:false,mine:false,who:false,order:false,compact:false,real:false,edge:false};
try{const saved=JSON.parse(window.localStorage.getItem(viewKey)||'{}');for(const k in view)view[k]=saved?.[k]===true;}catch{}
const viewButtons={needs:'viewNeeds',stats:'viewStats',mine:'viewMine',who:'viewWho',order:'viewOrder',compact:'viewCompact',real:'viewReal',edge:'viewEdge'};
function showView(){
  for(const [k,id] of Object.entries(viewButtons)){
    $(id).setAttribute('aria-pressed',String(view[k]));
    $('liveList').classList.toggle('v-'+k,view[k]);
  }
}
for(const [k,id] of Object.entries(viewButtons))$(id).onclick=()=>{
  view[k]=!view[k];
  try{window.localStorage.setItem(viewKey,JSON.stringify(view));}catch{} // else for this session only
  showView();
  if(k==='mine'&&view.mine)loadPicks();
  if((k==='real'||k==='edge')&&view[k])loadReal();
  if(k==='edge')showEdge();
  renderLive(true,true);
};
showView();
// My picks: how often you took each player in this era and how those picks did,
// from the ladder book (Runs › Picks by player). The book answers one question
// at a time and this one takes about 2 s at 10,000 runs, so it is asked when the
// switch goes on, when the overlay starts and a few seconds after results, at
// most once a minute, and never for a frame.
const picks={map:null,error:'',asking:false,at:0,timer:null};
function loadPicks(soon=false){
  if(!view.mine||picks.asking||soon&&Date.now()-picks.at<60000)return;
  picks.asking=true;
  (window.Book?.players?.()??Promise.resolve({error:'The ladder book is off.'})).then(r=>{
    picks.asking=false;picks.at=Date.now();
    if(!r?.players){picks.error=r?.error||'No reply from the ladder book.';}
    else{picks.error='';picks.map=new Map(r.players.map(p=>[p.pid+'/'+p.era,p]));}
    if(!paused)renderLive(true,true);
  });
}
function afterResults(){
  afterResultsReal();
  if(!view.mine||picks.timer)return;
  picks.timer=setTimeout(()=>{picks.timer=null;loadPicks(true);},4000);
}
// Your real odds (1.14.4): each round's clear rate with your own picks and the
// chance of reaching it, from the ladder book (every round with a result since
// the book first saved a run's end). Asked like My picks: when the switch goes
// on, when the overlay starts and a few seconds after results, at most every
// 20 s: a result sooner than that waits for the 20 s, and one during an ask
// asks again after it. Display only: no number, badge or ★ changes.
const real={data:null,error:'',asking:false,at:0,timer:null};
function loadReal(soon=false){
  if(!view.real&&!view.edge)return;
  const wait=soon?Math.max(real.asking?4000:0,real.at+20000-Date.now()):0;
  if(wait>0){afterResultsReal(wait);return;}
  if(real.asking)return;
  real.asking=true;
  (window.Book?.rounds?.()??Promise.resolve({error:'The ladder book is off.'})).then(r=>{
    real.asking=false;real.at=Date.now();
    if(!r?.rounds){real.error=r?.error||'No reply from the ladder book.';}else{real.error='';real.data=r;}
    if(!paused)showReal();
    showEdge();
  });
}
function afterResultsReal(delay=4000){
  if(!view.real&&!view.edge||real.timer)return;
  real.timer=setTimeout(()=>{real.timer=null;loadReal(true);},delay);
}
const pct0=v=>Math.round(100*v)+'%';
// 95% ranges for the Odds table (math check, Dec 20: at 254 games R1-R4 are
// good to about ±5/7/8/10 points). Clears: the Wilson interval's half-width
// from passed of games. Reach: the product's delta-method range over the
// rounds before it. In whole points.
const Z95=1.96;
function wilsonHalf(passed,games){
  if(!(games>0))return null;
  const p=passed/games,z2=Z95*Z95;
  return Z95*Math.sqrt(p*(1-p)/games+z2/(4*games*games))/(1+z2/games);
}
function reachHalf(rounds,upTo){
  const before=rounds.filter(r=>r.round<upTo);
  if(!before.length)return 0;
  if(before.some(r=>r.rate==null||!(r.games>0)))return null;
  const reach=before.reduce((a,r)=>a*r.rate,1);
  if(!(reach>0))return null;
  return Z95*reach*Math.sqrt(before.reduce((a,r)=>a+(1-r.rate)/(r.games*r.rate),0));
}
const pm=half=>half==null?'':'<small class="pm"> ±'+Math.round(100*half)+'</small>';
function showReal(){
  const box=$('liveReal');
  box.hidden=!view.real;
  if(box.hidden)return;
  const d=real.data;
  if(!d){box.innerHTML='<small>'+(real.error?'Your real odds: '+esc(real.error):'Your real odds: reading the ladder book…')+'</small>';return;}
  const rows=d.rounds.map(r=>'<tr'+(r.round===liveRound?' class="now"':'')+'><td>R'+r.round+'</td>'+
    (r.rate==null?'<td class="few">not enough yet</td>':'<td>'+pct0(r.rate)+pm(wilsonHalf(r.passed,r.games))+'</td>')+
    '<td>'+(r.reach==null?'—':pct0(r.reach)+(r.round>1?pm(reachHalf(d.rounds,r.round)):''))+'</td>'+
    '<td>'+(r.rate==null?r.games+' of '+d.minimum:r.games)+'</td></tr>').join('');
  const all8=d.all8!=null?reachHalf(d.rounds,9):null;
  box.innerHTML='<table class="needTable"><caption>Your real odds · your own picks, from your ladder book</caption>'+
    '<thead><tr><th>Board</th><th>Clears</th><th>Reach</th><th>From</th></tr></thead><tbody>'+rows+'</tbody></table>'+
    (d.all8!=null?'<small>All eight: '+pct0(d.all8)+(all8!=null?' ±'+Math.round(100*all8):'')+'</small>':'')+
    '<small>Clears: rounds you cleared of those played to a result. Reach: chance of getting to that board from R1. ±: the 95% range from that many rounds. From: rounds counted; a rate shows from '+d.minimum+'. '+
    (d.left_out?d.left_out+(d.left_out===1?' round has':' rounds have')+' no result read and '+(d.left_out===1?'is':'are')+' left out, so a rate can run a little high. ':'')+
    'Display only: no badge or ★ changes.</small>';
}
// Edge estimates (1.14.5): what the test runs say about profit, for players
// deciding how to play. Off at first, under ⋯, and shown under the cards so it
// never moves the strip or the list. Display only: no number, badge, ★, need
// or tip changes. Every pick in both tests was Lens's top badge (R1: the top
// two), in free play, with every game played to the end but one night game
// cashed at 2x. Counts: every decided round known (edge audit B, S1): the night
// of Dec 19–20 from audits/high-low-test (book rows, the 7 rounds seen on screen
// only, and each round before a decided one counted passed) and the Dec 20 day
// from audits/1144-test-runs-2 (end screens). Back per $1 for the R4 rule is the
// R1–R4 clear rates multiplied, × 5.5, worked out here from the counts; low uses
// only the games whose R1 board was saved (6 night games had none and went 14
// for 16 on R2–R4, rewind-economics audit 2). The 95% ranges, the chances and
// the rest are from lens-1.14.5/scripts/edge/edge_numbers.py (Beta per round,
// 200,000 draws, both counts) and the audits it cites; audited for 1.14.5.
const EDGE={
  cash:5.5,
  tests:[
    {name:'Night',games:254,clears:[[201,254],[130,201],[83,128],[52,83]],low:[[195,248],[124,195],[78,122],[48,78]],range:'81–141%',above:'68–82%'},
    {name:'Day',games:207,clears:[[155,207],[94,154],[58,94],[32,58]],range:'60–113%',above:'13%'},
    {name:'Both',games:461,clears:[[356,461],[224,355],[141,222],[84,141]],low:[[350,455],[218,349],[136,216],[80,136]],range:'79–121%',above:'38–52%'}
  ]
};
function edgeBack(clears){return EDGE.cash*clears.reduce((a,[w,n])=>a*w/n,1);}
function edgeSpan(t){
  const hi=Math.round(100*edgeBack(t.clears)),lo=t.low?Math.round(100*edgeBack(t.low)):hi;
  return (lo===hi?hi:Math.min(lo,hi)+'–'+Math.max(lo,hi))+'%';
}
// Your own runs: the same rule at your own R1–R4 rates, from Your real odds
// (the reach of R5, × 5.5), once each of R1–R4 has a rate.
function edgeMine(){
  const d=real.data;
  if(!d)return 'Your own runs: '+(real.error?esc(real.error):'reading the ladder book…');
  const r5=d.rounds.find(r=>r.round===5);
  if(r5?.reach==null)return 'Your own runs: shows here once your ladder book has '+d.minimum+' rounds played to a result at each of R1–R4 (Odds shows your rates).';
  const half=reachHalf(d.rounds,5);
  return 'Your own runs: the same rule at your own R1–R4 rates would give back '+pct0(EDGE.cash*r5.reach)+(half!=null?' ±'+Math.round(100*EDGE.cash*half):'')+' (rough: from your ladder book).';
}
function showEdge(){
  const box=$('liveEdge');
  box.hidden=!view.edge;
  if(box.hidden)return;
  const rows=EDGE.tests.map((t,i)=>'<tr'+(i===EDGE.tests.length-1?' class="now"':'')+'><td>'+t.name+'</td><td>'+edgeSpan(t)+'</td><td>'+t.range+'</td><td>'+t.above+'</td></tr>').join('');
  box.innerHTML='<p class="edgeLead"><b>If you play:</b> take the ★ (on R1 the top two) and cash out after R4, at 5.5x. So far that about breaks even, not proven, and about 4 runs in 5 lose the entry.</p>'+
    '<table class="needTable"><caption>Is there an edge? · cash out after R4, Lens’s top pick every round, free play. '+EDGE.tests.map(t=>t.name+' '+t.games+' games').join(', ')+' (night of Dec 19–20, Dec 20 by day).</caption>'+
    '<thead><tr><th>Test</th><th>Back per $1</th><th>95% range</th><th>Edge chance</th></tr></thead><tbody>'+rows+'</tbody></table>'+
    '<small>Edge chance: how likely the long-run return is over $1. The night test picked this rule; the day test, the only check since, gave back '+edgeSpan(EDGE.tests[1])+'. Cashing after R3 or R5 came out about the same (98–102%); 20x or more gave back about 50–90%.</small>'+
    '<small>R2–R4 picks need to clear about 62%; they cleared 62% (63–64% at night, 60% by day). After R1 the ★ cleared 60% against 64% shown. Lens’s cash-out needs still use the night’s rates (about 64%) until the long test.</small>'+
    '<small>At $5 a run: about $0 a run on average (95%: <span class="nb">−$1.07</span> to <span class="nb">+$1.03</span>); a losing streak of 16 in a row is normal over 100 runs. An average card gave back 63–85% (night test): a loss at every rung.</small>'+
    '<small>Bet size: Kelly (the stake that grows a bankroll fastest) is about 0% on both tests; on the night alone 1.8–3.2% a run, and a quarter of that is the usual safer choice.</small>'+
    '<small>'+edgeMine()+'</small>'+
    '<small>Settling it takes thousands more games played to the end. Rewind’s rules ban bots and automated play and let Chalkboard limit entries or void winnings. Display only: no badge, ★ or tip changes.</small>';
}
showEdge();
function mineLine(c){
  const p=picks.map?.get(c.pid+'/'+c.era);
  const text=!picks.map?(picks.error?'You: unavailable':'You: …'):!p?.picked?'You: —':
    'You: '+p.picked+(p.picked===1?' pick':' picks')+' · '+p.passed+'✓ '+p.failed+'✗'+(p.open?' '+p.open+' open':'');
  const title=picks.error||(p?.picked?'You picked '+c.name+' ('+C.eraLabel(c.era)+') '+p.picked+(p.picked===1?' time':' times')+': '+p.passed+' cleared, '+p.failed+' missed'+(p.open?', '+p.open+' not settled':'')+'. ':'You never picked '+c.name+' ('+C.eraLabel(c.era)+'). ')+
    'From the ladder book since Lens 1.14.2, any hints. Display only.';
  return '<small class="mine" title="'+esc(title)+'">'+esc(text)+'</small>';
}
// Click a live card (or Enter on it) and its badge blinks on the game, so the
// eye finds it there (1.14.3). Only a card read on this frame; Lens checks
// again that its marks are on screen. Display only: nothing else changes.
function findOnGame(row){
  const i=+row?.dataset.slot,c=liveCards[i]?.card;
  if(paused||!c||!recent.has(liveID(c)))return;
  bridge?.postMessage({action:'flashCard',card:{name:c.name,pace:c.pace,defense:c.defense,minutes:c.minutes,era:c.era,pid:c.pid??null,ppg:c.ppg??null}});
  row.classList.remove('found');void row.offsetWidth;row.classList.add('found');
}
// On press, not click: a frame that changes the list between press and
// release would otherwise lose the click.
$('liveRows').addEventListener?.('pointerdown',e=>{
  if(e.button>0||e.target.closest('button,a,input,select,summary,details'))return;
  findOnGame(e.target.closest('.liveRow'));
});
$('liveRows').addEventListener?.('keydown',e=>{
  if((e.key==='Enter'||e.key===' ')&&e.target.classList?.contains('liveRow')){e.preventDefault();findOnGame(e.target);}
});
// In Live the runs button sits in the top bar beside ⋯ (1.14.3); on Home it
// goes back between Live overlay and Preview.
const summaryHome=[$('summary').parentElement,$('summary').nextElementSibling];
function placeRuns(live){
  // The overlay status goes under the top bar in Live, never above it: the top
  // bar (with ⋯ and Stop) must stay in the first 36 points, above Lens's cover.
  const s=$('summary'),list=$('liveList');
  if(s?.parentElement&&list?.insertBefore){
    if(live&&s.parentElement!==list)list.insertBefore(s,$('liveBody'));
    else if(!live&&s.parentElement===list)summaryHome[0].insertBefore(s,summaryHome[1]);
  }
  const b=$('liveRuns'),home=live?$('liveTop'):$('liveTools'),before=live?$('liveMore'):$('preview');
  if(!b?.parentElement||!home?.insertBefore||b.parentElement===home)return;
  home.insertBefore(b,before);
  window.fitRuns?.();
}
// The ⋯ menu: review, payouts, text size and How it works.
function showMenu(open){
  // Just under the top bar.
  const top=$('liveTop');
  if(open&&top?.offsetHeight)$('liveMenu').style?.setProperty('top',(top.offsetTop+top.offsetHeight+2)+'px');
  $('liveMenu').hidden=!open;
  $('liveMore').setAttribute('aria-expanded',String(open));
}
$('liveMore').onclick=()=>{menuState();showMenu($('liveMenu').hidden);};
$('liveHow').onclick=()=>{showMenu(false);how();};
$('liveDatabase').onclick=()=>{showMenu(false);bridge?.postMessage({action:'database'});};
// Stop overlay and Hide controls keep their buttons (and ids) for Home; in Live
// they are menu items (1.14.3). Record opens the ladder book's own sheet.
$('liveStop').onclick=()=>{showMenu(false);$('attach').onclick();};
$('liveHide').onclick=()=>{showMenu(false);$('preview').onclick();};
$('liveRecordMenu').onclick=()=>{showMenu(false);$('liveRecord')?.onclick?.();};
function menuState(){
  const b=$('liveRecordMenu'),logged=(window.Book?.status()||'').match(/^(?:board saved · )?(picks logged|\d+ of \d+ picks logged)/);
  b.disabled=$('liveBook').hidden||!$('liveRecord')?.onclick;
  // The footer is quiet once a board is saved, so the menu answers "did it log?"
  b.textContent=!b.disabled&&logged?logged[1][0].toUpperCase()+logged[1].slice(1)+' · edit…':'Record picks…';
}
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('liveMenu').hidden){showMenu(false);e.preventDefault?.();}});
window.addEventListener('mousedown',e=>{
  if($('liveMenu').hidden||!e.target?.closest||e.target.closest('#liveMenu,#liveMore'))return;
  showMenu(false);
});
// Text size for the cards, the strip and the Board view, remembered. The top
// bar keeps its size, so the 36-point strip Lens leaves uncovered while a
// frame clears still holds only the round, the status and controls.
const textKey='chalk.lens.textsize',sizes=[.85,.92,1,1.1,1.2,1.3,1.4],textDefault=3; // 110% (1.14.3)
let textAt=textDefault;
try{const v=Number(window.localStorage.getItem(textKey));if(sizes.includes(v))textAt=sizes.indexOf(v);}catch{}
function showText(){
  document.documentElement?.style?.setProperty('--text',String(sizes[textAt]));
  $('textSize').textContent=Math.round(100*sizes[textAt])+'%';
  $('textSmaller').disabled=textAt===0;
  $('textBigger').disabled=textAt===sizes.length-1;
}
function textSize(step){
  const next=step===0?textDefault:Math.max(0,Math.min(sizes.length-1,textAt+step));
  if(next===textAt)return;
  textAt=next;
  try{window.localStorage.setItem(textKey,String(sizes[textAt]));}catch{}
  showText();
}
$('textSmaller').onclick=()=>textSize(-1);
$('textBigger').onclick=()=>textSize(1);
window.addEventListener('keydown',e=>{
  if(!e.metaKey||e.altKey||e.ctrlKey)return;
  const step={'=':1,'+':1,'-':-1,'_':-1,'0':0}[e.key];
  if(step===undefined)return;
  e.preventDefault?.();
  textSize(step);
});
showText();
window.overlayEnded=(notice='',needsAccess=false,choose=false)=>{
  const fromEst=$('liveEst').checked;
  $('liveEst').checked=false;
  const review=reviewing && !paused && reviewable().length ? {cards:reviewable().map(r=>r.card),line:liveLine,group:liveGroup,picks:livePicks,context:{round:liveRound,changed:$('livePlan').value!=='guide'}} : null;
  reviewing=false;
  showMenu(false);
  clearLive();
  window.Book?.interrupted();
  $('liveList').hidden=true;placeRuns(false);
  $('captureTools').hidden=false;
  if(choose)canCapture=false;
  const manual=canChoose && !canCapture;
  mode=manual?'choose':'idle';
  $('choose').hidden=!canChoose || manual;
  $('area').textContent=canCapture?'Capture area  ⌘R':'Area shortcut';
  $('scan').title=canCapture?'Capture another area of this round (⌘R)':shortcutHint;
  $('scan').lastChild.textContent=canCapture?'Capture area':'Area shortcut';
  $('summary').textContent=canCapture?idleSummary:manual?'One snapshot · ⌃⇧⌘4, drag, then Paste. Live overlay follows a window you choose.':'Use ⌃⇧⌘4, drag, then Paste. Automatic window access is unavailable.';
  $('summary').classList.remove('active');
  $('attach').textContent=manual?'Live overlay · Choose window…':'Live overlay';
  $('preview').textContent='Preview';
  $('notice').textContent=notice || ($('sample').value==='rs'?'':'Review only · '+C.samples[$('sample').value]);
  $('access').hidden=!needsAccess;
  $('autoHint').hidden=needsAccess || !!$('notice').textContent;
  for(const id of ['homeHistory','attach','preview','dashboard','pasteHome','area','database'])$(id).disabled=false;
  if(review){
    reviewedGroup=review.group;
    snapshot();$('sample').value='rs';$('sort').value=fromEst?'estimate':'slot';showBoard(review);details(true);
    message('Snapshot from live view. Verify names, years, line and hints.',false,true);
    loadHistory();
  }
};
function sessionControls(text,choosing){
  if(!choosing&&mode!=='live'){loadPicks();loadReal();}
  $('captureTools').hidden=true;
  mode=choosing?'picking':'live';
  $('liveList').hidden=choosing;placeRuns(!choosing);
  window.fitRuns?.();
  if(!choosing && !liveCards.length && !liveRound)clearLive();
  if(/Waiting|Reading|Starting text|Scroll to read/.test(text)){
    pauseLive();
    if(/Waiting for a readable/.test(text))recent.clear();
  }
  if(!choosing && /^(Waiting for a visible|Found Chalkboard|Connecting to)/.test(text)){clearLive();window.Book?.interrupted();}
  $('choose').hidden=true;
  $('summary').textContent=text;
  $('summary').classList.toggle('active',text.startsWith('Connected'));
  // The live list says the same as "Connected · 10 rates over 22.5", so that line steps aside.
  $('summary').classList.toggle('routine',/^Connected · \d+ rates? over /.test(text));
  // Waiting and reading are normal states: dim, not the warning orange.
  $('summary').classList.toggle('calm',/^Connected · (Waiting for |Reading Chalkboard|Results · waiting)/.test(text));
  $('notice').textContent='Live · '+C.samples.rs;
  $('access').hidden=true;
  $('autoHint').hidden=false;
  $('attach').disabled=false;
  $('attach').textContent=choosing?'Cancel':'Stop overlay';
  $('preview').textContent=choosing?'Preview':'Hide controls';
  $('preview').disabled=choosing;
  $('dashboard').disabled=true;$('homeHistory').disabled=true;
}
window.choosingWindow=()=>sessionControls('Waiting for macOS to share the Chalkboard window…',true);
window.overlayStatus=text=>sessionControls(text,false);
for(const action of ['attach','preview','choose'])$(action).onclick=()=>{
  if(mode==='live' || mode==='picking'){
    bridge.postMessage({action:action==='attach'?'stopOverlay':'hideControls'});
    return;
  }
  const command=action==='attach' && mode==='choose'?'choose':action;
  $('captureTools').hidden=true;
  $('access').hidden=true;
  $('autoHint').hidden=false;
  $('choose').hidden=true;
  $('notice').textContent=action==='preview'?'Reading a sample board…':'Finding Chalkboard…';
  for(const id of ['homeHistory','attach','preview','dashboard','pasteHome','area','database'])$(id).disabled=true;
  bridge.postMessage({action:command,sample:'rs'});
};
function details(open){
  historyMode(false);
  document.body.classList.toggle('launching',!open);
  bridge.postMessage({action:'details',value:open});
  if(!open){setOffer();window.overlayEnded();}
  else render();
}
$('dashboard').onclick=()=>details(true);
$('return').onclick=()=>details(false);
