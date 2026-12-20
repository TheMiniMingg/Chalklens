'use strict';
// Read-only presentation shared by the active board, snapshots and replays.
// Every function takes the line from that evaluation, never from the toolbar.
const archive=JSON.parse($('evaluations').textContent);
// In the app, History lives in files on the Mac (Journal.fileStorage): no
// WebKit 5 MB limit. The standalone page keeps using its browser storage.
const historyFiles=bridge&&window.lensHistory?.items?window.lensHistory:null;
function historyStorage(){
  if(!historyFiles)return window.localStorage;
  const store=Journal.fileStorage(historyFiles.items,value=>bridge.postMessage({action:'historyStore',...value}));
  // The first launch with files copies every board saved in WebKit storage.
  // The WebKit copy stays where it is.
  if(!historyFiles.imported){
    try{
      const old=window.localStorage;
      for(let i=0;i<old.length;i++){
        const key=old.key(i);
        if(key?.startsWith(Journal.prefix)&&store.getItem(key)===null)store.setItem(key,old.getItem(key));
      }
      bridge.postMessage({action:'historyStore',op:'imported'});
    }catch{} // tried again at the next launch
  }
  return store;
}
const journal=Journal.open(historyStorage);
// Lens opens History with the newest boards only. Every board stays saved.
if(historyFiles&&historyFiles.total>Object.keys(historyFiles.items).length){
  $('historyNote').hidden=false;
  $('historyNote').textContent='Showing your newest '+Object.keys(historyFiles.items).length.toLocaleString()+' of '+
    historyFiles.total.toLocaleString()+' saved boards. Every board stays saved on this Mac in Application Support › Chalk Lens › History.';
}
window.historyWriteFailed=key=>{journal.fail(key);storageStatus();};
const sampleRules={
  rs:'Regular-season games of 5+ minutes, the ones the cards average.',
  research:'Regular season with recorded time, excluding known injury and other exits.',
  six:'Regular season with at least 360 seconds played.',
  finishers:'Regular season with recorded time and a closing lineup or confirmed completion.',
  both:'All regular-season and playoff appearances.',
  po:'Playoffs only.'
};
const precise=v=>Number.isFinite(v)?String(v):'unavailable';
// Calculation inputs stay full precision. Only derived averages get this
// formatter. Keep reported card fields and archived readings as supplied.
const samplePPG=value=>Number.isFinite(value)?'≈ '+value.toFixed(2)+' PPG':'unavailable';
// Evaluations saved by earlier versions anchored Est on the card's or the era's
// PPG and had no W. They keep their own explanation.
const isOld=a=>!!a&&'useCard' in a;
const ppgInput=a=>a.useCard?precise(a.ppg)+' PPG':samplePPG(a.ppg);
const sampleName=b=>b.method===Journal.earlier&&b.sample==='rs'?'All regular season':C.samples[b.sample];
const decimals=v=>Number.isFinite(v)?v.toFixed(6):'—';
function shotCells(g,a,line){
  if(!g.shots)return '<td colspan="5" class="noBox">Box unavailable</td>';
  const [m,f,t,b,u,v]=g.shots;
  return [m+'/'+f,(m-t)+'/'+(f-b),t+'/'+b,u+'/'+v,
    a.rate==null?'—':decimals(C.shotTail(g.shots,a.shots,line))]
    .map((value,i)=>'<td data-label="'+['FG','2PT','3PT','FT','Shot tail'][i]+'">'+esc(value)+'</td>').join('');
}
function uncertainty(x,reported=false){
  const interval=Journal.wilson(x?.over,x?.n);
  return '<section class="precision"><h3>How uncertain is it?</h3>'+
    (interval?'<p><strong>'+pct(interval[0])+' – '+pct(interval[1])+'</strong> · 95% Wilson reference for H · n = '+x.n+'</p>'+
    '<p>Calculated here from '+(reported?'reported ':'')+x.over+'/'+x.n+'. Assumes independent games with a common rate. Shared seasons, imperfect hints and unknown eligibility can distort this range.</p>':
    '<p>H interval unavailable. No usable matched counts.</p>')+
    '<p>Est uncertainty and actual draw odds <b>unavailable</b>. No validated error model or known draw weights.</p></section>';
}
function calculation(c,r,line,sample,cut,date){
  const x=r.exact,a=r.assessment,w=r.weighted,old=isOld(a),ranges=C.ranges(c,cut);
  const steps=[['Sample',r.base.n,'In era'],['Minutes',r.minutes.n,ranges.minutes],
    ['Pace',r.withPace,ranges.pace],['Opp. DRtg',x.n,ranges.defense]];
  const path=steps.map(([label,n,limit])=>'<div><span>'+label+'</span><b>'+n+'</b><small>'+esc(limit)+'</small></div>').join('');
  const threshold=Math.floor(line)+.5;
  const pool=old?r.base:r.minutes;
  const limited=pool.n===1&&!date;
  const single=a.shots.covered===1&&!date;
  const anchorRule=!old?'The anchor is the mean of every '+esc(c.minutes)+' minutes game in the sample. The card PPG only checks the reading.':
    date?'Dated checks exclude card PPG.':!['rs','six'].includes(sample)?
    'This sample always uses its own mean.':
    'Card PPG must be at least 0, below 60 and within 1 point of the sample mean. Otherwise the sample mean is used.';
  const inputs='<section class="ppgInputs"><h4>PPG for the anchor</h4>'+
    '<dl><dt>'+(old?'Sample':'Same-minutes')+' mean · '+pool.n+(pool.n===1?' game':' games')+'</dt><dd>'+(limited?'hidden':samplePPG(pool.mean))+'</dd>'+
    (date?'':'<dt>Card</dt><dd>'+(Number.isFinite(c.ppg)?precise(c.ppg)+' PPG':'unavailable')+'</dd>')+
    (a.rate==null?'<dt>Anchor</dt><dd>Withheld</dd>':
      '<dt>Used by Est · '+(!old?'same minutes':a.useCard?'card':'sample')+'</dt><dd>'+ppgInput(a)+'</dd>')+
    '</dl><p>'+anchorRule+'</p><p>≈ means approximate. Scoring uses full precision.</p></section>';
  return '<details class="math derive"><summary>Show calculation and inputs</summary>'+
    '<p>Player '+esc(c.pid)+' · seasons ending '+(c.era+1)+'–'+(c.era+5)+'. '+esc(old&&sample==='rs'?'All regular-season appearances, including short appearances.':sampleRules[sample])+
    (date?' Only earlier completed seasons in this era.':' Full era, retrospective.')+'</p>'+
    '<div class="funnel">'+path+'</div>'+
    (!old&&c.era===2020?'<p><b>Opp Def: NBA.com rating (2020–25).</b> The opponent’s official season defensive rating, the one the cards follow in these years.</p>':'')+
    (!old&&c.era===2000&&C.trueMinutes?'<p><b>Minutes: true playing time.</b> Used for the 2000–05 games that were stored in whole minutes, where true time is within two minutes of the box score and moves the game to another band (three bigger fixes confirmed by a second source). Bigger gaps keep the box score.</p>':'')+
    '<p>Minutes use seconds ÷ 60. Pace estimates possessions per 48 minutes. Defense uses season points allowed per 100 '+(!old&&c.era===2020?'':'estimated ')+'possessions. Lower boundaries are inclusive. Hints are reconstructed and may differ from the card.</p>'+
    '<h4>H · observed clear rate</h4><p>One count per exact match. Points must exceed '+line+' ('+(Math.floor(line)+1)+'+). Ties stay in n.</p>'+
    '<p class="equation">'+(x.n?'H = '+ratio(x)+(tooFew(r.count)?' · small sample':' = '+pct(x.rate)):'H unavailable · no matches')+'</p>'+
    '<p>Without the defense filter, '+ratio(r.paceSample)+' cleared. With only the minutes filter, '+ratio(r.minutes)+' cleared. Overall ignores all hints.</p>'+
    (w?'<h4>W · weighted history</h4><p>H treats each hint as exact. The game’s own pace and defense figures differ a little from ours, so W counts every '+esc(c.minutes)+' minutes game by how likely it is to have printed these two hints: P(pace hint) × P(defense hint), normal errors with SD '+C.spreads.pace+' for pace and '+C.spreads.defense+' for defense. Minutes stay exact.</p>'+
      '<p class="equation">W = Σ(weight × cleared) / Σ(weight)'+(w.rate==null?'':' = '+pct(w.rate))+'</p>'+
      (w.rate==null?'<p class="gold">'+esc(w.reason)+' · W withheld</p>':'<p>The '+r.minutes.n+' games weigh as much as '+w.n.toFixed(1)+' full matches.'+(w.small?' <span class="gold">Under '+C.limits.weightedGames+' is a small sample.</span>':'')+'</p>'):'')+
    '<h4>Est · experimental blend</h4><p>Requires complete shooting for all matches, at least 3 games and 30 total field goal attempts'+(old?'':', and '+C.limits.estimateGames+' games of 5+ minutes in the era')+'. '+a.shots.covered+' / '+x.n+' boxes available · '+(single?'hidden':a.shots.fg.attempts??'unknown')+' FGA.</p>'+
    inputs+
    '<h4>S · shot model</h4><p>Pool makes ÷ attempts separately for twos (FG minus 3PT), threes and free throws. Zero attempts add no shots.</p>'+
    '<p>For each matched game, use its attempts at those rates. Sum the probabilities of all scores above '+line+' assuming independent shots. S is the mean of those clear probabilities, one per game.</p>'+
    '<h4>A · PPG anchor</h4><p>The logistic curve uses a fixed SD of 8 points. The threshold is floor(line) + 0.5.</p>'+
    '<p class="equation">A = 1 / (1 + exp(z))<br>z = ('+threshold+' − PPG) × π / (8 × √3)</p>'+
    '<h4>Experimental result</h4>'+
    '<p class="equation">Est = [n × (H + S) / 2 + 3 × A]<br>      / (n + 3)</p>'+
    (a.rate==null?'<p class="gold">'+esc(a.reason)+' · estimate withheld</p>':
      '<p class="equation">S = '+decimals(a.simulated)+' · A = '+decimals(a.anchor)+'<br>['+x.n+' × ('+decimals(x.rate)+' + '+decimals(a.simulated)+') / 2<br> + 3 × '+decimals(a.anchor)+'] / '+(x.n+3)+' = <b>'+pct(a.rate)+'</b></p>'+
      '<p>Intermediates shown rounded. Full precision is used for scoring.</p>')+
    '<p>Equal H/S weights, independent shots and three games of prior weight are heuristics. H and S share games. Validation was mixed. Neither is calibrated for a hidden draw.</p>'+
    (single?'<p>Single-game shot counts are behind Show games.</p>':assessmentView(a,date))+'</details>';
}
// round: of the board the card stands on, where Lens knows it.
function evaluationView(c,r,line,sample,cut,date='',round=0){
  const x=r.exact;
  if(!x)return '<p class="warning">'+esc(r.error)+' · H and Est unavailable</p>'+uncertainty(null);
  const stat=(label,value,caption)=>'<section><div class="caps">'+label+'</div><strong>'+value+'</strong><small>'+caption+'</small></section>';
  const w=r.weighted,few=tooFew(r.count)&&x.n,small=smallNote(r.count);
  return '<div class="resultline">'+Object.entries({Pace:c.pace,Defense:c.defense,Minutes:c.minutes}).map(([k,v])=>'<span class="badge">'+k+' <b>'+esc(v)+'</b></span>').join('')+'</div>'+
    '<div class="stats'+(w?' four':'')+'">'+stat('H · history',few?ratio(x):pct(x.rate),(few?'<span class="gold">Small sample</span>':x.n?ratio(x)+' over':'No matches')+realisticRate(Realistic.rate(r.player,c,line,round),w))+
    (w?stat('W · weighted',pct(w.rate),(w.rate==null?esc(w.reason):'<span'+(w.small?' class="gold"':'')+'>'+w.n.toFixed(1)+' games</span>')):'')+
    stat('Est',pct(r.assessment.rate),r.assessment.rate==null?esc(r.assessment.reason):'Experimental')+stat('Line',line,(Math.floor(line)+1)+'+ points')+'</div>'+
    '<p class="caption">Overall '+(few?'':pct(r.base.rate)+' · ')+ratio(r.base)+' over. '+(date?'Dated reconstruction.':'Retrospective. Draw odds unknown.')+'</p>'+
    (small?'<p class="gold caption">'+small+' of 5+ minutes '+(date?'before that season.':'in this era.')+(tooFew(r.count)?' Est and W need '+C.limits.estimateGames+'.':'')+'</p>':'')+
    (x.n&& (x.n<10||extreme(x))?'<p class="gold caption">'+(x.n<10?'Fewer than 10 matches. ':'')+(extreme(x)?'An extreme history does not guarantee the next result.':'')+'</p>':'')+
    calculation(c,r,line,sample,cut,date)+
    (x.n?'<section class="gameGate"><p class="caption">'+(date?'Only earlier completed seasons.':'Possible spoilers · any row could be the hidden game or a later game.')+'</p>'+
    '<button class="secondary" id="showGames" aria-controls="evidence" aria-expanded="false">Show games and scores ('+x.n+')</button><div id="evidence"></div></section>':'')+uncertainty(x)+sensitivityView(r,date,line);
}
function bindEvidence(c,r,line,date=''){
  if(!r.exact?.n)return;
  const button=$('showGames');
  const label=button.textContent;
  let open=false;
  button.onclick=()=>{
    open=!open;
    button.setAttribute('aria-expanded',String(open));
    button.textContent=open?'Hide games and scores':label;
    if(open)mountEvidence(c,r,line,date);
    else $('evidence').replaceChildren();
  };
}
function assessmentView(a,date){
  const {shots:s}=a;
  const splits=[['FG',s.fg],['2PT',s.two],['3PT',s.three],['FT',s.ft]].map(([label,v])=>
    '<section><div class="caps">'+label+'</div><strong>'+pct(v.rate)+'</strong><small>'+
    (v.attempts==null?'No data':!v.attempts?'No attempts':v.made+' / '+v.attempts+
      (v.small?'<br><span class="gold">Small sample</span>':''))+'</small></section>').join('');
  return '<details class="shooting"><summary>Matched shooting · experimental Est<strong>'+pct(a.rate)+'</strong></summary>'+
    '<p class="caption">Retrospective · experimental. '+(date?'Only completed seasons before the target season.':'The pool can include the hidden game and later games.')+' Draw odds are unknown.</p>'+
    (a.reason?'':a.small?'<p class="gold">Small sample · fewer than 10 matches or 30 attempts in a used shot type.</p>':'')+
    '<div class="stats">'+splits+'</div><p class="caption">hoopR NBA · '+s.covered+' / '+s.n+' games with box scores · '+
    a.matches+' exact matches'+(a.rate==null?'':' · '+ppgInput(a)+(!isOld(a)?' in same-minutes games':a.useCard?' from card':' from sample'))+
    (a.rate==null?'':' · '+pct(a.simulated)+' shot model · '+pct(a.anchor)+' PPG anchor')+'</p></details>';
}
function sensitivityView(r,date,line) {
  const pool=date?'Prior seasons only. The board still shows the full era.':
    'Full era. The hidden game and later games may be included.';
  if(!r.exact.n)return '<div class="warning">'+esc(r.error)+' · History unavailable. '+pool+'</div>';
  const s=C.seasonSensitivity(r.games,line);
  const span=s.seasons<2?'All matches come from one season.':
    'Omitting one of '+s.seasons+' seasons at a time gives <b>'+pct(s.low)+' – '+pct(s.high)+'</b>.';
  return '<p class="sensitivity">'+pool+' '+span+' One changed result shifts history by <b>'+
    num(100/r.exact.n)+' percentage points</b>. These are sensitivity checks only.</p>';
}
function mountEvidence(c,r,line,date){
  const x=r.exact,opponents=C.opponents(r.games);
  const seasons=[...new Set(r.games.map(g=>g.end))].sort();
  $('evidence').innerHTML=
    '<p class="caption">'+(date?'Earlier completed seasons only.':'Every row is a possible spoiler. The target and later games may be present.')+
    ' Filters change this list only. Shot tail is the clear probability for that row’s attempts at full-pool accuracy. A dash means it was not used.</p>'+
    (r.assessment.shots.covered===1&&!date?assessmentView(r.assessment,date):'')+
    '<p class="caption">Sample mean '+samplePPG(r.base.mean)+' · Matched mean '+samplePPG(x.mean)+' · Sample SD '+num(C.spread(r.games))+' points</p>'+
    '<div class="sectionTabs"><button id="gamesTab" aria-pressed="true">Matching games · '+x.n+'</button>'+
    (x.n?'<button id="scoringTab" aria-pressed="false">Scoring</button>':'')+'</div>'+
    '<section id="candidates">'+
    (x.n?'<h3>Opponents <span class="muted">· '+opponents.length+'</span></h3>'+
      '<div id="opponents">'+opponents.slice(0,4).map(({opp,n})=>
        '<button data-opp="'+esc(opp)+'" aria-pressed="false" title="'+n+' of '+x.n+' matching games">'+esc(opp)+' <b>'+n+'</b></button>').join('')+'</div>'+
      '<div class="flexrow filters"><select id="opp" aria-label="Opponent"><option value="">All opponents</option>'+
      opponents.map(({opp,n})=>'<option value="'+esc(opp)+'">'+esc(opp)+' · '+n+'</option>').join('')+'</select>'+
      '<select id="season" aria-label="Season"><option value="">All seasons</option>'+
      seasons.map(y=>'<option value="'+y+'">'+(y-1)+'–'+String(y).slice(-2)+'</option>').join('')+'</select></div>'+
      '<div id="log" role="region" aria-label="Matched games and shot inputs" tabindex="0"></div>':'')+'</section>'+
    (x.n?'<section id="scoring" hidden><div class="legend"><span><b class="teal">'+x.over+' over</b> · '+x.under+' under · '+x.push+' tied</span><span>'+samplePPG(x.mean)+' · SD '+num(C.spread(r.games))+'</span></div>'+
      distribution(r.games,line)+'<p class="caption">Points in all '+x.n+' matching games. Teal marks scores over '+line+'. SD is the sample standard deviation in points.</p>'+
      '<h3>Game by game</h3><p class="caption">Oldest to newest. Select a bar for the date and score.</p><div id="timeline"></div><p id="gameTip" role="status"></p></section>':'');
  if(!x.n)return;
  function tab(showScoring){
    $('gamesTab').setAttribute('aria-pressed',String(!showScoring));
    $('scoringTab').setAttribute('aria-pressed',String(showScoring));
    $('candidates').hidden=showScoring;
    $('scoring').hidden=!showScoring;
  }
  $('gamesTab').onclick=()=>tab(false);
  $('scoringTab').onclick=()=>tab(true);

  const games=r.games.slice().reverse(),max=Math.max(line,...games.map(g=>g.points),1);
  const matchup=g=>g.team+(g.site==='H'?' vs ':' @ ')+g.opp;
  $('timeline').innerHTML='<div class="threshold" style="bottom:'+pct(line/max)+'"></div>'+
    games.map((g,i)=>'<button aria-label="'+esc(g.date+' '+matchup(g)+' '+g.points+' pts')+'" data-game="'+i+'"><i class="'+
      (g.points>line?'over':'')+'" style="height:'+pct(g.points/max)+'"></i></button>').join('');
  let current;
  function focusGame(button){
    current?.removeAttribute('aria-pressed');
    current=button;
    current.setAttribute('aria-pressed','true');
    const g=games[button.dataset.game];
    $('gameTip').textContent=g.date+' · '+matchup(g)+' · '+g.points+' pts · '+(g.points>line?'over':g.points<line?'under':'tied')+' '+line;
  }
  for(const b of $('timeline').querySelectorAll('button'))b.onmouseenter=b.onfocus=b.onclick=()=>focusGame(b);
  focusGame($('timeline').lastElementChild);
  const shortcuts=$('opponents').querySelectorAll('button');
  function log(){
    const opp=$('opp').value,season=$('season').value;
    for(const b of shortcuts)b.setAttribute('aria-pressed',String(opp===b.dataset.opp));
    const subset=r.games.filter(g=>(!opp||g.opp===opp) && (!season||g.end===+season));
    const m=C.summary(subset,line);
    $('log').innerHTML='<div class="legend"><span>'+m.n+' of '+x.n+' games · '+pct(m.rate)+' over '+line+'</span>'+
      (opp||season?'<button class="link" id="clearFilters">Show all</button>':'')+'</div>'+
      (m.n?'<table><thead><tr><th>Date</th><th>Matchup</th><th>Pace</th><th>DRtg</th><th>Min</th><th>Pts</th><th>FG</th><th>2PT</th><th>3PT</th><th>FT</th><th>Shot tail</th></tr></thead><tbody>'+
      subset.map(g=>'<tr><td>'+esc(g.date)+' '+esc(g.phase)+'</td><td>'+esc(matchup(g))+'</td><td data-label="Pace">'+esc(g.paceValue)+'</td><td data-label="DRtg">'+esc(g.drtg)+'</td><td data-label="Min">'+Math.floor(g.secs/60)+':'+String(g.secs%60).padStart(2,'0')+'</td><td data-label="Pts"><b class="'+(g.points>line?'teal':'')+'">'+esc(g.points)+'</b></td>'+shotCells(g,r.assessment,line)+'</tr>').join('')+'</tbody></table>':
      '<p>No games match these filters.</p>');
    if($('clearFilters'))$('clearFilters').onclick=()=>{$('opp').value=$('season').value='';log();};
  }
  for(const b of shortcuts)b.onclick=()=>{$('opp').value=$('opp').value===b.dataset.opp?'':b.dataset.opp;log();};
  $('opp').onchange=$('season').onchange=log;log();
}

