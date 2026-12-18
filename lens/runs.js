'use strict';
// This is a disposable view. Lens owns the list even if WebKit is reloaded.
(()=>{
  if(!bridge)return;
  const buttons=['homeRuns','liveRuns','boardRuns'].map($);
  const names={unknown:'Unknown',lost:'Lost',cashed:'Cashed out'};
  let snapshot,canLink=false,editing=false,waiting=false;
  const visible=()=>sheet.open && !!$('runLog');

  function summary(row,tracking=false){
    const round=row.round?'R'+row.round:'Round unknown';
    const basis={offer:' offered',played:' played',cleared:' cleared',result:'',manual:''}[row.basis];
    const notes=[tracking?'Following live':'',row.partial?'Partial':'',row.confirmed?'Confirmed':'',
      row.lastRound?'Last '+row.lastBasis+' R'+row.lastRound:''].filter(Boolean);
    return '<strong>'+round+basis+'</strong> · '+names[row.outcome]+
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
    $('runLog').innerHTML='<p>Clears when you quit Lens. Evaluation History stays separate.</p>'+
      '<div class="runActions"><b class="flex" role="status">'+count+(count===1?' run':' runs')+' this launch</b>'+
      '<button id="addRun" class="primary">Add run</button></div>'+
      '<p class="runNotice" role="status">'+esc(note)+'</p>'+
      (reason?'<p class="runNotice">'+esc(reason)+'</p>':'')+reading+
      (mode==='review'?'<button class="link" id="skipReading">Skip and wait for R1</button>':'')+
      '<ol aria-label="Runs this launch">'+items+'</ol>'+
      '<p>Live tracks visible rounds. Offered means the board was shown. Only a clear result or your entry sets the outcome. Use Edit for missed results.</p>';
    $('addRun').onclick=()=>edit(-1);
    if(mode==='review')$('skipReading').onclick=()=>command('skip',-1);
    rows.forEach((_,i)=>{$('runEdit'+i).onclick=()=>edit(i);});
    if(pending){
      $('countRun').onclick=()=>command('new',-1);
      if(canLink)$('linkRun').onclick=()=>command('link',count-1);
    }
  }
  function edit(index){
    editing=true;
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
    startSheet('Session runs','<div id="runLog"></div>');
    list();
  };
  window.sessionRuns=(next,link,accepted)=>{
    if(accepted!=null)waiting=false;
    if(snapshot && next.revision<snapshot.revision)return;
    snapshot=next;
    canLink=link;
    for(const b of buttons){
      b.disabled=false;
      b.textContent='Runs '+next.rows.length+(next.mode==='review'?' · Check':next.pending?' · R1?':'');
      b.toggleAttribute('data-check',next.mode==='review');
      b.setAttribute('aria-label',b.textContent+' this launch'+(next.pending?', uncounted reading':''));
      b.setAttribute('aria-haspopup','dialog');
    }
    if(!visible())return;
    const active=document.activeElement?.id;
    const note=accepted===false||editing&&accepted==null?'Live log changed. Check it and try your edit again.':'';
    list(note);
    if(active && active!=='close')($(active)||$('addRun')).focus({preventScroll:true});
  };
})();
