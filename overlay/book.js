'use strict';
// Ladder book. Every complete board (round, line, ten cards with hints) is
// recorded in a local SQLite book shared by all Lens builds, with the picks,
// the rung outcome and any cards known to have cleared or missed. When the
// same board appears again, the list flags the known answer.
// SOLVED needs an exact match: same round, line, players, eras, hints, card
// order and every PPG, with the answer taken from a run that read that same
// board. A PPG that could not be read now counts only when the book's own
// reading is the value Lens data gives that player and era. The order counts
// only when both readings started at the top of the board. Anything less is a
// near match and never names a player.
window.Book=(()=>{
  const none={tag:()=>'',sightLive(){},sightBoard(){},holdLive(){},progress(){},glimpse(){},status:()=>'',unsolved:()=>true,answer:()=>null,seenRound(){},strangers(){},interrupted(){},gameOver(){},
    screen(){},ladder(){},cleared(){},ended(){},shown(){},players:()=>Promise.resolve({error:'The ladder book is off.'}),
    rounds:()=>Promise.resolve({error:'The ladder book is off.'})};
  if(!bridge)return none;
  const token=c=>c.pid+'@'+c.era+':'+[c.pace,c.defense==='Med'?'Avg':c.defense,c.minutes].join('/');
  // 1.14.5: a partly read board has a key of its own, so it never matches another.
  const keyOf=b=>'R'+b.round+'|'+b.line+'|'+b.cards.map(token).sort().join(',')+(b.partial?'|partial':'');
  const waiting=new Map();
  const states=new Map(); // each board of the current run, by run and round
  let calls=0,live=null,board=null;
  let run=null;           // the live run
  let reviewed=null;      // the live run that Stop & review opened
  let held=false;         // the current frame has not confirmed the live board
  let gone=false;         // the live board was cleared since the last sighting
  let over=false;         // results, or more than one frame without a board, since then
  let broken=true;        // the live connection restarted since then
  let blanks=0,strange=0,back=0; // frames in a row: no board, other cards, an earlier round
  let odd='';             // the same ten players under another round, read once
  let marked=false;
  let partial=null;       // cards read so far, until all ten are current
  // 1.14.5: every card read so far of the round on screen, until all ten are
  // current at once: {round, line, cards by player, odd: players read with other
  // hints, picks}. When the round ends first (its result, the end screen, a
  // results screen or the next round), the book saves it marked partial, so the
  // round and its result are kept (Dec 20: 16 rounds were left out). A partial
  // board is never matched to another: no SOLVED, no near match.
  let pending=null;
  let lapse=false;        // since then, results or a frame without a round header
  let last=null;          // the newest live run, kept after the run has ended
  let cut=false;          // since then, the live view stopped or lost its window
  let ended=false;        // since then, a results screen
  let restarted=false;    // since then, signs of another game
  let differs=null;       // this frame's board, when it contradicts the recorded one
  // The run the game's last end screen belongs to: the live run when Lens read
  // GAME OVER or CASHED OUT. The names on that screen's ladder, by round, and
  // the result once Lens counted it. screen: which end screen that was, so a
  // later game's screen never settles this run.
  let ending=null;
  // One card without a name does not take a confirmed answer down at once. It
  // stays for 3 such frames in a row, or a second when the screen stays still.
  const glimpses=3,glimpseTime=1000;
  let confirmed=false,kept=false,missed=0,expiry=null;
  window.ladderReply=(id,reply)=>{const done=waiting.get(id);waiting.delete(id);if(done)done(reply||{error:'No reply'});};
  // The book is off when its helper cannot run: at the first try if it has not
  // answered since launch, otherwise after two in a row. A refusal or a slow
  // answer comes from a book that is on. The question at launch does not count.
  let works=false,fails=0;
  const off=()=>fails>(works?1:0);
  const settled=new Set(); // boards last answered with a cleared card or a conflict
  function ask(value){
    return new Promise(tell=>{
      const id='L'+(++calls);
      const done=reply=>{
        // What is only kept beside the boards (odds, results and end screens) never decides it.
        if(reply.error==='Ladder book unavailable.')fails+=['recent','odds','screen','ended','players','rounds'].includes(value.op)?0:1;else{fails=0;works=true;}
        tell(reply);
      };
      waiting.set(id,done);
      bridge.postMessage({action:'ladder',token:id,value});
      setTimeout(()=>{if(waiting.delete(id))done({error:'Ladder book timed out.'});},15000);
    });
  }
  const newId=()=>Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,9);
  // Boards saved from the Board tab, by key. Each is a run of its own.
  const filed=new Map();
  // Closing Lens in the middle of a run leaves its last round without a result.
  // The newest run in the book is read once, before anything else is sent. When
  // it was open a short time ago, it stands in for the run before the first
  // board: the player may continue it, or log how it ended. Nothing is inferred.
  const recent=30*60*1000; // ms since that run was last read or changed
  let recalled=false;
  let past=null;          // that run, until it is continued or has a result
  const stale=r=>!!r.saved&&Date.now()-r.saved>recent;
  const runOf=id=>[run,reviewed,last,past,...filed.values()].find(r=>r?.id===id);
  // While the book joins two runs, every other call waits here. Until the answer
  // is in, nobody knows which run a board belongs to.
  let linking=null;
  const joined=new Map(); // the ID a run had, and the earlier run it became
  const idNow=id=>{while(joined.has(id))id=joined.get(id);return id;};
  function whenLinked(send){
    if(!recalled){
      recalled=true;linking=[];
      ask({op:'recent'}).then(recall).catch(()=>{}).then(release); // boards are saved either way
    }
    if(linking)linking.push(send);else send();
  }
  function release(){const calls=linking;linking=null;for(const send of calls)send();}
  function recall({run:r,rungs}){
    if(!r||r.outcome==='lost'||r.outcome==='cashed'||rungs.at(-1).reply.current.outcome!=='unknown')return;
    const prior={id:r.id,keys:new Map(),doubt:new Map(),late:new Set(),passed:new Set(),from:[],offer:null,refused:'',saved:r.updated};
    if(stale(prior))return;
    past=prior;
    for(const {board:b,need,doubt,reply} of rungs){
      for(const c of b.cards)c.known=knownPPG(c);
      const s={key:keyOf(b),reading:readingOf(b),board:b,run:r.id,reply:null,need};
      Object.assign(prior,rung(b,s.key));prior.keys.set(b.round,s.key);
      if(doubt)prior.late.add(b.round);
      prior.recorded=!!(reply.current.picks.length||Object.keys(reply.current.results).length);
      states.set(r.id+'/'+b.round,s);
      hear(s,reply);
    }
    if(!last)last=prior;else if(last.start?.first)follow(last,prior); // a board was waiting for this
  }
  // doubt: rounds whose recorded board was then read differently, each with that
  // other reading. Reaching the next round never marks such a board passed.
  // late: rounds re-recorded after the run had left them. The player says which
  // reading is right, but only the player can mark them passed.
  // passed: rounds that the book has as passed.
  const rung=(b,key)=>({round:b.round,key,pids:b.cards.map(c=>c.pid),recorded:false});
  // from: earlier runs that showed this same R1, whose picks the player may reuse.
  // offer: the run before this one, when this may be the rest of it. Lens cannot
  // tell, so the player decides. A loss, or R1 again after results, is a new game.
  // start: the first board of the run and what Lens had seen just before it.
  function startRun(b,key){
    const r={id:newId(),...rung(b,key),keys:new Map([[b.round,key]]),
      doubt:new Map(),late:new Set(),passed:new Set(),from:[],offer:null,refused:'',
      start:{board:b,key,cut,ended,restarted,first:!last}};
    if(past&&(last!==past||stale(past)))past=null; // asked for one run only
    if(last)follow(r,last);
    return last=r;
  }
  function follow(r,before){
    const {board:b,key,cut,ended,restarted}=r.start;
    // Nearly the same ten players under another round is one board read twice.
    const twin=before.key!==key&&b.cards.filter(c=>before.pids.includes(c.pid)).length>=8;
    if(before.lost||before.cashed||restarted||twin||stale(before))return;
    // A round that was passed cannot come back in the same game.
    const again=before.key===key&&!(b.round===1&&ended)&&!before.passed.has(b.round);
    if(again&&b.round===1)r.from=[before.id,...before.from];
    if(again&&(cut||before.saved)||b.round===before.round+1)r.offer=before;
  }
  // A round whose recorded board was read differently. The book keeps that too,
  // so a restart in between does not let the next round mark it passed.
  function question(r,n,other){
    const had=r.doubt.has(n);
    if(other)r.doubt.set(n,other);else r.doubt.delete(n);
    if(had!==!!other)whenLinked(()=>ask({op:'doubt',run:{id:idNow(r.id)},round:n,on:!!other}));
  }
  function offered(){
    const ids=[];
    for(let r=run?.offer;r;r=r.offer)ids.push(r.id);
    return ids;
  }
  // A run is R1 and each following round in order, watched on one unbroken
  // live connection. Reaching the next round marks the earlier picks cleared,
  // so a real break starts a new run: R1 after results or a gap, a skipped
  // round, a reconnection or a recorded loss. One bad frame is not a break,
  // except once R1 has an entry: the same seed can come back after a loss that
  // Lens never saw, so one frame without the board ends that run (seenRound).
  // Null: nearly the same ten players cannot be another board. Such a reading
  // corrects this round, unless the book already has an entry for it or the
  // round itself differs. Then the frame changes nothing: a differing round is
  // misread, and a differing board asks the player which reading is right. A
  // round that reads the same way twice was misread before, and starts a new run.
  // A round or two whose board Lens never read is still the same game when the
  // run is open, nothing broke or restarted since, and the board came within the
  // time those rounds take (1.14.4: four games split on Dec 19, after gaps of
  // 14 to 48 s). A loss or cash-out always ends the run, and so does a MISSED
  // card or a See who won list for the run's round, even one whose name did not
  // match (capture audit L1: the lost R1 would be marked passed).
  const gapTime=30000; // ms per round, about twice a round's pace on Dec 19
  const skipped=b=>!run.lost&&!run.cashed&&!restarted&&!cut&&run.missed!==run.round&&b.round>run.round+1&&b.round<=run.round+3&&
    Date.now()-(run.at??0)<=gapTime*(b.round-run.round);
  function liveRun(b,key){
    // 1.14.5 (short-board audit A, S1b): the whole board of the open run's
    // round and line that holds every card of that round's partial board is
    // the same board read whole at last, even after a results screen: it
    // replaces the partial in the same run, never starts one.
    const part=run&&!run.lost&&!run.cashed&&run.round===b.round?states.get(run.id+'/'+b.round):null;
    if(!b.partial&&part&&part.run===run.id&&part.board.partial&&part.board.line===b.line&&
       part.board.cards.every(c=>b.cards.some(k=>k.pid===c.pid))){
      if(run.key!==key){Object.assign(run,rung(b,key),{recorded:run.recorded});run.keys.set(b.round,key);}
      run.at=Date.now();
      gone=over=broken=cut=ended=restarted=false;odd='';
      return run;
    }
    const fresh=!run||broken||over&&b.round===1,same=run?.key===key;
    if(!fresh&&!same&&b.cards.filter(c=>run.pids.includes(c.pid)).length>=8){
      const other=b.round!==run.round;
      if(other&&odd===key)run=startRun(b,key);
      else if(other||run.recorded||run.lost){
        odd=key;
        if(!other){question(run,b.round,{board:b,key});differs={board:b,key,run};}
        return null;
      }
    }else if(fresh||run.lost&&(gone||!same)||!same&&b.round!==run.round+1&&!skipped(b)){
      run=startRun(b,key);
    }
    if(run.key!==key){Object.assign(run,rung(b,key));run.keys.set(b.round,key);}
    run.at=Date.now();
    gone=over=broken=cut=ended=restarted=false;odd='';
    const keep=[run.id,reviewed?.id,past?.id,ending?.run.id,...offered()];
    for(const [at,s] of states)if(!keep.includes(s.run))states.delete(at);
    return run;
  }
  // The Board tab only looks boards up. One that the live run has shown belongs
  // to that run, whatever its round. After a loss only Stop & review does: a
  // new capture of the same board is another game. Any other board gets a run
  // when the player saves it.
  function boardRun(b,key){
    const r=[run,reviewed].find(r=>r?.keys.get(b.round)===key&&(b.review||!r.lost));
    if(r&&b.review)reviewed=r;
    const own=filed.get(key);
    return r||(own?.lost?null:own)||null;
  }
  // "Make N picks" as read, but never below the Rewind rule: two in R1, then one.
  function required(round,picks){
    const read=(picks||[]).filter(n=>Number.isInteger(n)&&n>0&&n<=3);
    return Math.max(round===1?2:1,...read);
  }
  const cardOK=c=>!!(c?.pid&&c.era&&Object.keys(C.bands).every(k=>C.bands[k].includes(c[k]==='Med'&&k==='defense'?'Avg':c[k])));
  const complete=b=>b&&!b.partial&&Ladder.board(b.round)&&C.validLine(b.line)&&b.cards.length===10&&
    new Set(b.cards.map(c=>c.pid)).size===10&&b.cards.every(cardOK);
  // 1.14.5: R1 always asks for two picks. A board under "Round 1" that says
  // "Make 1 pick" is a later round: on Dec 20 at 1:53 PM the game showed "ROUND
  // 0 CLEARED", then its R2 board as "Round 1 for 1.25x · Make 1 pick", and the
  // book split the game there. Such a board continues the open run: the round
  // after its last one, or that round when it is this same board. With no run
  // open it has no round (0) and is not saved.
  // Round-label audit A: the run's own board read again is that round, R1
  // included (S1: the same ten players cannot be on two rounds of one run). The
  // next round needs the game to have shown the run's round passed: a WINNER
  // card for every pick it asks for (both R1 cards were read at 1:53 PM), or
  // ROUND N CLEARED, ROUND 0 CLEARED included (N1: that game's own glitch)
  // (S2: a game whose ending Lens missed would have its lost round marked passed).
  // Without that proof the board has no round (0) and is not saved.
  const onePick=(round,picks)=>round===1&&(picks||[]).includes(1)&&!(picks||[]).some(n=>n>=2);
  function roundOf(round,picks,cards,line){
    const later=behind(round,cards,line);
    if(later!==round)return later;
    if(!onePick(round,picks))return round;
    if(!run||run.lost||run.cashed)return 0;
    const s=states.get(run.id+'/'+run.round);
    if(s&&mostOn(cards,s.board.cards))return run.round;
    return run.round<8&&wonOnScreen(run)?run.round+1:0;
  }
  // Round-label audit B, S2: the same glitch later in the ladder (Dec 19, 6:25
  // PM): "Round 6" over "ROUND 5 CLEARED", then the R7 board as "Round 6 for
  // 20x". Once the game has shown that (cleared, behind), another board under
  // the run's round is the round after: none of its players is on that round's
  // board (a run never deals a player twice), and when that board was read only
  // in part its line differs too. That board read again stays the round after.
  function behind(round,cards,line){
    if(!run||run.lost||run.cashed||!(round>=2&&round<8))return round;
    const here=states.get(run.id+'/'+round);
    if(!here?.behind||here.run!==run.id)return round;
    const list=cards||[],next=states.get(run.id+'/'+(round+1));
    if(run.round===round+1&&next?.run===run.id&&mostOn(list,next.board.cards))return round+1;
    const other=list.length>0&&!list.some(c=>here.board.cards.some(k=>k.pid===c.pid));
    return run.round===round&&other&&(!here.board.partial||line!=null&&line!==here.board.line)?round+1:round;
  }
  // The game showed the run's round passed: the book has it passed, ROUND N
  // CLEARED was read for it, or as many WINNER pick cards as it asks for.
  const wonOnScreen=r=>{
    const s=states.get(r.id+'/'+r.round);
    return r.passed.has(r.round)||!!s&&(s.roundCleared||(s.won?.size||0)>=s.need);
  };
  // These cards are that board read again: all of them but at most one (a
  // stray card read as another player) and more than half are on it
  // (short-board audit A, S2). An empty reading is no board.
  const mostOn=(cards,on)=>{
    const n=(cards||[]).length,hit=(cards||[]).filter(c=>on.some(k=>k.pid===c.pid)).length;
    return n>0&&hit>=n-1&&2*hit>n;
  };
  // The live run, or the newest one, already has this round's whole board, and
  // these cards are on it: they are that board read again, not another board.
  const wholeHas=b=>[run,last].some(r=>{
    const s=r&&states.get(r.id+'/'+b.round);
    return !!s&&!s.board.partial&&s.board.line===b.line&&mostOn(b.cards,s.board.cards);
  });
  // A partly read board can be the round of the open run, the next one, or R1
  // after results (another game). Any other round is most likely misread: on
  // Dec 20 frames of an R3 board read as R1 now and then.
  const fits=(n,round)=>n==null||round===n||round===n+1||round===1&&over;
  // Cards read on this round so far wait in pending. Another line on the same
  // round is another reading: it starts again. The next round saves this one.
  function hold(b){
    if(!b||!Ladder.board(b.round)||!C.validLine(b.line))return;
    const cards=(b.cards||[]).filter(cardOK);
    if(pending&&pending.round!==b.round){
      if(b.round===pending.round+1)flush();
      // Seen on one frame only, or R1 after results: this one goes.
      else if(pending.frames>1&&!(b.round===1&&over))return;
      else pending=null;
    }
    if(!pending&&!fits(run&&!run.lost&&!run.cashed?run.round:null,b.round))return;
    if(pending&&pending.line!==b.line)pending=null;
    if(wholeHas({...b,cards}))return;
    pending??={round:b.round,line:b.line,cards:new Map(),odd:new Set(),picks:[],frames:0};
    pending.frames++;
    for(const c of cards){
      if(pending.odd.has(c.pid))continue;
      const old=pending.cards.get(c.pid);
      // The same player with other hints: neither reading is kept.
      if(old&&token(old)!==token(c)){pending.cards.delete(c.pid);pending.odd.add(c.pid);continue;}
      pending.cards.set(c.pid,c);
    }
    if(b.picks?.length)pending.picks=b.picks;
  }
  // The round of the pending board ended: save it to the live run, partial.
  // Short-board audit A: a partial board of the open run's own round on its
  // line never starts a run. Its board read again after a result screen is one
  // board: the cards read before and since are saved together for that run
  // (S1: the game was split). A run with that round's whole board keeps it: a
  // partial never replaces it (S2). More than ten players on one board is
  // another game, as before, and so is R1 after a results screen unless at
  // least two of its players were on that board (a new game's R1 is a fresh
  // draw), or, for a whole board, most of these cards are on it.
  function flush(){
    const p=pending;pending=null;
    if(!p?.cards.size)return null;
    const own=run&&!run.lost&&!run.cashed&&run.round===p.round?states.get(run.id+'/'+p.round):null;
    let mine=own&&own.run===run.id&&own.board.line===p.line?own:null;
    const shared=mine?mine.board.cards.filter(k=>p.cards.has(k.pid)).length:0;
    if(mine&&p.round===1&&over&&(mine.board.partial?shared<2:!mostOn([...p.cards.values()],mine.board.cards)))mine=null;
    if(mine&&!mine.board.partial)return null;
    if(mine)for(const c of mine.board.cards)if(!p.cards.has(c.pid)&&!p.odd.has(c.pid))p.cards.set(c.pid,c);
    if(mine&&p.cards.size>10)return null;
    const b={round:p.round,line:p.line,cards:[...p.cards.values()],picks:p.picks.length?p.picks:mine?.board.picks||[],ordered:null,partial:true};
    if(wholeHas(b))return null;
    const key=keyOf(b);
    if(mine?.key===key)return null; // nothing new was read
    const r=mine?run:liveRun(b,key);
    if(!r)return null;
    if(mine){
      Object.assign(r,rung(b,key),{recorded:r.recorded});r.keys.set(b.round,key);r.at=Date.now();
      gone=over=broken=cut=ended=restarted=false;odd='';
    }
    const s={key,reading:readingOf(b),board:b,run:r.id,reply:null,need:required(b.round,b.picks),
      ...mine?{won:mine.won,roundCleared:mine.roundCleared,winners:mine.winners,told:mine.told}:{}};
    states.set(r.id+'/'+b.round,s);
    load('live',s);
    return s;
  }
  const current=slot=>slot==='live'?live:board;
  // The order and PPG are outside the key but decide an exact match. So does the
  // PPG from Lens data, which can arrive after the card was read.
  const readingOf=b=>b.ordered+'|'+b.cards.map(c=>token(c)+'='+(c.ppg??'?')+'/'+(c.known||[])).join(',');
  function sight(slot,b){
    if(slot==='live'&&b){
      b.round=roundOf(b.round,b.picks,b.cards,b.line);
      // A whole board of the round drops its pending cards; the next round's saves them.
      if(complete(b)&&pending){if(b.round===pending.round+1)flush();else pending=null;}
    }
    if(!complete(b)){
      if(slot==='live'){live=null;gone=true;}else board=null;
      show(slot);return;
    }
    const key=keyOf(b),reading=readingOf(b),need=required(b.round,b.picks);
    const state=current(slot), wasHeld=slot==='live'&&held;
    if(slot==='live')differs=null;
    const r=state?.key===key?null:slot==='live'?liveRun(b,key):boardRun(b,key);
    if(slot==='live'){
      partial=null;
      held=state?.key!==key&&!r;
      steady(!held);
      if(held){show(slot);mark(slot);return;}
      strange=back=0;lapse=false;
      if(run?.key===key){question(run,b.round);run.at=Date.now();} // read as recorded
    }
    if(state?.key===key&&state.reading===reading){
      if(state.need!==need||wasHeld){state.need=need;show(slot);}
      mark(slot);return;
    }
    const id=state?.key===key?state.run:r?.id||null;
    // again: this run has already shown the same board, before another view of it.
    const again=state?.key===key?state.again:states.get(id+'/'+b.round)?.key===key;
    // The game's proof for roundOf moves with a partial board read whole.
    const was=slot==='live'?states.get(id+'/'+b.round):null;
    const carry=was?.board.partial&&was.run===id?{won:was.won,roundCleared:was.roundCleared,winners:was.winners}:{};
    const next={key,reading,board:b,run:id,reply:null,need,again,...carry};
    if(slot==='live'){live=next;states.set(id+'/'+b.round,next);}else board=next;
    load(slot,next);
  }
  function steady(on){confirmed=kept=on;missed=0;clearTimeout(expiry);expiry=null;}
  // The board just confirmed, with one card on this frame that has no name.
  // Every card that was read must still be the same, in the same order and with
  // the same PPG. Anything else withdraws the answer on this frame.
  function glimpse(b){
    const same=confirmed&&live&&complete(b)&&keyOf(b)===live.key&&readingOf(b)===live.reading;
    if(!same||++missed>glimpses){steady(false);return;}
    expiry??=setTimeout(()=>{
      const shown=!held;
      steady(false);
      held=true;show('live');mark('live');
      if(shown)renderLive(true,true);
    },glimpseTime);
    kept=true;held=false;
    show('live');mark('live');
  }
  // The player says the board on screen is the right reading of this rung. It
  // replaces the recorded one, and the helper moves the picks to it by player.
  function rerecord({board:b,key,run:r}){
    if(run!==r||r.round!==b.round)return;
    Object.assign(r,rung(b,key),{recorded:true});
    r.keys.set(b.round,key);question(r,b.round);
    live={key,reading:readingOf(b),board:b,run:r.id,reply:null,need:required(b.round,b.picks)};
    states.set(r.id+'/'+b.round,live);
    differs=null;odd='';held=gone=false;steady(true);
    load('live',live);renderLive(true,true);
  }
  // The same for a round the run has already left, from the reading that differed
  // while it was on screen. The picks move to it by player and nothing else is
  // inferred, so it can never show SOLVED by itself.
  function rerecordEarlier(r,n){
    const d=r.doubt.get(n),at=r.id+'/'+n,before=states.get(at),old=r.keys.get(n);
    if(!d)return;
    const s={key:d.key,reading:readingOf(d.board),board:d.board,run:r.id,reply:null,need:required(n,d.board.picks)};
    states.set(at,s);r.keys.set(n,d.key);r.doubt.delete(n);r.late.add(n);
    const reload=()=>{for(const slot of ['live','board']){const t=current(slot);if(t?.run===r.id)load(slot,t);}};
    load('live',s,{done(reply){
      if(reply.error){
        // Nothing was changed, so the question stays open.
        if(before)states.set(r.id+'/'+n,before);
        r.keys.set(n,old);r.doubt.set(n,d);r.late.delete(n);
      }
      reload(); // its picks, and whether one was dropped
    }});
    show('live');show('board');
  }
  // The player says this run is the rest of the one before. Once the book has
  // moved its rungs there, everything on this side goes by the earlier run's ID.
  // If the book refuses, nothing has changed on either side.
  function join(){
    const r=run,a=r?.offer,s=live;
    if(!a||linking||s?.run!==r.id)return;
    const turn=s.turn=(s.turn||0)+1; // a reply still on its way has the old run
    linking=[];
    s.reply=null;update('live');
    ask({op:'link',into:a.id,run:{id:r.id},board:strip(s.board),need:s.need,doubt:[...new Set([...open(a),...open(r)])]}).then(reply=>{
      if(reply.error)Object.assign(r,{offer:null,refused:reply.error});
      else adopt(r,a);
      if(s.turn===turn){
        hear(s,reply);
        if(s===live)update('live');
      }
      release();
      // What these boards said before was about two runs.
      if(!reply.error)for(const t of new Set([board,...states.values()]))
        if(t&&t!==live&&t.run===r.id&&t.reply)load(t===board?'board':'live',t,{op:'lookup'});
    });
  }
  function adopt(r,a){
    const old=r.id,ours=id=>id===old?a.id:id;
    if(past===a)past=null;
    joined.set(old,a.id);
    for(const [at,t] of [...states])if(t.run===old){states.delete(at);states.set(a.id+'/'+t.board.round,t);}
    for(const t of new Set([live,board,...states.values()]))if(t?.run===old){
      t.run=a.id;
      if(a.keys.get(t.board.round)===t.key)t.again=true;
    }
    for(const f of filed.values())f.id=ours(f.id);
    for(const t of new Set([run,reviewed,last]))if(t?.from)t.from=t.from.map(ours);
    Object.assign(r,{id:a.id,keys:new Map([...a.keys,...r.keys]),doubt:new Map([...a.doubt,...r.doubt]),
      late:new Set([...a.late,...r.late]),passed:new Set([...a.passed,...r.passed]),
      recorded:r.recorded||a.key===r.key&&a.recorded,from:a.from,offer:a.offer});
    if(reviewed===a)reviewed=r;
  }
  function split(){run.offer=null;run.from=[];show('live');}
  const open=r=>[...r?.doubt?.keys()||[],...r?.late||[]];
  const doubtOf=id=>open(runOf(id));
  function hear(s,reply){
    s.reply=reply;
    if(reply.error){s.reading=null;return;} // the next frame asks again
    settled[reply.conflicts?.length||verdict(s).cleared.length?'add':'delete'](s.key);
    const r=runOf(s.run),now=reply.current?.outcome;
    if(r?.passed&&now)r.passed[now==='passed'?'add':'delete'](s.board.round);
    // The book has the run's own round lost (a MISSED pick card): that game is
    // over, as when it is logged with Record (1.14.4).
    if(r&&now==='lost'&&r.round===s.board.round&&r.keys?.get(s.board.round)===s.key)r.lost=true;
  }
  // Only the newest request may answer. A reply read before a saved entry
  // would bring back an answer that the entry has just contradicted.
  function load(slot,s,{op=s===board?'lookup':'sight',done}={}){
    const turn=s.turn=(s.turn||0)+1;
    s.reply=null;
    if(s===current(slot)){show(slot);mark(slot);}
    whenLinked(()=>ask({op,board:strip(s.board),run:{id:s.run=idNow(s.run)},need:s.need,doubt:doubtOf(s.run)}).then(reply=>{
      if(s.turn===turn){
        hear(s,reply);
        if(s===current(slot)){
          // Drawing the Board tab reads its board, which would ask again at once.
          if(reply.error&&slot==='board')show(slot);else update(slot);
        }
      }
      done?.(reply);
    }));
  }
  function update(slot){show(slot);refresh(slot);mark(slot);}
  // ordered: true when the cards are in proven board order, false when frames
  // contradicted each other, null when the top of the board was not seen.
  const strip=b=>({round:b.round,line:b.line,ordered:b.ordered??null,...b.partial?{partial:true}:{},cards:b.cards.map(c=>({pid:c.pid,era:c.era,name:c.name,
    ppg:c.ppg??null,known_ppg:c.known||[],pace:c.pace,defense:c.defense,minutes:c.minutes}))});
  // Stop & review shows the live board again, without its scroll positions.
  // Use the live reading unless a PPG was changed since.
  function asLive(b){
    if(!complete(b))return b;
    const key=keyOf(b),s=[run,reviewed].map(r=>r&&states.get(r.id+'/'+b.round)).find(s=>s?.key===key);
    const same=c=>{const r=s.board.cards.find(r=>token(r)===token(c));return c.ppg==null||c.ppg===r.ppg;};
    return s&&b.cards.every(same)?{...b,cards:s.board.cards,ordered:s.board.ordered}:b;
  }
  function refresh(slot){if(slot==='live')renderLive();else render();}
  const names=list=>list.map(esc).join(' + ');
  // What the book may claim about this reading. Nothing is claimed while the
  // board has a conflict: that card both cleared and missed on it.
  function verdict(s){
    const x=s?.reply, none={cleared:[],missed:[],solved:false,near:''};
    if(!x?.cards||x.conflicts.length)return none;
    const sure=status=>x.exact===true?x.cards.filter(c=>c.status===status&&c.verified===true):[];
    const cleared=sure('cleared'),missed=sure('missed');
    const known=x.cards.some(c=>c.earlier); // not only this run's own entry
    return {cleared,missed,solved:cleared.length>=s.need,
      near:known&&!cleared.length&&!missed.length?difference(x)||'answer came from a different reading':''};
  }
  const difference=x=>x.exact?'':[{unknown:'card order not confirmed',differs:'card order differs'}[x.positions],
    {unread:'PPG not read',differs:'PPG differs'}[x.ppg]].filter(Boolean).join(' · ');
  // Tell the overlay which cards of this frame are the exact answer. Lens
  // checks the generation and each card again before it draws anything.
  // It keeps the tag on the same board between frames, so every frame without
  // an answer has to take it down.
  function mark(slot){
    if(slot!=='live')return;
    const v=live&&!held?verdict(live):null;
    if(v?.solved){
      const answer=v.cleared.map(c=>c.token),all=strip(live.board).cards;
      marked=true;
      bridge.postMessage({action:'bookMarks',generation:liveGeneration,round:live.board.round,line:live.board.line,
        cards:live.board.cards.map((c,i)=>answer.includes(token(c))?all[i]:null).filter(Boolean),board:all});
    }else if(marked){marked=false;bridge.postMessage({action:'bookMarks',cards:[]});}
  }
  // A loss on picks that were all known to clear counts against each of them.
  const misses=c=>c.missed+(c.lost_with||0);
  // Lens saves the board itself. The picks are logged only with Record.
  // A card without a PPG keeps the board from being an exact match later, so the
  // note says which one to look at again.
  const logged=s=>{const n=s.reply.current?.picks.length||0;return n>=s.need?'picks logged':n?n+' of '+s.need+' picks logged':'';};
  const saved=s=>{
    const n=logged(s),blank=noPPG(s);
    return n?n+blank:'Board saved'+blank+' · picks not logged';
  };
  function noPPG(s){
    const list=s.board.cards.filter(c=>c.ppg==null).map(c=>esc(c.name)),many=list.length>1;
    return !list.length?'':' · '+(many?'PPG not read for '+list.slice(0,-1).join(', ')+' and '+list.at(-1):list[0]+'\'s PPG not read')+
      (s===live?' · scroll back to '+(many?'them':'it')+' slowly':'');
  }
  const pickNames=s=>(s?.reply?.current?.picks||[]).map(t=>s.board.cards.find(c=>token(c)===t)?.name).filter(Boolean);
  function offerText(s){
    const a=s.run===run?.id?run.offer:null;
    if(!a)return s.run===run?.id&&run.refused?'<br><small><b class="gold">Kept as a new run</b> · '+esc(run.refused)+'</small>':'';
    const prior=states.get(a.id+'/'+a.round),picks=names(pickNames(prior));
    return '<br><b class="gold">Continue previous run?</b> · R'+a.round+(prior?' · Line '+prior.board.line:'')+(picks?' · you picked '+picks:' · picks not logged')+
      '<br><button class="link" id="liveJoin">Yes, continue</button> · <button class="link" id="liveSplit">No, new run</button>';
  }
  function summary(s){
    const x=s?.reply;
    if(!s)return '';
    if(!x)return '<b>Ladder book</b> · checking R'+s.board.round+'…';
    if(x.error)return '<b class="gold">Ladder book</b> · '+esc(x.error);
    const parts=[],v=verdict(s),player=c=>c.name;
    if(x.conflicts.length){
      const tally=x.cards.filter(c=>c.status==='conflict').map(c=>esc(c.name)+' ✓'+c.cleared+' ✗'+misses(c));
      parts.push('<b class="gold">Conflict</b> · '+tally.join(' · ')+'<br><small>Same board, different results in past runs. Lens cannot tell which game this is before you pick, so no answer is shown.</small>');
    }
    if(v.solved)parts.push('<b class="solvedFlag">SOLVED</b> · pick '+(v.cleared.length>s.need?'any '+s.need+' of ':'')+names(v.cleared.map(player)));
    else if(v.cleared.length)parts.push('<b class="teal">Partly solved</b> · '+names(v.cleared.map(player))+' cleared · need '+s.need);
    if(v.missed.length)parts.push('<span class="gold">Missed before: '+names(v.missed.map(player))+'</span>');
    if(v.near)parts.push('<span class="nearMatch"><b>Near match · verify</b> · '+v.near+'</span>');
    const differs=difference(x);
    const mine=s===board?!!x.current&&!!runOf(s.run)?.keys:s.again; // not a board saved from the Board tab
    const seen=!x.earlier?mine?'Seen this run':'New board':x.exact?'Seen '+x.earlier+'× before':
      'Similar board seen '+x.earlier+'× before'+(v.near?'':' · '+differs);
    const unsure=s.board.ordered!==true&&!x.earlier;
    parts.push('<small>'+seen+(x.exact&&x.seed?.runs?' · seed played '+x.seed.runs+'×'+(x.seed.deepest?' · best R'+x.seed.deepest:''):'')+(x.current?' · '+saved(s):' · not saved, press Record to save it')+
      (unsure?' · card order not confirmed':'')+'</small>');
    return parts.join('<br>');
  }
  function show(slot){
    const s=current(slot), el=$(slot==='live'?'liveBook':'boardBook');
    if(!el)return;
    if(slot==='live'&&partial){
      el.hidden=false;
      el.innerHTML='<div class="flex"><b>Ladder book</b> · '+partial.read+' of 10 cards read · '+prompt()+'</div>';
      el.classList?.toggle('quiet',false);
      return;
    }
    if(slot==='live'&&held&&differs){
      const d=differs;
      el.hidden=false;
      el.innerHTML='<div class="flex"><b class="gold">Ladder book</b> · Differs from the board you recorded<br><small>Check the hints below. If this reading is right, re-record it. Your picks move with it.</small></div>'+
        '<button class="link" id="liveRerecord">Re-record this board</button>';
      $('liveRerecord').onclick=()=>rerecord(d);
      el.classList?.toggle('quiet',false);
      return;
    }
    const hide=!s||slot==='live'&&held;
    el.hidden=hide;
    if(hide)return;
    const r=runOf(s.run),at=n=>states.get(s.run+'/'+n),before=n=>n<s.board.round&&at(n);
    const missing=(s.reply?.unlogged||[]).filter(n=>at(n)&&!r?.doubt?.has(n));
    // Rounds left with their recorded board in doubt, and those re-recorded since
    // then that nobody has marked passed or lost.
    const differing=s.reply?[...r?.doubt?.keys()||[]].filter(before):[];
    const unsettled=s.reply?[...r?.late||[]].filter(n=>before(n)&&!missing.includes(n)&&at(n).reply?.current?.outcome==='unknown'):[];
    const offer=slot==='live'&&s.reply&&!s.reply.error?offerText(s):'';
    const open=slot==='live'&&past&&s.run===run?.id&&!run.offer&&s.reply?states.get(past.id+'/'+past.round):null;
    el.innerHTML='<div class="flex">'+summary(s)+offer+
      (open?'<br><b class="gold">Last run\'s R'+past.round+' result wasn\'t logged</b> · <button class="link" id="liveLast">Log result</button>':'')+differing.map(n=>
      '<br><b class="gold">R'+n+' differs from what you recorded</b> · <button class="link" id="'+slot+'Rerecord'+n+'">Re-record R'+n+'</button>').join('')+
      missing.map(n=>'<br><button class="link" id="'+slot+'Log'+n+'">Log R'+n+' picks</button>').join('')+
      unsettled.map(n=>'<br>R'+n+' re-recorded · <button class="link" id="'+slot+'Confirm'+n+'">Confirm R'+n+' result</button>').join('')+
      '</div><button class="link" id="'+slot+'Record">Record</button>';
    $(slot+'Record').onclick=()=>recordSheet(slot,s);
    // 1.14.3: a plain new board, saved, with nothing to answer, says nothing in
    // Live. The pick card logs the picks; Record is also under ⋯.
    const x=s.reply,v=x&&!x.error?verdict(s):null;
    el.classList?.toggle('quiet',slot==='live'&&(!x||!!v&&!x.conflicts.length&&!v.solved&&!v.cleared.length&&!v.missed.length&&!v.near&&
      !x.earlier&&!!x.current&&!noPPG(s)&&!offer&&!open&&!differing.length&&!missing.length&&!unsettled.length&&!(s.run===run?.id&&run.refused)));
    if(offer&&run.offer){$('liveJoin').onclick=join;$('liveSplit').onclick=split;}
    if(open)$('liveLast').onclick=()=>recordSheet(slot,open);
    for(const n of missing)$(slot+'Log'+n).onclick=()=>recordSheet(slot,at(n));
    for(const n of differing)$(slot+'Rerecord'+n).onclick=()=>rerecordEarlier(r,n);
    for(const n of unsettled)$(slot+'Confirm'+n).onclick=()=>recordSheet(slot,at(n));
  }
  // Recorded boards keep their entry, but an answer shows again only after
  // all ten cards are current.
  const prompt=()=>live&&!live.reply?.error?'board saved · scroll through it to check it again':
    partial.top?'scroll down to save this board':'scroll to the top, then down, to save this board';
  function status(){
    if(partial)return prompt();
    if(held&&differs)return 'differs from the recorded board';
    return !live||held?'':!live.reply?'saving board':live.reply.error?'board not saved':
      (logged(live)||'board saved')+(live.board.cards.some(c=>c.ppg==null)?' · PPG not read':'');
  }
  // True when the book has answered for the board on screen, knows no card that
  // clears it and holds no conflict about it. Until then it may still be solved.
  // A book that is off can name no answer, so only what it said before counts.
  function unsolved(){
    if(!live||held||partial)return false;
    const x=live.reply;
    return x?.cards?!x.conflicts?.length&&!verdict(live).cleared.length:off()&&!settled.has(live.key);
  }
  // Why the live board has no need line: 'solved' (the banner gives the
  // answer), 'conflict' (the book has two answers), or null (not settled yet,
  // or unsolved). 1.14.4, UI audit S1.
  function answer(){
    if(!live||held||partial)return null;
    const x=live.reply;
    if(!x?.cards)return null;
    return x.conflicts?.length?'conflict':verdict(live).cleared.length?'solved':null;
  }
  // Per-card flag for the current board. Never derived from a rate.
  function tag(card,slot){
    const x=current(slot)?.reply;
    if(!x?.cards||!x.exact||slot==='live'&&held)return '';
    const c=x.cards.find(c=>c.token===token(card));
    if(!c?.status||c.status!=='conflict'&&(!c.verified||x.conflicts.length))return '';
    const label={cleared:'✓ Cleared',missed:'✗ Missed',conflict:'! Both'}[c.status];
    return '<span class="bookTag '+c.status+'" title="Ladder book: '+c.cleared+' cleared, '+misses(c)+' missed or lost on this exact board'+
      (c.points.length?' · points '+c.points.join(', '):'')+'">'+label+'</span>';
  }
  function recordSheet(slot,s){
    const mine=s.reply?.current||{picks:[],outcome:'unknown'};
    const passed=runOf(s.run)?.round>s.board.round; // the run moved on
    const known=new Map((s.reply?.cards||[]).map(c=>[c.token,c]));
    // Picks logged on this same R1 before a gap made it a new run. They are
    // filled in only when the player says it is the same game.
    const earlier=mine.picks.length?null:(runOf(s.run)?.from||[]).map(id=>s.reply?.history?.find(h=>h.run===id&&h.picks.length&&h.outcome==='unknown')).find(Boolean);
    const named=earlier?s.board.cards.filter(c=>earlier.picks.includes(token(c))).map(c=>c.name):[];
    startSheet((s.run===past?.id?'Last run':'Ladder book')+' · R'+s.board.round+' · Line '+s.board.line,
      '<p>Mark your pick'+(s.need>1?'s ('+s.need+')':'')+' and the result. If you lost, mark who would have cleared from the reveal. '+
      (s.board.round<8&&s.run!==past?.id&&!doubtOf(s.run).includes(s.board.round)?'If you leave the result at Unknown, Lens marks this round passed only once it sees the next round.':'Lens will not mark this round passed by itself, so choose the result.')+'</p>'+
      (named.length?'<p class="gold">Same game? You already picked '+names(named)+' on this board. <button class="link" id="bookUsePicks">Use these picks</button></p>':'')+
      '<div class="bookCards">'+s.board.cards.map((c,i)=>{
        const t=token(c);
        return '<div class="bookCard"><label><input type="checkbox" data-pick="'+i+'"'+(mine.picks.includes(t)?' checked':'')+'> <b>'+esc(c.name)+'</b> <small>'+
          C.eraLabel(c.era)+' · '+[c.pace,c.defense,c.minutes].map(esc).join('/')+'</small></label>'+
          '<select data-result="'+i+'" aria-label="Result for '+esc(c.name)+'"><option value="">—</option><option value="cleared">Cleared</option><option value="missed">Missed</option></select>'+
          '<input type="number" min="0" max="200" step="1" placeholder="pts" data-points="'+i+'" aria-label="Points for '+esc(c.name)+'">'+
          (known.get(t)?.status?'<small class="bookKnown">Book: '+known.get(t).cleared+'✓ '+misses(known.get(t))+'✗</small>':'')+'</div>';
      }).join('')+'</div>'+
      '<div class="flexrow"><label>Rung<select id="bookOutcome"><option value="unknown">Unknown</option><option value="passed">Passed</option><option value="lost">Lost</option></select></label></div>'+
      '<p id="bookIssue" class="gold" role="status"></p>'+
      '<div class="flexrow endrow"><span class="flex"></span><button class="secondary" id="bookCancel">Cancel</button><button class="primary" id="bookSave">Save to book</button></div>');
    $('bookOutcome').value=mine.outcome==='unknown'&&passed?'passed':mine.outcome;
    // Show what this run already has, so saving again keeps it.
    s.board.cards.forEach((c,i)=>{
      const e=mine.results?.[token(c)];
      if(e)sheet.querySelector('[data-result="'+i+'"]').value=e.result;
      if(e?.points!=null)sheet.querySelector('[data-points="'+i+'"]').value=e.points;
    });
    if(named.length)$('bookUsePicks').onclick=()=>s.board.cards.forEach((c,i)=>{
      sheet.querySelector('[data-pick="'+i+'"]').checked=earlier.picks.includes(token(c));
    });
    $('bookCancel').onclick=()=>sheet.close();
    $('bookSave').onclick=()=>{
      const picks=[],results={},points={};
      s.board.cards.forEach((c,i)=>{
        const t=token(c);
        if(sheet.querySelector('[data-pick="'+i+'"]').checked)picks.push(t);
        const r=sheet.querySelector('[data-result="'+i+'"]').value;
        if(r||mine.results?.[t])results[t]=r; // blank erases what was saved
        const p=sheet.querySelector('[data-points="'+i+'"]').valueAsNumber;
        if(Number.isInteger(p)&&r)points[t]=p;
      });
      const outcome=$('bookOutcome').value;
      const result=t=>results[t],issue=
        outcome!=='unknown'&&picks.length!==s.need?'Mark exactly '+s.need+(s.need>1?' picks':' pick')+' for R'+s.board.round+'. You marked '+picks.length+'.':
        outcome==='passed'&&picks.some(t=>result(t)==='missed')?'A pick is marked Missed, so this rung was not passed.':
        outcome==='lost'&&picks.every(t=>result(t)==='cleared')?'Every pick is marked Cleared, so this rung was not lost.':'';
      $('bookIssue').textContent=issue;
      if(issue)return;
      $('bookSave').disabled=true;
      const written=(id,reply)=>{
        if(reply.error){$('bookIssue').textContent=reply.error;$('bookSave').disabled=false;return;}
        s.turn=(s.turn||0)+1;
        if(!s.run){s.run=id;filed.set(s.key,{id,key:s.key});}
        hear(s,reply);
        const r=runOf(id);
        if(r){
          if(outcome==='lost')r.lost=true;
          if(r.key===s.key)r.recorded=picks.length>0||Object.values(results).some(Boolean);
          if(r===past&&outcome!=='unknown')past=null;
        }
        sheet.close();
        for(const t of new Set([live,board,...states.values()])){
          if(!t||t===s)continue;
          // Logging an earlier round also answers the prompt on this one.
          if(t.run===id&&t.reply?.unlogged&&t.board.round>s.board.round){
            const others=t.reply.unlogged.filter(n=>n!==s.board.round);
            t.reply.unlogged=picks.length>=s.need?others:[...others,s.board.round].sort((a,b)=>a-b);
          }
          // The board may have been read again, or be open in the other view,
          // since this sheet opened. Those replies predate the entry.
          if(t.key===s.key){const at=t===board?'board':'live';load(at,t);if(t===current(at))refresh(at);}
        }
        update(slot);
      };
      whenLinked(()=>{
        const id=idNow(s.run)||newId();
        if(s.run)s.run=id;
        ask({op:'record',board:strip(s.board),run:{id},need:s.need,doubt:doubtOf(id),picks,outcome,results,points}).then(reply=>written(id,reply));
      });
    };
  }
  // The game's own screens name players as "Antawn Jamison", "Richard Jeffer...",
  // "B. Ingram" or "Middleton" (R1 on the ladder). Vision reads some letters as
  // Cyrillic lookalikes. A name counts only when exactly one card fits it.
  const lookalike={'а':'a','в':'b','е':'e','к':'k','м':'m','н':'h','о':'o','р':'p','с':'c','т':'t','у':'y','х':'x','і':'i','ј':'j','ѕ':'s'};
  const fold=t=>String(t||'').toLowerCase().replace(/[авекмнорстухіјѕ]/g,ch=>lookalike[ch]).normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/[’'`]/g,'').replace(/[^a-z0-9. ]+/g,' ').replace(/\./g,'. ').replace(/\s+/g,' ').trim();
  const suffix=new Set(['jr','sr','ii','iii','iv']);
  function nameMatch(raw,cards){
    const text=String(raw||'').trim(),cut=/(\.\.\.|…)$/.test(text);
    const said=fold(text.replace(/(\.\.\.|…)$/,'')).replace(/\./g,' ').replace(/\s+/g,' ').trim().split(' ').filter(Boolean);
    if(said.join('').length<3)return null;
    const plain=said.join(' ');
    const words=c=>fold(c.name).replace(/\./g,' ').split(' ').filter(Boolean);
    const bare=w=>w.length>2&&suffix.has(w.at(-1))?w.slice(0,-1):w;
    const ends=(w,tail)=>w.length>tail.length&&w.slice(w.length-tail.length).join(' ')===tail.join(' ');
    const tests=[
      w=>w.join(' ')===plain,
      w=>cut&&plain.length>=5&&w.join(' ').startsWith(plain),
      w=>said.length>1&&said[0].length===1&&w.length>1&&w[0][0]===said[0]&&
        (cut?w.slice(1).join(' ').startsWith(said.slice(1).join(' ')):w.slice(1).join(' ')===said.slice(1).join(' ')),
      w=>!(said.length===1&&suffix.has(said[0]))&&(ends(w,said)||ends(bare(w),said)),
    ];
    for(const test of tests){
      const found=cards.filter(c=>test(words(c)));
      if(found.length)return found.length===1?found[0]:null;
    }
    return null;
  }
  // Tell the book only what it has not heard for this board. A refusal is not
  // asked again: the same reading would be refused again.
  // winners (1.14.4): how many of the board's cards cleared, as the game said it.
  // unplaced (1.14.5): picks the game named whose card is not on a partial board.
  function tell(s,picks,results,winners=null,unplaced=[]){
    s.told??=new Map();
    const fresh={},news=picks.filter(t=>!s.told.has('pick:'+t));
    const named=unplaced.filter(u=>{const k='name:'+fold(u.name)+':'+(u.result||'');if(s.told.has(k))return false;s.told.set(k,true);return true;});
    for(const [t,v] of Object.entries(results)){const j=JSON.stringify(v);if(s.told.get(t)!==j){fresh[t]=v;s.told.set(t,j);}}
    for(const t of news)s.told.set('pick:'+t,true);
    const count=Number.isInteger(winners)&&!s.told.has('winners')?winners:null;
    if(count!=null)s.told.set('winners',true);
    if(!news.length&&!Object.keys(fresh).length&&count==null&&!named.length)return;
    const turn=s.turn=(s.turn||0)+1;
    whenLinked(()=>ask({op:'screen',board:strip(s.board),run:{id:s.run=idNow(s.run)},need:s.need,picks:news,results:fresh,
      ...count!=null?{winners:count}:{},...named.length?{unplaced:named}:{}}).then(reply=>{
      if(reply.error||s.turn!==turn)return;
      hear(s,reply);
      for(const slot of ['live','board'])if(current(slot)===s)update(slot);
    }));
  }
  // A result screen of the round just played: the pick card after SUBMIT, or
  // See who won. Its board is the live run's board for that round.
  function screen(info){
    if(pending&&(info.round==null||info.round===pending.round)&&(info.line==null||info.line===pending.line))flush();
    const of=r=>r&&states.get(r.id+'/'+(info.round??r.round));
    const r=[run,last].find(r=>r&&(info.round==null||info.round===r.round)&&of(r)?.run===r.id);
    const s=r&&of(r);
    if(!s?.run)return;
    const b=s.board,over=p=>Number.isInteger(p)&&p>b.line;
    if(info.line!=null&&info.line!==b.line)return;
    // A miss or a winners list for the live round, read or not: no gap rule after it.
    if(r===run&&b.round===run.round&&(info.kind==='pick'&&info.verdict!=='cleared'||info.kind==='winners'&&info.round===b.round))run.missed=run.round;
    const w=()=>s.winners??={cleared:new Map(),strange:new Set(),count:null};
    if(info.kind==='pick'){
      const c=nameMatch(info.name,b.cards);
      if(!Number.isInteger(info.points)||(info.verdict==='cleared')!==over(info.points))return;
      // A WINNER pick card: proof for roundOf that the game passed this round.
      // One card per player: the card it names, or the name without the dots
      // of a cut-off name (round-label audit A, N2: "Alexa..." and "Alexa....").
      const named=nameMatch(info.name,b.cards);
      if(info.verdict==='cleared'&&String(info.name||'').trim())
        (s.won??=new Set()).add(named?token(named):fold(String(info.name).trim()).replace(/[.…\s]+$/,''));
      // 1.14.5: on a partly read board, a pick whose card was not read is kept by name.
      if(!c&&b.partial&&String(info.name||'').trim()&&!b.cards.some(o=>nameMatch(info.name,[o]))){
        const count=info.others===0?(info.verdict==='cleared'?1:0):info.verdict==='missed'&&Number.isInteger(info.winners)?info.winners:null;
        const results=info.others===0?Object.fromEntries(b.cards.map(o=>[token(o),{result:'missed',from:'pick'}])):{};
        if(count!=null)w().count??=count;
        tell(s,[],{...allRead(s),...results},count,[{name:String(info.name).trim(),result:info.verdict,points:info.points,date:info.date??null,from:'pick'}]);
        return;
      }
      if(!c)return;
      const t=token(c),results={[t]:{result:info.verdict,points:info.points,date:info.date??null,matchup:info.matchup??null,box:info.box??null,from:'pick'}};
      // 1.14.4: how many cleared, from the card itself, so a board is not lost
      // when See who won is never opened. "No other players cleared": every
      // other card missed. "+N See who won" on a miss: N+3 cleared.
      const count=info.others===0?(info.verdict==='cleared'?1:0):info.verdict==='missed'&&Number.isInteger(info.winners)?info.winners:null;
      if(info.others===0)for(const o of b.cards)if(token(o)!==t)results[token(o)]={result:'missed',from:'pick'};
      if(count!=null)w().count??=count;
      tell(s,[t],{...allRead(s),...results},count);
    }else if(info.kind==='winners'&&info.round===b.round){
      const list=w();
      if(Number.isInteger(info.count))list.count=info.count;
      for(const p of info.players||[]){
        const c=nameMatch(p.name,b.cards);
        if(!c||!over(p.points)){list.strange.add(p.name);continue;}
        list.cleared.set(token(c),{result:'cleared',points:p.points,date:p.date??null,from:'winners'});
      }
      tell(s,[],{...allRead(s),...Object.fromEntries(list.cleared)},list.count);
    }
  }
  // Names that fit no card of a partly read board, each once (1.14.5). A name
  // that fits more than one card is not a pick whose card was not read.
  function unread(names,cards){
    const out=new Map();
    for(const x of names||[]){
      const text=String(x||'').trim();
      if(fold(text).replace(/[. ]/g,'').length<3||nameMatch(text,cards)||cards.filter(c=>nameMatch(text,[c])).length)continue;
      out.set(fold(text),text);
    }
    return [...out.values()];
  }
  // Once every winner is read, every other card of the board missed.
  function allRead(s){
    const w=s.winners,results={};
    if(w&&w.count!=null&&w.cleared.size===w.count&&!w.strange.size)
      for(const c of s.board.cards)if(!w.cleared.has(token(c)))results[token(c)]={result:'missed',from:'winners'};
    return results;
  }
  // ROUND N CLEARED (1.14.4): its ladder names every pick of the run so far,
  // and each of them cleared. A rung's names count when they fit exactly as
  // many of its cards as it asks for. Only for the live run at round N, so a
  // screen Lens read after the next board never reaches back.
  function cleared(info){
    const n=info?.round;
    // 1.14.5 (round-label audit A, N1): ROUND 0 CLEARED is the game's own
    // off-by-one after R1 (Dec 20, 1:53 PM): the open run's R1 was passed. It
    // is proof for roundOf only; nothing is written to the book.
    if(n===0){
      const s=run&&!run.lost&&!run.cashed&&run.round===1?states.get(run.id+'/1'):null;
      if(s&&s.run===run.id)s.roundCleared=true; // no open run: nothing to mark (recheck N3)
      return;
    }
    if(!Number.isInteger(n)||!Ladder.board(n))return;
    if(pending?.round===n)flush();
    const r=[run,last].find(r=>r&&r.round===n&&!r.lost&&!r.cashed&&states.get(r.id+'/'+n)?.run===r.id);
    if(!r)return;
    states.get(r.id+'/'+n).roundCleared=true; // the game says round n was passed (roundOf)
    // Round-label audit B, S2: the banner one behind the round at the top (Lens
    // sends no ladder: it may be behind too). The next board may be shown low.
    if(info.behind){states.get(r.id+'/'+n).behind=true;return;}
    for(const {round,names} of info.ladder||[]){
      if(!Number.isInteger(round)||round<1||round>n)continue;
      const s=states.get(r.id+'/'+round);
      if(!s?.run||s.key!==r.keys.get(round))continue;
      const found=[...new Set((names||[]).map(x=>nameMatch(x,s.board.cards)).filter(Boolean).map(token))];
      const rest=s.board.partial?unread(names,s.board.cards):[];
      if(found.length+rest.length!==s.need)continue;
      tell(s,found,Object.fromEntries(found.map(t=>[t,{result:'cleared',from:'ladder'}])),null,
        rest.map(name=>({name,result:'cleared',from:'ladder'})));
    }
  }
  // The end screen's ladder: the names on each rung, gathered over its frames.
  function ladder(rows){
    if(!ending)return;
    for(const {round,names} of rows||[])if(Ladder.board(round))for(const n of names||[])(ending.ladder[round]??=new Set()).add(n);
    if(ending.result)sendEnd(ending);
  }
  // Lens counted the end screen: rounds won, cashed out or not, the payout.
  function counted(e){
    const end=ending;
    if(!end||end.screen!=null&&end.screen!==e.screen)return;
    end.screen=e.screen;
    // free: the payout is the free-play multiplier ("2X" is 2), not dollars.
    end.result={won:e.won,outcome:e.cashed?'cashed':'lost',payout:e.payout,...e.free?{free:true}:{}};
    sendEnd(end);
  }
  function sendEnd(end){
    const r=end.run,picks={},unplaced={};
    for(const [n,names] of Object.entries(end.ladder)){
      const s=states.get(r.id+'/'+n);
      if(!s)continue;
      const found=[...new Set([...names].map(x=>nameMatch(x,s.board.cards)).filter(Boolean).map(token))];
      if(found.length===s.need)picks[n]=found;
      // 1.14.5: names on a partly read board's rung whose card was not read.
      const rest=s.board.partial?unread([...names],s.board.cards):[];
      if(rest.length&&found.length+rest.length===s.need){picks[n]=found;unplaced[n]=rest;}
    }
    const value={op:'ended',run:{id:idNow(r.id)},...end.result,picks,...Object.keys(unplaced).length?{unplaced}:{},doubt:doubtOf(r.id)};
    const text=JSON.stringify(value);
    if(text===end.sent)return;
    end.sent=text;
    whenLinked(()=>ask({...value,run:{id:idNow(r.id)}}).then(reply=>{
      if(reply.error)return;
      r.lost=reply.outcome==='lost';r.cashed=reply.outcome==='cashed';
      for(const slot of ['live','board']){const t=current(slot);if(t?.run===r.id&&t.reply)load(slot,t,{op:'lookup'});}
    }));
  }
  // The odds the panel shows for the live board. A card keeps its last rated
  // reading while it is scrolled out of view.
  function shown(cards,round,line,metric,both){
    const s=live;
    if(!s?.run||held||partial||s.board.round!==round||s.board.line!==line||cards.length!==10)return;
    const mine=s.board.cards.map(token).sort().join(',');
    if(cards.map(x=>token(x.card)).sort().join(',')!==mine)return;
    s.odds??={};
    for(const x of cards){
      const v={typical:x.typical??null,h:x.h??null,est:x.est??null,w:x.w??null,w_games:x.w_games??null,n:x.n??null,over:x.over??null,mark:x.mark||'',
        cushion:x.cushion??null};
      if(v.typical!=null||v.h!=null||!s.odds[token(x.card)])s.odds[token(x.card)]=v;
    }
    const value={cards:s.odds,metric:metric??null,both:both??null},text=JSON.stringify(value);
    if(text===s.oddsSent)return;
    s.oddsSent=text;
    whenLinked(()=>ask({op:'odds',board:strip(s.board),run:{id:s.run=idNow(s.run)},odds:value}));
  }
  // A frame that did not confirm the whole board withdraws the overlay tag too.
  // One frame without a board can be a bad read. Results or two such frames end it.
  const frame=window.liveFrame;
  window.liveFrame=(rows,round,reset,...rest)=>{
    if(reset)flush(); // 1.14.5: a results screen: the round on screen has ended
    blanks=!rows.length&&!Ladder.board(round)?blanks+1:0;
    // The next game's board: a later end screen is no longer this one's.
    if(ending&&!reset&&rows.length>=3&&Ladder.board(round))ending.left=true;
    if(reset||blanks>1)over=true;
    if(reset)ended=true;
    if(reset||!Ladder.board(round))lapse=true;
    kept=false;
    const out=frame(rows,round,reset,...rest);
    if(!kept)steady(false); // neither confirmed the board nor nearly did
    if(held||!live)mark('live');
    return out;
  };
  return {
    tag,
    status,
    unsolved,answer,
    sightLive:(cards,line,round,picks,ordered)=>sight('live',{cards,line,round,picks,ordered}),
    sightBoard:(cards,line,round,picks,review)=>{const b={cards,line,round,picks,review:!!review};sight('board',review?asLive(b):b);},
    // A changed or unreadable frame takes the claim down until it is read again.
    holdLive(){held=true;partial=differs=null;show('live');},
    // Fewer than ten cards are current. top: reading started at the top.
    glimpse:(cards,line,round,picks,ordered)=>glimpse({cards,line,round:roundOf(round,picks,cards,line),picks,ordered}),
    // b (1.14.5): every card read so far on this board, current or not.
    progress(read,top,b){
      partial={read,top};
      if(b)hold({...b,round:roundOf(b.round,b.picks,b.cards,b.line)});
      show('live');
    },
    // A round header can be readable before all ten cards are. Going back to R1
    // after results, or to an earlier round twice, means another run has started.
    // picks (1.14.5): "Make 1 pick" under Round 1 is a later round (roundOf).
    // cards (round-label audit A, L2): the cards on this frame, so the board read
    // again keeps its round here too, as in sight.
    seenRound(round,picks,cards){
      // 1.14.5 (round-label audit B, S1): a "Make 1 pick" board under Round 1
      // with no proof has no round. It says nothing about the open run, which
      // stays open, so the game's GAME OVER can still settle it.
      const was=round;
      round=roundOf(round,picks,cards);
      if(was&&!round)return;
      if(pending&&round===pending.round+1)flush(); // the round before ended unread
      if(!run)return;
      back=round<run.round?back+1:0;
      const replay=round===1&&run.round===1&&run.recorded&&lapse;
      // 1.14.5 (short-board audit A, S1): R1 read only in part, then again after
      // a results screen with at least two of its players: the same board, so
      // flush can save the cards together. A new game's R1 is a fresh draw.
      const s=states.get(run.id+'/'+run.round);
      // The results screen was then inside the round: later frames of the
      // board, with other cards of it, keep the run too (recheck S1b).
      const same=round===1&&run.round===1&&s?.board.partial&&(cards||[]).filter(c=>s.board.cards.some(k=>k.pid===c.pid)).length>=2;
      if(same){over=ended=lapse=false;return;}
      if(over&&(round===1||round<run.round)||back>1||replay){restarted=back>1||ended;run=null;}
    },
    // Cards that are not among the ten. Beside known ones they are misread.
    strangers(n,total){
      strange=n&&n===total?strange+n:0;
      if(strange>1)broken=restarted=true;
    },
    // An end screen not yet counted when Live breaks stays this run's only if
    // it counts now (Lens settles it on the break); after that a Game Over read
    // again is another screen, which never settles this run.
    interrupted(){broken=cut=true;if(ending&&!ending.result)ending.left=true;},
    // The game's Game Over summary (Lens reads "N OF 8" and the payout). That
    // game is over: the next board starts a new run, never joined onto this
    // one, so an unlogged R1 loss is never marked passed. Nothing is inferred.
    gameOver(){
      flush(); // 1.14.5: the last round, if it was only partly read
      // With no run open, an end screen after the next game's boards belongs to
      // a game the book never followed: it never settles the run before.
      if(run)ending={run,ladder:{},screen:null,result:null,sent:'',left:false};
      else if(ending?.left)ending=null;
      over=ended=lapse=restarted=true;run=null;
    },
    screen,
    ladder,
    cleared,
    ended:counted,
    shown,
    nameMatch,
    // Your picks by player and era, and how you broke ties (read only).
    players:()=>new Promise(done=>whenLinked(()=>ask({op:'players'}).then(done))),
    // Your real odds by round (read only, 1.14.4).
    rounds:()=>new Promise(done=>whenLinked(()=>ask({op:'rounds'}).then(done))),
  };
})();
