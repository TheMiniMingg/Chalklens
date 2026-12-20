'use strict';
// This is a disposable view. Lens owns the list even if WebKit is reloaded.
(()=>{
  if(!bridge)return;
  const buttons=['homeRuns','liveRuns','boardRuns'].map($);
  const names={unknown:'Unknown',lost:'Lost',cashed:'Cashed out'};
  // earlier: the other launches' results, from the record file Lens keeps.
  let snapshot,canLink=false,editing=false,waiting=false,earlier={won:0,lost:0,since:null,saved:true},resetting=false,viewing=false;
  const outcome=row=>row.outcome==='cashed'&&row.round===8?'Won all 8':names[row.outcome];
  function tally(){
    const counted=snapshot.rows.filter(r=>!r.excluded);
    const mine={won:counted.filter(r=>r.outcome==='cashed').length,lost:counted.filter(r=>r.outcome==='lost').length,
      open:snapshot.rows.filter(r=>r.outcome==='unknown').length};
    const won=mine.won+(earlier.won||0),lost=mine.lost+(earlier.lost||0);
    // A record with both wins and losses never rounds to 0% or 100%.
    const rate=won+lost?Math.round(100*won/(won+lost)):null;
    return {mine,won,lost,rate:won&&lost?Math.min(99,Math.max(1,rate)):rate};
  }
  const plural=(n,one,many)=>n+' '+(n===1?one:many);
  function record(){
    const t=tally(),start=earlier.since?new Date(earlier.since):null;
    const since=start?start.toLocaleDateString(undefined,{month:'short',day:'numeric',
      ...(start.getFullYear()===new Date().getFullYear()?{}:{year:'numeric'})}):'';
    return '<section class="runRecord" aria-label="Win rate">'+
      '<p class="recordHead"><b id="recordRate">'+(t.rate==null?'–':t.rate+'%')+'</b> win rate</p>'+
      '<p class="recordCounts"><span class="won">'+t.won+' won or cashed out</span> · <span class="lost">'+t.lost+' lost</span></p>'+
      '<p>'+(since?'All launches since '+esc(since)+'. ':'All launches. ')+'This launch: '+t.mine.won+' won · '+t.mine.lost+' lost'+
      (t.mine.open?' · '+plural(t.mine.open,'run open','runs open')+', not counted until it has a result':'')+'.</p>'+
      (earlier.saved===false?'<p class="runNotice">Lens could not save the record on this Mac. This launch still counts until you quit.</p>':'')+
      // While confirming, Keep takes the spot "Reset record…" had (the row runs
      // right to left), so a second click or Enter lands on Keep.
      '<div class="runActions'+(resetting?' confirming':'')+'">'+(resetting?'<button class="link" id="keepRecord">Keep</button>':'')+
      '<button class="link danger" id="resetRecord">'+(resetting?'Reset to 0 won · 0 lost':'Reset record…')+'</button></div></section>';
  }
  // The button text, plus the W/L counts that panel.css and fit() drop
  // when the window is too narrow to keep the live controls on one line.
  function label(){
    const t=tally(),count=snapshot.rows.length,review=snapshot.mode==='review';
    if(t.rate==null)return {text:'Runs '+count+(review?' · Check':snapshot.pending?' · R1?':''),counts:''};
    return {text:'WR '+t.rate+'%'+(review?' · Check':''),counts:review?'':' · '+t.won+'W '+t.lost+'L'};
  }
  function fit(){
    for(const b of buttons){
      const counts=b.querySelector?.('.wl');
      if(!counts||!b.getClientRects?.().length)continue;
      counts.hidden=false;
      // The button itself, the row it sits in (Live: Stop overlay, Runs, Hide controls)
      // or a button beside it squeezed until its own text overflows.
      const row=b.parentElement,over=e=>e.scrollWidth>e.clientWidth+1;
      if(over(b)||row&&(over(row)||[...(row.children||[])].some(over)))counts.hidden=true;
    }
  }
  window.fitRuns=()=>snapshot&&fit();
  window.addEventListener?.('resize',window.fitRuns);
  const visible=()=>sheet.open && !!$('runLog');

  function summary(row,tracking=false){
    const round=row.round?'R'+row.round:'Round unknown';
    const basis={offer:' offered',played:' played',cleared:' cleared',result:'',manual:''}[row.basis];
    const notes=[tracking?'Following live':'',row.partial?'Partial':'',row.confirmed?'Confirmed':'',
      row.won!=null?'Game summary '+row.won+' of 8 won':'',row.excluded?'Before reset':'',
      row.lastRound?'Last '+row.lastBasis+' R'+row.lastRound:''].filter(Boolean);
    return '<strong>'+round+basis+'</strong> · '+outcome(row)+
      (notes.length?'<small>'+esc(notes.join(' · '))+'</small>':'');
  }
  function command(op,index,fields={}){
    if(waiting)return;
    waiting=true;
    bridge.postMessage({action:'runs',op,index,revision:snapshot.revision,...fields});
  }
  function list(note=''){
    editing=false;
    const {rows,mode,reason,pending}=snapshot;
    const count=rows.length;
    let reading='';
    if(pending){
      reading='<section class="runReading"><p>Not counted · '+(mode==='ready'?'Confirm once played':'Latest reading')+'</p>'+
        summary(pending)+'<div class="runActions"><button id="countRun" class="secondary">Count as new</button>'+
        (canLink?'<button id="linkRun" class="secondary">Same as Run '+count+'</button>':'')+'</div></section>';
    }
    const items=rows.map((row,i)=>'<li><div><b>Run '+(i+1)+'</b> · '+summary(row,i===count-1&&mode==='tracking')+
      '</div><button class="secondary" id="runEdit'+i+'" aria-label="Edit Run '+(i+1)+'">Edit</button></li>').join('');
    $('runLog').innerHTML=record()+'<p>The list clears when you quit Lens. The win rate keeps every launch. Evaluation History stays separate.</p>'+
      '<div class="runActions"><button id="playerLog" class="secondary">Picks by player</button></div>'+
      '<div class="runActions"><b class="flex" role="status">'+count+(count===1?' run':' runs')+' this launch</b>'+
      '<button id="addRun" class="primary">Add run</button></div>'+
      '<p class="runNotice" role="status">'+esc(note)+'</p>'+
      (reason?'<p class="runNotice">'+esc(reason)+'</p>':'')+reading+
      (mode==='review'?'<button class="link" id="skipReading">Skip and wait for R1</button>'+
        '<p>Skip leaves this reading'+(rows.at(-1)?.outcome==='unknown'?' and the open run':'')+' out of the count. Add a run by hand if you played it.</p>':'')+
      '<ol aria-label="Runs this launch">'+items+'</ol>'+
      '<p>Live tracks visible rounds. Offered means the board was shown. On the game\'s summary, Cashed Out is a cash-out and Game Over is a loss, whatever payout is read. A MISSED pick card is a loss in that round, also when no Game Over is read. Use Edit for missed results.</p>';
    $('addRun').onclick=()=>edit(-1);
    $('playerLog').onclick=players;
    $('resetRecord').onclick=()=>{
      if(!resetting){
        const width=$('resetRecord').offsetWidth;
        resetting=true;list();
        if(width)$('keepRecord').style.minWidth=width+'px';
        $('keepRecord').focus();
        return;
      }
      resetting=false;
      command('reset',-1);
    };
    if(resetting)$('keepRecord').onclick=()=>{resetting=false;list();$('resetRecord').focus();};
    if(mode==='review')$('skipReading').onclick=()=>command('skip',-1);
    rows.forEach((_,i)=>{$('runEdit'+i).onclick=()=>edit(i);});
    if(pending){
      $('countRun').onclick=()=>command('new',-1);
      if(canLink)$('linkRun').onclick=()=>command('link',count-1);
    }
  }
  // Your picks by player and 5-year era, hints left out, from the ladder book:
  // how often each was on a board you played, picked, passed and failed, and
  // how you broke ties for the top badge.
  // The same era label as everywhere else ("2010–2015"; UI audit S3).
  const era=y=>y+'–'+(y+5);
  const share=(a,b)=>b?a+' of '+b:'none yet';
  function playerView(r){
    const back='<div class="runActions"><button id="backRuns" class="secondary">Back to runs</button></div>';
    if(r.error)return '<p class="runNotice">'+esc(r.error)+'</p>'+back;
    const picked=r.players.filter(p=>p.picked),others=r.players.filter(p=>!p.picked);
    const t=r.tie_breaks||{};
    let html='<p><b>Picks by player</b> · each player and 5-year era, hints left out. From '+
      plural(r.rungs,'round','rounds')+' with picks saved (Lens 1.14.2 on).</p>';
    if(!picked.length)return html+'<p>No picks saved yet. Lens saves them from the pick card, See who won and the Game Over ladder.</p>'+back;
    // Five columns, so it fits the sheet at 334 px (UI audit S3): cleared of the picks with a result, and the rate.
    html+='<table class="playerLog"><thead><tr><th>Player</th><th>Picked</th><th title="Picks that cleared, of those with a result">Cleared</th>'+
      '<th title="Rounds this player was on a board you played">Boards</th><th title="Not picked, and cleared (See who won)">Passed over, cleared</th></tr></thead><tbody>'+
      picked.map(p=>{const done=p.passed+p.failed;
        return '<tr><td>'+esc(p.name)+' <small>'+era(p.era)+'</small></td><td>'+p.picked+'</td><td>'+(done?p.passed+' of '+done+' · '+Math.round(100*p.passed/done)+'%':'–')+
          '</td><td>'+p.boards+'</td><td>'+p.skipped_cleared+'</td></tr>';}).join('')+
      '</tbody></table>';
    if(others.length){
      const cleared=others.reduce((n,p)=>n+p.skipped_cleared,0);
      html+='<p>'+plural(others.length,'other player was','other players were')+' on your boards but never picked'+
        (cleared?'; they cleared '+plural(cleared,'time','times')+' when you passed them over':'')+'.</p>';
    }
    html+='<p><b>Ties at the top badge</b> · '+plural(t.boards||0,'board','boards')+' where two or more cards shared the top Typical. '+
      (t.boards?'You took the starred card '+share(t.star,t.star_shown)+', the higher H '+share(t.higher_h,t.h_differs)+
        ', the higher PPG '+share(t.higher_ppg,t.ppg_differs)+
        (t.cushion_differs?', the card usually further over the line '+share(t.higher_cushion,t.cushion_differs):'')+
        ' and the card further left '+share(t.left,t.boards)+
        '. Those picks passed '+t.passed+' and failed '+t.failed+'.':'')+
      (r.below_top?' '+plural(r.below_top,'pick was','picks were')+' below the top badge.':'')+'</p>';
    const recent=(r.ties||[]).filter(e=>e.tied).slice(-8).reverse();
    if(recent.length)html+='<ol class="ties" aria-label="Recent ties">'+recent.map(e=>'<li><div><b>R'+e.round+'</b> · tied at '+e.top+'%<small>'+
      e.cards.filter(c=>c.typical===e.top).map(c=>(c.picked?'<b>':'')+esc(c.name)+' '+era(c.era)+(c.star?' ★':'')+
        ' · H '+(c.h??'–')+' · '+(c.ppg??'–')+' PPG'+(c.cushion==null?'':' · '+(c.cushion>0?'+':'')+c.cushion+' vs line')+
        ' · slot '+c.slot+(c.result?' · '+c.result:'')+(c.picked?'</b>':'')).join('<br>')+
      '</small></div></li>').join('')+'</ol>';
    return html+back;
  }
  function players(){
    viewing=true;resetting=false;
    if($('sheetTitle'))$('sheetTitle').textContent='Picks by player';
    $('runLog').innerHTML='<p role="status">Reading the ladder book…</p>';
    const ask=window.Book?.players?.()??Promise.resolve({error:'The ladder book is off.'});
    ask.then(reply=>{
      if(!viewing||!visible())return;
      $('runLog').innerHTML=playerView(reply||{error:'No reply from the ladder book.'});
      $('backRuns').onclick=()=>{viewing=false;if($('sheetTitle'))$('sheetTitle').textContent='Runs and win rate';list();$('playerLog').focus();};
      $('backRuns').focus();
    });
  }
  function edit(index){
    editing=true;
    resetting=false;
    const adding=index<0, row=snapshot.rows[index];
    const number=adding?snapshot.rows.length+1:index+1;
    const latest=adding||index===snapshot.rows.length-1;
    const options=Array.from({length:8},(_,i)=>'<option value="'+(i+1)+'">R'+(i+1)+'</option>').join('');
    $('runLog').innerHTML='<p><b>'+(adding?'Add':'Edit')+' Run '+number+'</b> · Record only what you know.</p>'+
      '<div class="runActions"><label>Round reached<select id="runRound"><option value="0">Unknown</option>'+options+'</select></label>'+
      '<label>Outcome<select id="runOutcome"><option value="unknown">Unknown</option><option value="lost">Lost</option>'+
      '<option value="cashed">Cashed out</option></select></label></div>'+
      '<label id="followLabel"><input id="runFollow" type="checkbox"> Follow this run on live updates</label>'+
      '<p>Use the round lost or the rung cashed out. A later offer alone does not confirm either. Saving only changes this list.</p>'+
      '<div class="runActions"><button class="primary" id="saveRun">Save</button><button class="secondary" id="cancelRun">Cancel</button>'+
      (adding?'':'<button class="link danger" id="removeRun">Remove…</button>')+'</div>';
    // Never pre-fill a payout or a loss with a merely offered round.
    $('runRound').value=String(row?.basis==='offer'?0:row?.round||0);
    $('runOutcome').value=row?.outcome||'unknown';
    $('runFollow').checked=false;
    const update=()=>{
      $('followLabel').hidden=!latest||$('runOutcome').value!=='unknown';
      if($('followLabel').hidden)$('runFollow').checked=false;
    };
    $('runOutcome').onchange=update;
    update();
    $('saveRun').onclick=()=>command(adding?'add':'edit',index,{
      round:Number($('runRound').value),outcome:$('runOutcome').value,follow:$('runFollow').checked});
    $('cancelRun').onclick=()=>{list();$(adding?'addRun':'runEdit'+index).focus();};
    if(!adding)$('removeRun').onclick=()=>{
      $('removeRun').textContent='Remove Run '+number;
      $('removeRun').onclick=()=>command('remove',index);
    };
    $('runRound').focus();
  }
  for(const b of buttons)b.onclick=()=>{
    resetting=viewing=false;
    startSheet('Runs and win rate','<div id="runLog"></div>');
    list();
  };
  window.sessionRuns=(next,link,accepted,saved)=>{
    if(accepted!=null)waiting=resetting=false;
    if(snapshot && next.revision<snapshot.revision)return;
    snapshot=next;
    canLink=link;
    if(saved)earlier=saved;
    const t=tally();
    for(const b of buttons){
      b.disabled=false;
      const {text,counts}=label();
      b.innerHTML=esc(text)+(counts?'<span class="wl">'+esc(counts)+'</span>':'');
      b.toggleAttribute('data-check',next.mode==='review');
      b.setAttribute('aria-label',plural(next.rows.length,'run','runs')+' this launch'+
        (t.rate==null?'':', win rate '+t.rate+' percent, '+t.won+' won or cashed out, '+t.lost+' lost')+
        (next.mode==='review'?', check needed':'')+(next.pending?', uncounted reading':''));
      b.setAttribute('aria-haspopup','dialog');
    }
    fit();
    if(!visible()||viewing)return;
    const active=document.activeElement?.id;
    const note=accepted===false||editing&&accepted==null?'Live log changed. Check it and try your edit again.':'';
    list(note);
    if(active && active!=='close')($(active)||$('addRun')).focus({preventScroll:true});
  };
})();