// A board retains its identity through scrolls and edits. A new board,
// reset, or a new live round always gets a fresh identity, even on the same line.
function newGroup(){
  return {run:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,9),revision:0};
}
const extraHistory=[];
window.lensArchive=entries=>{
  const fresh=entries.filter(p=>!C.findPlayer(extraHistory,p.name,p.era)&&
    C.findPlayer(directory,p.name,p.era)?.id===p.id&&p.games?.length);
  if(fresh.length)extraHistory.push(...C.prepare({...data,roster:fresh}).roster);
};
const savingKey='chalk.lens.autosave';
function storageStatus(){
  $('storageWarning').hidden=!journal.warning;
  $('storageWarning').textContent=journal.warning;
  $('savedState').textContent=journal.warning?'Check storage':!$('autoSave').checked?'Saving off':
    example?'Example · unsaved':currentGroup.revision?'Saved · v'+currentGroup.revision:'Local autosave';
}
try{$('autoSave').checked=window.localStorage.getItem(savingKey)!=='off';}
catch{$('autoSave').checked=true;}
$('autoSave').onchange=()=>{
  storageStatus();
  try{window.localStorage.setItem(savingKey,$('autoSave').checked?'on':'off');}
  catch{$('storageWarning').hidden=false;$('storageWarning').textContent='Preference changed for this session only.';}
};
function recordBoard(group,kind,items,line,sample,round=null,live=null){
  if(!$('autoSave').checked||!C.validLine(line)||!items.length)return;
  const signature=JSON.stringify([line,sample,items.map(Journal.cardOf),
    live?.map(r=>[r.n,r.over,r.rate,r.estimate,r.reason]),kind]);
  if(group.signature===signature)return;
  const offers=items.map((card,i)=>{
    const source=live&&!C.findPlayer(roster,card.name,card.era)?extraHistory:roster;
    return Journal.capture(card,C.analyze(source,card,line,sample),data.thresholds[card.era],live?.[i]);
  });
  const revision=group.revision+1;
  const saved=journal.add({id:group.run+'-'+revision,run:group.run,revision,kind,source:'Local',
    line,sample,round,time:Date.now(),offers,version:'1.14.3',data:archive.data,model:archive.model,
    archive:archive.archive});
  if(saved){
    group.signature=signature;group.revision=revision;selectedBoard=null;
    const prior=journal.records.find(b=>b.run===group.run&&b.revision===revision-1);
    if(!saved.temporary&&Journal.supersedes(saved,prior))journal.remove(prior,saved);
  }
  storageStatus();
}
function remember(){
  if(!example&&!pendingHistory.length)recordBoard(currentGroup,'Board',cards,line,$('sample').value);
}
function rememberLive(){
  if(liveCards.length&&reviewable().length)
    recordBoard(liveGroup,'Live',liveCards.map(r=>r.card),liveLine,'rs',liveRound||null,liveCards);
}
let filteredBoards=[],selectedBoard;
const historyOpen=()=>!$('past').hidden;
// Only a bookmark crosses the bridge. The immutable archive stays in the
// bundle and local records are reopened by ID. Never retain a reveal.
function historyBookmark(){
  const b=selectedBoard;
  return {scope:$('scope').value,board:!b?'':b.source==='Local'?'local:'+b.id:'archive:'+archive.boards.indexOf(b)};
}
window.restorePanel=(bookmark,keepPinned)=>{
  pinned=keepPinned;
  $('pin').setAttribute('aria-pressed',String(pinned));
  if(!bookmark)return;
  const {scope,board}=bookmark;
  $('scope').value=scope;
  selectedBoard=board.startsWith('local:')?journal.records.find(b=>'local:'+b.id===board):
    archive.boards.find((_,i)=>'archive:'+i===board);
  document.body.classList.remove('launching');
  historyMode(true);
  if(board&&historyBookmark().board!==board){
    $('storageWarning').hidden=false;
    $('storageWarning').textContent='Previous board unavailable. Check the selected board. '+journal.warning;
  }
};
window.panelHasContent=()=>{
  if(!document.body)return false;
  const classes=document.body.classList;
  const root=classes.contains('launching')?$('launcher'):classes.contains('browsing')?$('past'):$('views');
  return !!(root?.getClientRects().length && root.innerText.trim());
};
function historyMode(on){
  if(!on&&historyOpen())bridge?.postMessage({action:'bookmark'});
  document.body.classList.toggle('browsing',on);
  $('past').hidden=!on;
  $('activeView').setAttribute('aria-pressed',String(!on));
  $('pastView').setAttribute('aria-pressed',String(on));
  if(on){storageStatus();filterBoards(selectedBoard);}
}
$('activeView').onclick=()=>historyMode(false);
$('pastView').onclick=()=>historyMode(true);
$('homeHistory').onclick=()=>{details(true);historyMode(true);};
const sourceNote={
  S35:'Simulated Free · manually reported Lens 1.11.2 offers. Timing unverified.',
  P01:'Preliminary · mixed versions. First round reread with 1.11.2. Timing unverified.',
  Series:'Earlier series · reported labels and rates. Card inputs and version unavailable.',
  V11:'V11 · archived card inputs and approximate readings where recorded. Timing unverified.'
};
function boardLabel(b){
  const local=b.source==='Local';
  const name=local?b.kind+' '+new Date(b.time).toLocaleString([],{
    month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'})+' v'+b.revision:
    b.source+(b.offers[0].label?' · '+b.offers[0].label.replace('Free 1.9.1 build 10, ','').replace(' no-value test',''):b.run===b.source?'':' · '+b.run.replace('live-20261215-','Live ').replace('free-manual-','Free '));
  return name+(b.round?' · R'+b.round:'')+' · >'+b.line;
}
function filterBoards(previous){
  const scope=$('scope').value,query=C.norm($('searchHistory').value);
  filteredBoards=[...journal.records,...archive.boards].filter(b=>
    (!scope||scope===b.source)&&(!query||C.norm(boardLabel(b)).includes(query)||C.norm(b.run).includes(query)||
      b.offers.some(o=>C.norm(o.name).includes(query))));
  $('pastBoard').innerHTML=filteredBoards.map((b,i)=>'<option value="'+i+'">'+esc(boardLabel(b))+'</option>').join('');
  chooseBoard(Math.max(0,filteredBoards.indexOf(previous)));
}
function readings(o){
  if(o.result){
    if(o.live){
      return {x:o.live,h:pct(o.live.rate),est:pct(o.live.estimate),note:o.result.error};
    }
    const x=o.result.exact;
    return {x,h:x?.n&&tooFew(o.result.count)?ratio(x):pct(x?.rate),est:pct(o.result.assessment?.rate),note:o.result.error||o.result.assessment?.reason};
  }
  const x={over:o.over,n:o.n};
  return {x,h:o.display?o.display+'%':o.n?pct(o.over/o.n):'—',
    est:o.est&&o.est!=='NA'?o.est+'%':'—',note:o.note};
}
function chooseBoard(index){
  selectedBoard=filteredBoards[index];
  if(historyOpen())bridge?.postMessage({action:'bookmark',value:historyBookmark()});
  const b=selectedBoard;
  $('pastBoard').disabled=!b;
  $('pastBoard').value=String(index);
  $('older').disabled=index<=0;
  $('newer').disabled=index>=filteredBoards.length-1;
  $('deleteBoard').hidden=b?.source!=='Local';
  $('pastRows').scrollTop=0;
  if(!b){
    $('pastSummary').textContent='No boards found. Try another source or player.';
    $('pastRows').innerHTML='';
    return;
  }
  const note=b.source==='Local'?(b.temporary?'Session only':'Recorded locally')+' · '+sampleName(b)+(b.method===Journal.earlier?' · earlier method':'')+
    (b.kind==='Live'?' · live list':'')+' · '+b.run:sourceNote[b.source];
  $('pastSummary').innerHTML='<b>'+esc(b.offers.length)+' players · over '+esc(b.line)+'</b> · '+(index+1)+' of '+filteredBoards.length+' boards<br>'+
    (b.offers.length<10?'Partial board · ':'')+esc(note)+'<br>H = history · Est = experimental · — unavailable. '+(b.source==='Local'?'':'H % may be derived from counts. ')+'Draw odds unknown.';
  const query=C.norm($('searchHistory').value);
  $('pastRows').innerHTML='<div class="pastRow pastHead"><span>Player · era</span><span>H · clears/n</span><span>Est</span></div>'+
    b.offers.map((o,i)=>{
      const {x,h,est,note}=readings(o);
      const matched=query&&C.norm(o.name).includes(query);
      let count='—';
      if(x?.n)count=x.over+'/'+x.n;
      else if((x?.n===0&&!o.live)||/^zero /.test(note||''))count='0 games';
      else if(note==='2/2')count=note;
      else if(note?.startsWith('Name?'))count='Name?';
      return '<button class="pastRow'+(matched?' found':'')+'" data-offer="'+i+'"><span><b>'+esc(o.name)+'</b><small>'+
        esc(o.era?C.eraLabel(o.era):'Era unknown')+(note?' · See notes':'')+'</small></span><span class="'+
        (x?.n&&(x.n<10||extreme(x))?'gold':'')+'">'+esc(h)+'<small>'+esc(count)+'</small></span><span class="est">'+esc(est)+'</span></button>';
    }).join('');
  for(const button of $('pastRows').querySelectorAll('button'))button.onclick=()=>previousPlayer(b,Number(button.dataset.offer));
}
$('scope').onchange=$('searchHistory').oninput=()=>filterBoards();
$('pastBoard').onchange=()=>chooseBoard(Number($('pastBoard').value));
$('older').onclick=()=>chooseBoard(Number($('pastBoard').value)-1);
$('newer').onclick=()=>chooseBoard(Number($('pastBoard').value)+1);
$('deleteBoard').onclick=()=>{
  const b=selectedBoard;
  if(b?.source!=='Local')return;
  startSheet('Delete local snapshot?','<p>'+esc(boardLabel(b))+' · '+b.offers.length+' players. Other snapshots will remain.</p>'+
    '<button id="confirmRemove" class="secondary danger">Delete this snapshot</button>');
  $('confirmRemove').onclick=()=>{
    if(journal.remove(b)&&b.run===currentGroup.run&&b.revision===currentGroup.revision)currentGroup=newGroup();
    sheet.close();storageStatus();filterBoards();
  };
};
function previousPlayer(b,i){
  const o=b.offers[i],{x,h,est,note}=readings(o);
  const local=b.source==='Local',count=x?.n?x.over+'/'+x.n:'—';
  const context='<p class="detailmeta">'+esc(boardLabel(b))+' · '+esc(o.era?C.eraLabel(o.era):'Era unknown')+'</p>';
  const recorded='<div class="stats"><section><div class="caps">H · history</div><strong>'+esc(h)+'</strong><small>'+esc(count)+'</small></section>'+
    '<section><div class="caps">Est</div><strong>'+esc(est)+'</strong><small>Experimental</small></section>'+
    '<section><div class="caps">Line</div><strong>'+esc(b.line)+'</strong><small>Strict over</small></section></div>';
  let body=context;
  if(local){
    const r=Journal.readResult(o.result);
    body+='<p class="caption">'+esc(b.temporary?'Session only':'Local snapshot')+' · '+esc(sampleName(b))+' · Card PPG '+precise(o.ppg)+'</p>'+
      (b.method===Journal.earlier?'<p class="warning">Saved with an earlier odds method and shown as recorded. Scoring this board again can give other numbers.</p>':'')+
      (o.live?recorded+uncertainty(x,true)+'<p class="warning">'+esc(r.error)+' · original calculation unavailable.</p>':evaluationView(o,r,b.line,b.sample,r.cut))+
      '<details class="math provenance"><summary>Snapshot source</summary><p>'+esc(b.id)+' · Lens '+esc(b.version)+' · '+esc(b.method)+
      '</p><p>SHA-256<br>Model '+esc(b.model)+'<br>Data '+esc(b.data)+'<br>Archive '+esc(b.archive)+'</p></details>';
    startSheet(o.name,body);
    bindEvidence(o,r,b.line);
  }else{
    const original=[b.run,o.version?'Lens '+o.version:'Version unknown',o.ref,
      o.position?'Position '+o.position:o.order?'Log order '+o.order:'Position unknown',
      o.reading?.replaceAll('_',' '),o.logged?'Logged '+o.logged:''].filter(Boolean).join(' · ');
    body+='<div class="caps">'+(o.n||o.rawBadge||o.est?'Archived display':'Archived card · no rates saved')+'</div>'+recorded+
      '<p class="caption">'+esc(sourceNote[b.source])+' '+(o.display?'H percentage as logged.':o.n?'H percentage calculated from the reported fraction.':'Original H rate unavailable.')+
      (est==='—'?' No numeric Est recorded.':'')+'</p>'+
      (note&&note!==o.rawBadge?'<p class="warning">'+esc(note)+'</p>':'')+
      (o.rawBadge?'<p class="caption">Badge as reported · '+esc(o.rawBadge)+'</p>':'')+
      (o.badge||o.panel?'<p>Badge '+esc(o.badge||'—')+'% · Panel '+esc(o.panel||'—')+'%</p>':'')+
      '<p class="detailmeta">PPG '+precise(o.ppg)+' · Pace '+esc(o.pace||'—')+' · Defense '+esc(o.defense||'—')+' · Minutes '+esc(o.minutes||'—')+'</p>'+
      '<p class="caption">Original filter and calculation details unavailable.</p>';
    const footer='<p class="caption">'+esc(original)+'</p>'+
      (b.source==='V11'?'<p class="caption">Historical readings marked approximate. H interval unavailable. Est uncertainty and draw odds unavailable.</p>':uncertainty(x,true))+
      '<p class="caption">Full-era comparisons may include the target and later games.</p>';
    const player=C.findPlayer(directory,o.name,o.era);
    const eligible=player&&(!o.pid||o.pid===player.id)&&o.minutes&&o.defense&&o.pace;
    startSheet(o.name,body+(eligible?'<button class="secondary" id="reconstruct">Reconstruct calculation · regular season</button>':
      '<p class="gold">Reconstruction unavailable · missing inputs or no unique player in this roster.</p>')+footer+'<div id="comparison"></div>');
    if(eligible)$('reconstruct').onclick=()=>{
      const container=$('comparison');
      const compare=()=>{
        if($('comparison')!==container||!sheet.open)return;
        const replay=Journal.reconstruct(C,roster,o,b.line)||Journal.reconstruct(C,extraHistory,o,b.line);
        if(!replay||replay.card.pid!==player.id){container.textContent='Reconstruction unavailable for these inputs.';return;}
        const {card,result}=replay;
        const diff=(o.n&&(o.n!==result.exact.n||o.over!==result.exact.over))||
          (est!=='—'&&pct(result.assessment.rate)!==est);
        container.innerHTML='<h3>Reconstructed now · '+esc(card.name)+'</h3>'+
          '<p class="warning">Current model · regular-season games of 5+ minutes. '+
          (diff?'Values differ from the report.':'A match cannot confirm the original method.')+' Archived values are unchanged.</p>'+
          evaluationView(card,result,b.line,'rs',data.thresholds[card.era],'',b.round);
        bindEvidence(card,result,b.line);
        container.scrollIntoView({block:'start'});
      };
      $('reconstruct').hidden=true;
      if(!C.findPlayer(roster,o.name,o.era)&&!C.findPlayer(extraHistory,o.name,o.era)&&bridge){
        container.textContent='Loading local archive…';
        const token=newGroup().run;
        window.replayReady=(id,entries)=>{
          if(id!==token)return;
          window.lensArchive(entries);
          compare();
        };
        bridge.postMessage({action:'replay',token,value:[[player.id,player.era]]});
      }else compare();
    };
  }
  if(b.offers.length>1){
    const nav=document.createElement('nav');
    nav.className='paging';
    nav.innerHTML='<button class="icon" id="backCard" aria-label="Previous player">'+icon('next',15)+'</button>'+
      '<span>'+(i+1)+' / '+b.offers.length+'</span><button class="icon" id="nextCard" aria-label="Next player">'+icon('next',15)+'</button>';
    $('close').before(nav);
    const move=step=>previousPlayer(b,(i+step+b.offers.length)%b.offers.length);
    $('backCard').onclick=()=>move(-1);
    $('nextCard').onclick=()=>move(1);
    sheet.onkeydown=e=>{
      if(e.target.matches('select,input,textarea,#log')||e.metaKey||e.altKey||e.ctrlKey)return;
      if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();move(e.key==='ArrowLeft'?-1:1);}
    };
  }
}
$('past').hidden=true;
showBoard(myBoard);
