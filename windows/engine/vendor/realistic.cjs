// The panel's "Typical this round" chance, called Realistic here, and its cash-out tip. View-only arithmetic for the panel:
// neither one ranks a card, marks a card or reaches the overlay.
const Realistic=(()=>{
  const C=typeof module==='undefined'?Chalk:require('./model.cjs');
  const L=typeof module==='undefined'?Ladder:require('./ladder.cjs');
  // Every number behind both, in one place. The first group is provisional, from the
  // project's odds research. overlay/score_fair.py scores it and says how to refit it.
  const tuning=Object.freeze({
    draws:1000,
    pace:Object.freeze({shift:.2,sd:2.9}),      // the game's own pace, seen from ours
    defense:Object.freeze({shift:-.2,sd:.4}),   // and its defensive rating
    minutes:Object.freeze([.6155,1.1129,1]),    // how often a Low, Med and High game is dealt
    pull:2.2057,                                // how closely the deal keeps to its target
    target:Object.freeze([null,1.8713,.4824,.3967,.2895,.0953,-.3503,-.6758,-.3134]), // R1 to R8, log odds
    extreme:.02,                                // the deal sees no rate below this or above 1 - this
    reserve:20, // Play safe: what else the player has, in entries. Less is more careful
    margin:.05, // the tip waits until the best card is this far short. The fair set has about
                // 115 cards that Realistic put at 35% to 65%, good to 5 points either way
    sharpFrom:5, // 1.14.4: from R5 no margin. The top badge runs 6-9 points high there
                 // (Dec 19-20), so a badge under the need is already short (both math checks)
    // The usual Realistic of the best card in each round, for the rounds above. From
    // overlay/round_odds.py and the recorded boards. Tests compare the two. The
    // shown best, so it runs high as a chance of passing: not used for the needs.
    usualBest:Object.freeze([null,null,0.681,0.6499,0.6348,0.5862,0.4706,0.4706,0.4706]),
    // How often the top pick really passed each round, R2 to R8, on the Dec 19-20
    // night (254 games, top badge every game): 129/200, 81/125, 51/82, 27/51 and
    // R6-R8 pooled 13/36. The look-ahead behind every need (1.14.4: math check and
    // the every-number audit; usualBest put Max EV 5-10 points too low). Refit
    // after the 1,000-run test.
    pickPass:Object.freeze([null,null,129/200,81/125,51/82,27/51,13/36,13/36,13/36])
  });
  const {probability,leastMatches}=L,logit=p=>Math.log(p/(1-p));

  // One player-era as the deal sees it: for every game the chance of each of the nine
  // pace and defense labels that it may have. They are kept as alias tables. Cell k
  // is drawn evenly and gives label 2k below its split and label 2k + 1 above it.
  const decks=new WeakMap();
  function deck(player){
    let d=decks.get(player);
    if(d)return d;
    const {pace,defense,minutes}=tuning,games=player.games.filter(C.counted),n=games.length,cut=player.cut;
    d={n,label:new Uint8Array(18*n),split:new Float64Array(9*n),points:new Float64Array(n),weight:new Float64Array(n),values:new Map()};
    games.forEach((g,i)=>{
      const p=C.bandOdds(g.paceValue+pace.shift,cut.pace_med,cut.pace_fast,pace.sd);
      const q=C.bandOdds(g.drtg+defense.shift,cut.def_avg,cut.def_weak,defense.sd);
      const m=C.bands.minutes.indexOf(g.minutes),cells=[];
      for(let a=0;a<3;a++)for(let b=0;b<3;b++)cells.push([p[a]*q[b],9*a+3*b+m]);
      // Fill the smallest cell up with the largest until each holds one ninth.
      for(let k=0;k<9;k++){
        cells.sort((x,y)=>x[0]-y[0]);
        const [odds,label]=cells.shift(),last=cells.at(-1),part=Math.min(1,9*odds);
        d.split[9*i+k]=last?part:1;
        d.label[18*i+2*k]=label;
        d.label[18*i+2*k+1]=last?last[1]:label;
        if(last)last[0]-=(1-part)/9;
      }
      d.points[i]=g.points;d.weight[i]=minutes[m];
    });
    decks.set(player,d);
    return d;
  }
  // The same card always draws the same numbers (mulberry32 from this state).
  function seeded(...parts){
    let a=2166136261;
    for(const v of parts)a=Math.imul(a^v,16777619);
    return a;
  }
  // The game deals cards whose chance is near a target for the round, so a card that
  // looks far better or worse than that is often one whose labels we read differently.
  // Each draw labels every game of the player again, within what the labels leave open,
  // and weighs the shown combination by how likely the deal was to pick it. The result
  // is its average clear rate under those weights. Null when no draw could deal it.
  function simulate(player,card,line,round,draws=tuning.draws){
    const {n,label,split,points,weight}=deck(player),{pull,extreme}=tuning,target=tuning.target[round];
    const won=weight.map((w,i)=>points[i]>line?w:0);
    const shown=9*C.bands.pace.indexOf(card.pace)+3*C.bands.defense.indexOf(card.defense)+C.bands.minutes.indexOf(card.minutes);
    const games=new Float64Array(27),over=new Float64Array(27);
    let state=seeded(player.id,player.era,2*line,round),mass=0,cleared=0;
    for(let j=0;j<draws;j++){
      games.fill(0);over.fill(0);
      for(let i=0;i<n;i++){
        state=state+0x6D2B79F5|0;
        let t=Math.imul(state^state>>>15,1|state);
        t=t+Math.imul(t^t>>>7,61|t)^t;
        const u=((t^t>>>14)>>>0)*9/4294967296,k=u|0,h=label[18*i+2*k+(u-k<split[9*i+k]?0:1)];
        games[h]+=weight[i];over[h]+=won[i];
      }
      if(!games[shown])continue;
      let all=0,own=0;
      for(let h=0;h<27;h++)if(games[h]){
        const q=Math.min(1-extreme,Math.max(extreme,over[h]/games[h]));
        const s=games[h]*Math.exp(-pull*(logit(q)-target)**2);
        all+=s;
        if(h===shown)own=s;
      }
      mass+=own/all;cleared+=own/all*over[shown]/games[shown];
    }
    return mass?cleared/mass:null;
  }
  // Null without a round from 1 to 8, a history, a line or readable hints: there is no
  // deal to look at then, and the panel shows nothing.
  function rate(player,card,line,round){
    if(!player?.cut||!player.games||!L.board(round)||!C.validLine(line)||Object.keys(C.bands).some(k=>!C.bands[k].includes(card[k])))return null;
    const {values}=deck(player),key=[card.pace,card.defense,card.minutes,line,round].join();
    if(!values.has(key))values.set(key,simulate(player,card,line,round));
    return values.get(key);
  }
  // Whole percent, halves up. Every number on show goes through here, and the
  // star's ranking uses the same one (Ladder.whole).
  const whole=L.whole;

  // What being on each payout is worth with the choice to go on, in entries, when
  // every later stop is chosen well. Going on from r means passing r + 1 first.
  // Max EV: the average. Play safe: the sure payout that feels the same to a player
  // who minds losing it, by the logarithm of everything they would have then.
  const pays=L.cash.map(v=>v/500),feels=x=>Math.log(tuning.reserve+x);
  function worth(mode,usual=tuning.pickPass){
    const value=pays.slice(),safe=mode==='safe';
    value[0]=null;
    for(let r=7;r>0;r--){
      const p=usual[r+1],next=value[r+1];
      value[r]=safe?Math.exp(Math.max(feels(pays[r]),p*feels(next)+(1-p)*feels(0)))-tuning.reserve:Math.max(pays[r],p*next);
    }
    return value;
  }
  // The least chance of passing this round at which going on is as good as the cash.
  function needs(mode,round,usual){
    const now=pays[round-1],next=worth(mode,usual)[round];
    return mode==='safe'?(feels(now)-feels(0))/(feels(next)-feels(0)):now/next;
  }
  // The cash-out tip, judged the way the player chose.
  // cards: ten {n, chance, read}. n: matched games. chance: Realistic. read: name,
  // years, hints and PPG are known.
  // solved: the ladder book knows a card that clears this exact board, or holds a
  // conflict about it. Only false lets a tip through. Null means no suggestion,
  // which is not a reason to stay in.
  function cashOut(mode,round,cards,solved,usual){
    if(!L.board(round)||round===1||mode!=='safe'&&mode!=='ev'||solved!==false||cards?.length!==10||cards.some(c=>c?.read!==true))return null;
    // Cards with fewer than 5 matched games never carry the star, so not here either.
    const rated=cards.filter(c=>Number.isSafeInteger(c.n)&&c.n>=leastMatches&&probability(c.chance));
    if(!rated.length)return null;
    const chance=Math.max(...rated.map(c=>c.chance)),least=needs(mode,round,usual);
    return chance<=least-margin(round)&&chance<least?{mode,round,hold:pays[round-1],chance,needs:least}:null;
  }
  // How far short the best card must be before the tip speaks: 5 points in R2-R4, none from R5.
  const margin=round=>round>=tuning.sharpFrom?0:tuning.margin;
  return {tuning,simulate,rate,whole,worth,needs,margin,cashOut};
})();
if(typeof module!=='undefined')module.exports=Realistic;
