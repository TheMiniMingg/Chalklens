'use strict';
const $=id=>document.getElementById(id);
const C=Chalk, data=C.prepare(JSON.parse($('data').textContent)), {roster,boards}=data;
const bridge=window.webkit?.messageHandlers?.lens;
// The standalone page has only the embedded roster. In the Mac app,
// additional names are searchable but hold no games until a card is loaded.
const directory=bridge?[...roster,...data.candidates]:roster;
let pendingHistory=[];
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct=x=>Number.isFinite(x) ? (100*x).toFixed(1)+'%' : '—';
const num=x=>Number.isFinite(x) ? x.toFixed(1) : '—';
const ratio=x=>x.over+' / '+x.n;
const extreme=x=>x?.n>0 && (x.over===0 || x.over===x.n);
const historical=x=>extreme(x)?(x.over?'100% hist.':'0% hist.'):pct(x?.rate);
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
let compact=true;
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
function showBoard(board,id='') {
  cards=board.cards.map(c=>({...c})); line=board.line; example=id;
  $('board').value=id; $('line').value=line??''; $('scroller').scrollTop=0; message(); render();
}
function snapshot(){last={cards:cards.slice(),line,example};}
function setMyBoard() {example='';$('board').value='';}
function reset() {
  snapshot();showBoard({cards:[],line:null});message('Ready for a new board.',false,true);
}
$('reset').onclick=reset;
$('board').onchange=e=>{
  if (!example) myBoard={cards:cards.slice(),line};
  const id=e.target.value;
  showBoard(id?boards[id]:myBoard,id);
};
$('sample').onchange=$('sort').onchange=()=>{render();$('scroller').scrollTop=0;};
$('line').oninput=()=>{
  const raw=$('line').value.trim().replace(',','.');
  line=/^\d+(\.\d*)?$/.test(raw) && C.validLine(Number(raw)) ? Number(raw) : null;
  render();
};
$('line').onkeydown=e=>{if(e.key==='Enter')e.target.blur();};
for(const [id,change] of [['plus',.5],['minus',-.5]]) $(id).onclick=()=>{
  if(line==null){$('line').focus();return;}
  line=Math.max(0,Math.min(100,Math.round((line+change)*100)/100));
  $('line').value=line;render();
};
function evaluate(card) {return C.analyze(roster,card,line,$('sample').value);}
function render() {
  $('line').classList.toggle('long',$('line').value.length>4);
  const invalid=line==null && $('line').value!=='';
  $('line').setAttribute('aria-invalid',String(invalid));
  $('line').title=invalid?'Use a whole or half point from 0 to 100':'Points to beat';
  const order=$('sort').value;
  const items=cards.map((card,i)=>{
    const result=evaluate(card),x=result.exact;
    const value=({rate:x?.rate,n:x?.n,slot:-i})[order]??-100;
    return {card,i,result,value};
  }).sort((a,b)=>b.value-a.value);
  $('add').disabled=!example && cards.length>=10;
  const pending=items.filter(x=>x.result.error).length;
  $('sampleNote').textContent=$('sample').value==='rs'?'':C.samples[$('sample').value];
  $('count').innerHTML=(example?'<b class="exampleFlag">Example '+esc(example)+'</b> · ':'')+
    '<b>'+cards.length+' / 10</b>'+(compact?'':' cards')+(invalid?' · <span class="gold">Whole or half points</span>':pending?' · <span class="gold">'+pending+' unresolved</span>':line!=null?' · '+(Math.floor(line)+1)+'+ pts':' · enter a line');
  if(!cards.length){
    $('rows').innerHTML='<div class="empty">'+icon('scan')+'<h2>See matched clear rates</h2><p>'+
      (bridge?'Capture the line and cards or paste a screenshot. Scroll and capture more of the same round. Start a new board between rounds.':'Paste one card per line or add a player and select the three hints.')+
      '</p><button id="manual" class="secondary">Add a player</button><button class="link" id="example">View a recorded board</button></div>';
    $('manual').onclick=()=>edit();$('example').onclick=()=>{$('board').value='1';$('board').onchange({target:$('board')});};
    return;
  }
  if(compact){
    $('rows').innerHTML=items.map(({card:c,i,result:r})=>{
      const n=r.exact?.n, small=n>0 && n<10;
      const label=r.error || historical(r.exact);
      const tooltip=[c.name,C.eraLabel(c.era),[c.pace,c.defense,c.minutes].map(k=>k||'?').join(' / '),
        n?ratio(r.exact)+' cleared':'',label].filter(Boolean).join(' · ');
      return '<button class="quickCard" data-index="'+i+'" title="'+esc(tooltip)+'">'+
        '<span class="quickName">'+esc(c.name)+'</span>'+
        (small?'<span class="dot" aria-label="Under ten matches"></span>':'')+
        (n?'<small class="matchedCount">'+ratio(r.exact)+'</small>':'')+
        '<span class="quickValue'+(r.error || small || extreme(r.exact)?' gold':'')+'">'+esc(label)+'</span></button>';
    }).join('');
  } else $('rows').innerHTML='<div class="grid head"><span>#</span><span>Player · Era</span><span title="All games in the chosen era and sample">Overall</span><span title="Games matching all three hints">Matched</span></div>'+
    items.map(({card:c,i,result:r})=>{
      const x=r.exact, small=x?.n>0 && x.n<10;
      const hints=[c.pace,c.defense,c.minutes].map(k=>esc(k||'?')).join('<span class="sep">/</span>');
      const ppg=c.ppg==null?'':'<span class="ppg">'+num(c.ppg)+' PPG &nbsp;·</span>';
      return '<button class="grid card" data-index="'+i+'" title="'+esc(c.name)+' · '+C.eraLabel(c.era)+' · '+[c.pace,c.defense,c.minutes].map(k=>esc(k||'?')).join(' / ')+' · Pace / Defense / Minutes">'+
        '<span class="slot">'+(i+1)+'</span><span class="player"><span class="titleline"><span class="name">'+esc(c.name)+'</span><span class="years">'+C.eraLabel(c.era)+'</span></span>'+
        '<span class="meta">'+ppg+hints+'</span></span>'+
        (!x?'<span class="error">'+esc(r.error)+'</span>':
          '<span class="numeric"><strong>'+pct(r.base.rate)+'</strong><small>'+ratio(r.base)+'</small></span>'+
          '<span class="numeric rate'+(small||extreme(x)?' gold':'')+'"><strong>'+pct(x.rate)+'</strong><small>'+(x.n?ratio(x):'No match')+'</small></span>')+
        '<span class="chev">'+icon('next',13)+'</span></button>';
    }).join('');
  for(const row of $('rows').querySelectorAll('button')) row.onclick=()=>{
    const i=Number(row.dataset.index);
    if (evaluate(cards[i]).games) detail(i); else edit(i);
  };
}
function distribution(games) {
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
function detail(index,scoring=false) {
  const c=cards[index],r=evaluate(c),x=r.exact;
  const stat=(label,value,caption)=>'<section><div class="caps">'+label+'</div><strong>'+value+'</strong><small>'+caption+'</small></section>';
  const ranges=C.ranges(c,data.thresholds[c.era]);
  const steps=[['Era',r.base.n,'All in sample'],['Minutes',r.minutes.n,ranges.minutes],
               ['Pace',r.withPace,ranges.pace],['Opp. DRtg',x.n,ranges.defense]];
  const path=steps.map(([label,n,cut])=>'<div><span>'+label+'</span><b>'+n+'</b><small>'+esc(cut)+'</small></div>').join('');
  const opponents=C.opponents(r.games);
  const mismatch=c.ppg!=null && [r.player.ppg,r.player.sixPPG].every(v=>num(v)!==num(c.ppg));
  const seasons=[...new Set(r.games.map(g=>g.end))].sort();
  startSheet(c.name,
    '<div class="flexrow detailmeta"><b>'+C.eraLabel(c.era)+'</b> · '+esc(C.samples[$('sample').value])+'<span class="flex"></span><button id="edit" class="link">Edit card</button></div>'+
    '<p class="detailmeta">'+ (c.ppg==null?'':num(c.ppg)+' card PPG · ')+num(r.player.ppg)+' regular-season PPG</p>'+
    (mismatch?'<div class="warning">Check the name, years and PPG. The card average differs from both the full regular season and the 6+ minute sample.</div>':'')+
    '<div class="resultline">'+Object.entries({Pace:c.pace,Defense:c.defense,Minutes:c.minutes}).map(([k,v])=>'<span class="badge">'+k+' <b>'+esc(v)+'</b></span>').join('')+'</div>'+
    '<div class="stats">'+stat('History',pct(x.rate),ratio(x)+' over')+stat('Overall',pct(r.base.rate),ratio(r.base)+' over')+stat('Line',line,(Math.floor(line)+1)+'+ points')+'</div>'+
    (!x.n?'<div class="warning">No games match all three hints. No rate is shown.</div>':
      extreme(x)?'<div class="warning">'+(x.over?'All':'None of the')+' '+x.n+' historical matches cleared. The next result can differ. Pace and defense may exclude the actual game.</div>':
      x.n<10?'<div class="warning">Only '+x.n+' matching games. One score can move this rate sharply.</div>':'')+
    '<p class="caption">History uses all three hints. Overall ignores them. All three matched on 184 of 279 reveals. Draw odds are unknown.</p>'+
    (x.n?'<p class="caption">Matched mean '+num(x.mean)+' points · Sample SD '+num(C.spread(r.games))+' points</p>':'')+
    '<details class="math"><summary>Check a revealed game</summary>'+
      '<label class="flexrow">Game date <input type="date" id="gameDate"></label>'+
      '<p id="dateResult" role="status">Enter the date shown after the reveal to check each filter.</p></details>'+
    '<details class="math"><summary>How we count</summary><p>Each game counts once. Points must exceed '+line+'. Ties stay in the denominator. We treat the era as seasons ending '+(c.era+1)+' through '+(c.era+5)+'. PPG is a cross-check only. Pace estimates possessions per 48 minutes, adjusted for overtime. Defense divides season points allowed by estimated possessions and scales to 100. Cutoffs include the lower boundary. The eligible pool and draw weights are unknown.</p></details>'+
    '<div class="sectionTabs"><button id="gamesTab" aria-pressed="true">Matching games · '+x.n+'</button>'+
    (x.n?'<button id="scoringTab" aria-pressed="false">Scoring</button>':'')+'</div>'+
    '<section id="candidates"><div class="funnel">'+path+'</div>'+
    '<p class="caption">Without the defense filter, '+ratio(r.paceSample)+' cleared ('+pct(r.paceSample.rate)+'). With only the minutes filter, '+ratio(r.minutes)+' cleared ('+pct(r.minutes.rate)+').</p>'+
    (x.n?'<h3>Opponents <span class="muted">· '+opponents.length+'</span></h3>'+
      '<div id="opponents">'+opponents.slice(0,4).map(({opp,n})=>
        '<button data-opp="'+esc(opp)+'" aria-pressed="false" title="'+n+' of '+x.n+' matching games">'+esc(opp)+' <b>'+n+'</b></button>').join('')+'</div>'+
      '<div class="flexrow filters"><select id="opp" aria-label="Opponent"><option value="">All opponents</option>'+
      opponents.map(({opp,n})=>'<option value="'+esc(opp)+'">'+esc(opp)+' · '+n+'</option>').join('')+'</select>'+
      '<select id="season" aria-label="Season"><option value="">All seasons</option>'+
      seasons.map(y=>'<option value="'+y+'">'+(y-1)+'–'+String(y).slice(-2)+'</option>').join('')+'</select></div>'+
      '<div id="log"></div>':'')+'</section>'+
    (x.n?'<section id="scoring" hidden><div class="legend"><span><b class="teal">'+x.over+' over</b> · '+x.under+' under · '+x.push+' tied</span><span>'+num(x.mean)+' PPG · SD '+num(C.spread(r.games))+'</span></div>'+
      distribution(r.games)+'<p class="caption">Points in all '+x.n+' matching games. Teal marks scores over '+line+'. SD is the sample standard deviation in points.</p>'+
      '<h3>Game by game</h3><p class="caption">Oldest to newest. Select a bar for the date and score.</p><div id="timeline"></div><p id="gameTip" role="status"></p></section>':''));
  // Step through resolved cards in the order the user sees, preserving the selected tab.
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
      detail(next,$('scoring') && !$('scoring').hidden);
      $(direction===1?'nextCard':'backCard')?.focus({preventScroll:true});
    }
    $('backCard').onclick=()=>move(-1);
    $('nextCard').onclick=()=>move(1);
    sheet.onkeydown=e=>{
      if (e.target.matches('input,select,textarea') || e.metaKey || e.altKey || e.ctrlKey) return;
      if(e.key==='ArrowLeft' || e.key==='ArrowRight'){
        e.preventDefault(); move(e.key==='ArrowLeft'?-1:1);
      }
    };
  }
  $('edit').onclick=()=>edit(index);
  $('gameDate').onchange=()=>{
    const date=$('gameDate').value;
    const found=C.checkDate(r.player,c,date,$('sample').value);
    if(!found){
      $('dateResult').textContent=date?'No appearance found on this date in this player’s era. Check the date and years.':'Enter the revealed game date.';
      return;
    }
    const {game:g,excluded}=found;
    const time=Math.floor(g.secs/60)+':'+String(g.secs%60).padStart(2,'0');
    const rows=[['Pace',g.paceValue,g.pace,c.pace],['Opp. DRtg',g.drtg.toFixed(3),g.defense,c.defense],
                ['Minutes',time,g.minutes,c.minutes]];
    $('dateResult').innerHTML='<b>'+esc(g.team+(g.site==='H'?' vs ':' @ ')+g.opp)+' · '+g.points+' points · '+
      (g.points>line?'cleared':'did not clear')+'</b><br>'+
      (excluded.length?'Excluded by '+excluded.join(', '):'Included in matched history')+
      rows.map(([label,value,actual,wanted])=>'<br><span class="'+(actual===wanted?'teal':'gold')+'">'+
        esc(label+' '+value+' · '+actual+(actual===wanted?' ✓':' · card '+wanted))+'</span>').join('');
  };
  if(!x.n)return;
  function tab(showScoring){
    $('gamesTab').setAttribute('aria-pressed',String(!showScoring));
    $('scoringTab').setAttribute('aria-pressed',String(showScoring));
    $('candidates').hidden=showScoring;
    $('scoring').hidden=!showScoring;
  }
  $('gamesTab').onclick=()=>tab(false);
  $('scoringTab').onclick=()=>tab(true);
  if(scoring)tab(true);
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
      (m.n?'<table><thead><tr><th>Date</th><th>Matchup</th><th>Pace</th><th>DRtg</th><th>Min</th><th>Pts</th></tr></thead><tbody>'+
      subset.map(g=>'<tr><td>'+g.date+(g.phase==='PO'?' PO':'')+'</td><td>'+esc(matchup(g))+'</td><td>'+num(g.paceValue)+'</td><td>'+num(g.drtg)+'</td><td>'+Math.floor(g.secs/60)+':'+String(g.secs%60).padStart(2,'0')+'</td><td><b class="'+(g.points>line?'teal':'')+'">'+g.points+'</b></td></tr>').join('')+'</tbody></table>':
      '<p>No games match these filters.</p>');
    if($('clearFilters'))$('clearFilters').onclick=()=>{$('opp').value=$('season').value='';log();};
  }
  for(const b of shortcuts)b.onclick=()=>{$('opp').value=$('opp').value===b.dataset.opp?'':b.dataset.opp;log();};
  $('opp').onchange=$('season').onchange=log;log();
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
  if(prior)$('remove').onclick=()=>{snapshot();cards.splice(i,1);setMyBoard();sheet.close();render();message('Card removed.',false,true);};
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
    if(replaceExample)cards=[];
    setMyBoard();line=target;$('line').value=line;
    if(adding)cards.push(draft);else cards[i]=draft;
    sheet.close();render();message(adding?'Card added.':'Card updated.',false,true);loadHistory();
  };
  if(adding)$('search').focus();
}
function how() {
  startSheet('How it works',
    (bridge?'<h3>Capture one board</h3><p>Use Capture area or press Control + Shift + Command + 4, drag around the cards and line, then click Paste. Open saved images with ⌘O. Scroll and repeat for the same round. Choose New board before the next round.</p><p>Live overlay follows the shared Chalkboard window. Scroll and pause to collect cards. Each frame needs a line and complete cards. A missing or doubtful average is marked Check PPG. It does not affect the rate. Live uses all regular-season games. The sample filter applies only in review. An unreadable round limits the list to this frame. Reset between boards if the line and round repeat. It never clicks, selects players, records video or saves rounds.</p>':'')+
    '<h3>Matched rate</h3><p>Count games strictly over the line and divide by all games matching the player, era, pace, opponent defense and minutes. Ties stay in the denominator. All regular-season appearances are included by default. Overall ignores the three hints. Orange flags fewer than 10 matches or all or no clears. A dash means no rate.</p>'+
    '<h3>What the hints mean</h3><p>We interpret 2015–2020 as the 2015–16 through 2019–20 seasons. Pace uses estimated possessions per 48 minutes. Defense uses the opponent’s regular-season defensive rating. Med defense maps to Avg. Minutes are actual playing time. PPG is context only.</p>'+
    '<div class="warning">The app’s eligible games and draw weights are unknown. Of 279 revealed cards, minutes agreed on 279, pace on 203, reconstructed defense on 255 and all three on 184. The board guarantees winners. Historical frequencies can differ from draw odds.</div>'+
    '<p>'+new Set(roster.map(p=>p.id)).size+' loaded players across '+roster.length+' eras. Select a card to see cutoffs, counts, games and scores. Details changes the sample. The research sample removes known exits and zero clocks.</p>');
}
function receive(input, freshCapture=false) {
  if(sheet.open) return;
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
    showBoard({cards:result.cards,line:target});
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
  else if(different || merged.conflicts || (merged.overflow && cards.length && !example)){
    startSheet('Start a new board?', '<p>'+(different?'The new line is '+input.line+' and the current line is '+line+'.':
      'The new cards conflict with this board or exceed ten players.')+' Keep this board, or start over with the new snapshot.</p>'+
      '<div class="flexrow endrow"><button id="stay" class="secondary">Keep current</button><button id="fresh" class="primary">Start new</button></div>');
    $('stay').onclick=()=>sheet.close();$('fresh').onclick=()=>{sheet.close();load(true);};
  }else load(false);
}
function pasteText(){
  startSheet('Paste card text','<p>Put the line first, then one player per row. Include both years, pace, defense and minutes.</p>'+
    '<textarea id="raw" placeholder="Line 17.5&#10;Shai Gilgeous-Alexander 2020–2025 Med Weak High"></textarea>'+
    '<div class="flexrow endrow"><button id="parse" class="primary">Read cards</button></div>');
  $('raw').focus();$('parse').onclick=()=>{const text=$('raw').value;sheet.close();receive(C.readText(text,roster));};
}
function loadHistory() {
  if(!bridge)return;
  pendingHistory=C.missingHistory(roster,directory,cards);
  if(!pendingHistory.length)return;
  busy(true);
  message('Checking '+pendingHistory.length+' player eras in the local archive…');
  bridge.postMessage({action:'history',value:pendingHistory});
}
function finishHistory(entries) {
  const valid=entries.filter(p=>pendingHistory.some(([pid,era])=>p.id===pid && p.era===era)
    && C.findPlayer(directory,p.name,p.era)?.id===p.id && Array.isArray(p.games) && p.games.length);
  roster.push(...C.prepare({roster:valid}).roster);
  pendingHistory=[];
  render();
  const missing=cards.filter(c=>!C.findPlayer(roster,c.name,c.era)).length;
  message(!valid.length?'Local history unavailable. Rebuild Lens from a full checkout.':
    'Loaded '+valid.length+' player eras.'+(missing?' '+missing+' untracked.':'')+' Verify years and hints.',
    !valid.length || !!missing,true);
}
function busy(on) {
  for (const id of ['area','pasteHome','attach','preview','choose','dashboard','scan','paste','add','open','help','method','view','return','sample','sort','board','line','plus','minus','reset']) $(id).disabled=on;
  $('rows').inert=on;
  if (!on) $('add').disabled=!example&&cards.length>=10;
}
let freshCapture=false;
function requestArea(){
  if(!bridge || sheet.open || $('scan').disabled || $('captureTools').hidden || !['idle','choose'].includes(mode))return;
  freshCapture=document.body.classList.contains('launching');
  busy(true);
  bridge.postMessage({action:'area'});
}
window.areaSelected=()=>{
  if(document.body.classList.contains('launching'))details(true);
};
function request(action,value=null) {
  if(!bridge || sheet.open || $('scan').disabled || document.body.classList.contains('launching'))return;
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
    message(payload.error,true);
    if(payload.screenAccess){
      const settings=document.createElement('button');
      settings.className='link';
      settings.textContent='Settings';
      settings.onclick=openSettings;
      $('message').insertBefore(settings,$('dismiss'));
    }
  }
  else if(payload.pages)receive(C.readBatch(payload.pages,directory),fresh);
  else if(payload.text)receive(C.readText(payload.text,directory),fresh);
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
  if(sheet.open || e.target.matches('input,textarea'))return;
  if(document.body.classList.contains('launching')){
    if(bridge && !$('captureTools').hidden){e.preventDefault();$('pasteHome').click();}
    return;
  }
  e.preventDefault();
  if($('scan').disabled)return;
  const value=e.clipboardData.getData('text/plain');
  if(bridge && (!value || e.clipboardData.files.length))request('paste');
  else receive(C.readText(value,directory));
});
window.addEventListener('dragover',e=>{e.preventDefault();if(bridge&&!sheet.open&&!document.body.classList.contains('launching'))$('drop').hidden=false;});
window.addEventListener('dragleave',e=>{if(!e.relatedTarget)$('drop').hidden=true;});
window.addEventListener('drop',e=>{
  e.preventDefault();$('drop').hidden=true;
  if(sheet.open || $('scan').disabled || document.body.classList.contains('launching'))return;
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
let liveCards=[], liveLine=null, liveRound=0, reviewing=false;
function clearLive(){
  liveCards=[];liveRound=0;liveLine=null;
  $('liveRows').innerHTML='';
  $('liveTitle').textContent='0 / 10 · Show the line and cards';
  $('reviewLive').disabled=true;
}
$('clearLive').onclick=()=>{
  clearLive();
  if(mode==='live')bridge.postMessage({action:'resetBoard'});
};
const reviewable=()=>liveCards.filter(r=>r.reason!=='Check hints');
$('reviewLive').onclick=()=>{
  if(mode!=='live'||$('reviewLive').disabled||!reviewable().length)return;
  reviewing=true;
  bridge.postMessage({action:'stopOverlay'});
};
window.liveFrame=(rows,round,reset)=>{
  if(mode!=='live'||reviewing)return;
  // Never bridge an unidentified frame, even when the next line is identical.
  if(reset || !round || round!==liveRound)clearLive();
  // Unknown labels (including payout text) never consume a slot. A
  // recognized card can legitimately have zero matches or missing history.
  const original=rows.length;
  rows=rows.filter(r=>r.card?.pid && C.findPlayer(directory,r.card.name,r.card.era)?.id===r.card.pid);
  const skipped=original-rows.length;
  if(reset || !rows.length){
    // Keep verified history in memory through a same-round scroll, but
    // never display or export old rates while the current read is invalid.
    $('liveRows').hidden=true;
    $('reviewLive').disabled=true;
    $('liveTitle').textContent=liveCards.length?
      'Last read · '+liveCards.length+' / 10 · >'+liveLine+' · paused':skipped?'Check name or years · no verified player':'Show the line, name, years and all hints';
    return;
  }
  const target=rows[0].line;
  if(!C.validLine(target)||rows.some(r=>r.line!==target)||(liveLine!=null && liveLine!==target)){
    $('liveRows').hidden=true;
    $('reviewLive').disabled=true;
    $('liveTitle').textContent='Line changed · last read >'+liveLine+' · check or reset';
    return;
  }
  const key=c=>c.era+'/'+(c.pid??C.norm(c.name));
  let overflow=false;
  liveLine=target;
  if(round)liveRound=round;
  for(const row of rows){
    const i=liveCards.findIndex(r=>key(r.card)===key(row.card));
    if(i<0){
      if(liveCards.length===10){overflow=true;continue;}
      liveCards.push(row);
    }
    else {
      const prior=liveCards[i].card;
      if(row.reason==='Check hints' || Object.keys(C.bands).some(k=>prior[k]!==row.card[k])){
        liveCards[i]={card:prior,line:target,n:0,reason:'Check hints'};
        continue;
      }
      const old=liveCards[i].card.ppg, next=row.card.ppg;
      const ppg=old!=null && next!=null && old!==next ? null : next??old;
      liveCards[i]={...row,card:{...row.card,ppg}};
    }
  }
  $('liveRows').hidden=false;
  $('reviewLive').disabled=!reviewable().length;
  const ready=liveCards.filter(r=>r.n>0).length;
  $('liveTitle').textContent=liveCards.length+' / 10 seen · >'+target+' · '+ready+' rated'+
    (overflow?' · check board':reviewable().length<liveCards.length?' · check hints':skipped?' · check name':liveRound?' · R'+liveRound:' · current frame only');
  $('liveRows').innerHTML=liveCards.map(({card:c,over,n,rate,reason})=>
    '<div class="liveRow"><div><b>'+esc(c.name)+'</b><small>'+C.eraLabel(c.era)+' · '+(c.ppg==null?'Check PPG':num(c.ppg)+' PPG')+' · '+
    [c.pace,c.defense,c.minutes].map(esc).join('/')+'</small></div>'+
    '<div class="'+(n<10||extreme({n,over})?'gold':'teal')+'"><b>'+(n?historical({n,over,rate}):esc(reason||'Check card'))+
    '</b><small>'+(n?over+'/'+n:'')+'</small></div></div>').join('');
};
window.overlayEnded=(notice='',needsAccess=false,choose=false)=>{
  const review=reviewing && reviewable().length ? {cards:reviewable().map(r=>r.card),line:liveLine} : null;
  reviewing=false;
  clearLive();
  $('liveList').hidden=true;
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
  for(const id of ['attach','preview','dashboard','pasteHome','area','database'])$(id).disabled=false;
  if(review){
    snapshot();$('sample').value='rs';showBoard(review);details(true);
    message('Snapshot from live view. Verify names, years, line and hints.',false,true);
    loadHistory();
  }
};
function sessionControls(text,choosing){
  $('captureTools').hidden=true;
  mode=choosing?'picking':'live';
  $('liveList').hidden=choosing;
  if(!choosing && !liveCards.length)clearLive();
  if(!choosing && /^(Waiting for a visible|Found Chalkboard|Connecting to)/.test(text))clearLive();
  $('choose').hidden=true;
  $('summary').textContent=text;
  $('summary').classList.toggle('active',text.startsWith('Connected'));
  $('notice').textContent='Live · '+C.samples.rs;
  $('access').hidden=true;
  $('autoHint').hidden=false;
  $('attach').disabled=false;
  $('attach').textContent=choosing?'Cancel':'Stop overlay';
  $('preview').textContent=choosing?'Preview':'Hide controls';
  $('preview').disabled=choosing;
  $('dashboard').disabled=true;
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
  for(const id of ['attach','preview','dashboard','pasteHome','area','database'])$(id).disabled=true;
  bridge.postMessage({action:command,sample:'rs'});
};
function details(open){
  document.body.classList.toggle('launching',!open);
  bridge.postMessage({action:'details',value:open});
  if(!open)window.overlayEnded();
  else render();
}
$('dashboard').onclick=()=>details(true);
$('return').onclick=()=>details(false);
showBoard(myBoard);
