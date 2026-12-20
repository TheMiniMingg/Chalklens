// Model and input parsing have no access to the UI, network, or clipboard.
// 2,365 games from 2000-05 were stored in whole minutes. Where the true playing
// time is within two minutes of that and falls in another Minutes band, use it
// (plus two bigger fixes confirmed by Basketball-Reference; see true_minutes.py). The
// game's own cards follow exact time. Set this to false if a revealed card ever shows otherwise.
const USE_TRUE_MINUTES_2000_05 = true;
const Chalk = (() => {
  const bands = {pace:['Slow','Med','Fast'], defense:['Elite','Avg','Weak'], minutes:['Low','Med','High']};
  const samples = {rs:'Regular season · 5+ min', research:'RS · no known exits', six:'6+ minutes · RS',
                   finishers:'Finishers · RS', both:'Regular + playoffs', po:'Playoffs'};
  const norm = s => String(s || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const eraLabel = start => start ? start+'–'+(start+5) : 'Check years';
  const validLine = line => Number.isFinite(line) && line >= 0 && line <= 100 && Number.isInteger(line*2);
  const mean = rows => rows.length ? rows.reduce((s,g)=>s+g.points,0)/rows.length : null;
  // Cards average regular-season games of 5+ minutes, so the default sample
  // does too. The game floors count those games over the whole player-era.
  const limits=Object.freeze({seconds:300,flagGames:20,estimateGames:5,sdGames:2,weightedGames:10,leastWeight:1});
  // How far the card's own pace and defense values sit from ours (SD).
  const spreads=Object.freeze({pace:2.9,defense:.4});
  const counted=g=>g.phase==='RS' && g.secs>=limits.seconds;
  const gradeDefense=(v,cut)=>bands.defense[Number(v>=cut.def_avg)+Number(v>=cut.def_weak)];
  const gradeMinutes=(secs,cut)=>bands.minutes[Number(secs/60>=cut.min_med)+Number(secs/60>=cut.min_high)];

  // For 2020-25 the cards follow NBA.com's season defensive ratings. The stored
  // games keep our own rating and whole minutes. The official rating and the true
  // playing time replace them here, for tracked and on-demand players alike.
  function prepare(data,trueMinutes=USE_TRUE_MINUTES_2000_05) {
    const official=data.nbaDefense;
    const roster=data.roster.map(entry=>{
      const games = entry.games.map(([date,team,opp,site,points,secs,paceValue,drtg,pace,defense,minutes,phase,end,research,finishers,six,...box])=>{
        if (end <= entry.era || end > entry.era+5) throw Error('Unexpected season');
        const shots=box.length===6 && box.every(x=>Number.isInteger(x) && x>=0)?box:null;
        if(entry.era===2020){
          drtg=official?.[end]?.[opp];
          if(!Number.isFinite(drtg))throw Error('No NBA.com defensive rating for '+opp+' '+end);
          defense=gradeDefense(drtg,data.thresholds[2020]);
        }
        if(trueMinutes && entry.era===2000){
          if(!data.trueMinutes)throw Error('True minutes missing');
          const [stored,seconds]=data.trueMinutes[entry.id]?.[date]??[];
          if(seconds!=null){
            if(stored!==secs)throw Error('Stored minutes changed for '+entry.name+' '+date);
            secs=seconds;
            minutes=gradeMinutes(secs,data.thresholds[2000]);
          }
        }
        return {shots,date,team,opp,site,points,secs,paceValue,drtg,pace,defense,minutes,phase,end,research,finishers,six};
      });
      return {...entry,games,ppg:mean(games.filter(counted)),cut:data.thresholds?.[entry.era]};
    });
    return {...data,roster};
  }
  function inSample(g, sample) {
    if (sample==='both') return true;
    if (sample==='po') return g.phase==='PO';
    if (sample==='rs') return counted(g);
    return g.phase==='RS' && ['six','finishers','research'].includes(sample) && !!g[sample];
  }
  const indices=new WeakMap();
  const stripSuffix=name=>String(name).replace(/\s+(?:jr|sr|ii|iii|iv)\.?$/i,'');
  function findPlayer(roster,name,era,fromImage=false) {
    let index=indices.get(roster);
    if(!index || index.length!==roster.length){
      const exact=new Map(), aliases=new Map();
      const add=(map,k,p)=>map.set(k,map.has(k) && map.get(k)?.id!==p.id ? null:p);
      for(const p of roster){
        const key=p.era+'/';
        add(exact,key+norm(p.name),p);
        add(aliases,key+norm(stripSuffix(p.name)),p);
        if(p.id===2403)add(aliases,key+'nene',p);
      }
      indices.set(roster,index={exact,aliases,length:roster.length});
    }
    const prefix=norm(name), key=era+'/'+prefix;
    const clipped=/(?:…|\.(?:\s*\.)+)\s*$/.test(name);
    if(!clipped) {
      if(index.exact.has(key))return index.exact.get(key);
      if(index.aliases.has(key))return index.aliases.get(key);
    }
    // Cards may end with an ellipsis. Vision sometimes drops those dots.
    // Require an exact first token and a substantial surname prefix, then
    // check uniqueness over the entire era, including unloaded players.
    const words=String(name).trim().split(/\s+/);
    if(!clipped && (!fromImage || prefix.length<14))return null;
    if(words.length<2 || prefix.length<9 || norm(words[1]).length<(clipped?4:6) || /\d/.test(name))return null;
    const first=norm(words[0]);
    let match=null;
    for(const p of roster) {
      if(p.era!==era || norm(p.name.split(/\s+/)[0])!==first || !norm(p.name).startsWith(prefix))continue;
      if(match && match.id!==p.id)return null;
      match=p;
    }
    return match;
  }
  function missingHistory(roster,directory,cards) {
    const pending=new Map();
    for (const c of cards) {
      if (!c.pid || findPlayer(roster,c.name,c.era)) continue;
      const match=findPlayer(directory,c.name,c.era);
      if (match?.id===c.pid) pending.set([c.pid,c.era].join('/'),[c.pid,c.era]);
    }
    return [...pending.values()];
  }
  function summary(games,line) {
    const n=games.length, over=games.filter(g=>g.points>line).length;
    const push=games.filter(g=>g.points===line).length;
    return {n, over, push, under:n-over-push, rate:n ? over/n : null, mean:mean(games)};
  }
  // Descriptive sensitivity only. A whole season can contain many related
  // games. No assumption that the games are independent or drawn uniformly.
  function seasonSensitivity(games,line) {
    const years=[...new Set(games.map(g=>g.end))].sort();
    const rates=years.length<2 ? [] : years.map(year=>
      summary(games.filter(g=>g.end!==year),line).rate);
    return {seasons:years.length,low:rates.length?Math.min(...rates):null,
            high:rates.length?Math.max(...rates):null};
  }
  // One vote per rated card. An actual 0/n belongs in the distribution.
  function coverage(rows) {
    const rated=rows.filter(r=>r?.n>0 && Number.isFinite(r.rate));
    const values=rated.map(r=>r.rate).sort((a,b)=>a-b);
    const n=values.length;
    return {rated:n,unrated:rows.length-n,thin:rated.filter(r=>r.n<10).length,
            median:n?(values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2:null};
  }
  // Sum makes and attempts before taking ratios. The old on-demand logs have
  // no boxes. A recorded 0/0 is still a covered game.
  function shooting(games) {
    const totals=[0,0,0,0,0,0];
    let covered=0;
    for(const g of games){
      if(!g.shots)continue;
      covered++;
      for(let i=0;i<6;i++)totals[i]+=g.shots[i];
    }
    function split(made,attempts){
      return {made:covered?made:null,attempts:covered?attempts:null,
        rate:attempts?made/attempts:null, small:covered>0 && (covered<10 || attempts<30)};
    }
    const [m,a,t,b,f,c]=totals;
    return {covered,n:games.length,fg:split(m,a),two:split(m-t,a-b),three:split(t,b),ft:split(f,c)};
  }
  function similarity(g,card){
    const distance=Math.abs(bands.pace.indexOf(g.pace)-bands.pace.indexOf(card.pace))+
                   Math.abs(bands.defense.indexOf(g.defense)-bands.defense.indexOf(card.defense));
    return (2/3)**distance;
  }
  // Probability of strictly clearing for ONE shot mix, with the exact
  // pool's conversion rates. Track only scores still at or below the line.
  function shotTail(box,shots,line) {
    const [,fga,,threes,,fta]=box;
    const top=Math.floor(line);
    if(2*fga+threes+fta<=top)return 0;
    const dist=new Float64Array(top+1);
    dist[0]=1;
    let reach=0, cleared=0;
    for(const [attempts,points,p] of [[fga-threes,2,shots.two.rate],
      [threes,3,shots.three.rate],[fta,1,shots.ft.rate]]){
      for(let i=0;i<attempts;i++){
        for(let k=reach;k>=0;k--){
          const made=dist[k]*p;
          dist[k]-=made;
          if(k+points>top)cleared+=made;
          else dist[k+points]+=made;
        }
        reach=Math.min(reach+points,top);
      }
    }
    return Math.min(1,cleared);
  }

  // The card's PPG only checks that the right player and number were read. It
  // is compared to 0.1, the precision the card prints: "match" within 0.1,
  // "near" up to 1 point, "check" beyond that, "missing" with nothing to compare.
  function ppgCheck(card,player){
    if(!Number.isFinite(card.ppg)||!Number.isFinite(player?.ppg))return {state:'missing',known:null,gap:null};
    const tenths=v=>Math.round(v*10), known=tenths(player.ppg);
    const gap=Math.abs(tenths(card.ppg)-known);
    return {state:gap<=1?'match':gap<=10?'near':'check',known:known/10,gap:gap/10};
  }

  // Standard normal distribution function. The series and the continued
  // fraction are both exact to double precision where they are used.
  function normal(z){
    const x=Math.abs(z)/Math.SQRT2;
    let tail;
    if(x<3){
      let term=x,sum=x;
      for(let n=1;n<200 && Math.abs(term)>1e-17;n++){term*=-x*x/n;sum+=term/(2*n+1);}
      tail=.5-sum/Math.sqrt(Math.PI);
    }else{
      let f=0;
      for(let n=60;n;n--)f=n/2/(x+f);
      tail=Math.exp(-x*x)/Math.sqrt(Math.PI)/(x+f)/2;
    }
    return z<0?tail:1-tail;
  }
  // The chance that the card would print each of the three bands for a game
  // whose value we put at x. The three always add up to 1.
  function bandOdds(x,lo,hi,sd){
    const a=normal((lo-x)/sd), b=normal((hi-x)/sd);
    return [a,b-a,1-b];
  }
  const gameOdds=new WeakMap(); // independent of the card and the line
  function hintOdds(g,cut){
    let odds=gameOdds.get(g);
    if(!odds){
      odds={cut,pace:bandOdds(g.paceValue,cut.pace_med,cut.pace_fast,spreads.pace),
        defense:bandOdds(g.drtg,cut.def_avg,cut.def_weak,spreads.defense)};
      gameOdds.set(g,odds);
    }
    if(odds.cut!==cut)throw Error('Mixed era cutoffs');
    return odds;
  }
  // W: every same-minutes game counts by the chance that its pace and defense
  // would have printed this card's hints. n is the sum of those weights.
  function weighted(sameMin,card,cut,count,line){
    const pace=bands.pace.indexOf(card.pace), defense=bands.defense.indexOf(card.defense);
    if(!cut)return {rate:null,n:0,small:true,reason:'Cutoffs unavailable'};
    let n=0,over=0;
    for(const g of sameMin){
      const odds=hintOdds(g,cut), weight=odds.pace[pace]*odds.defense[defense];
      n+=weight;
      if(g.points>line)over+=weight;
    }
    const small=n<limits.weightedGames;
    const reason=count<limits.estimateGames?tooFew:n<limits.leastWeight?'Under 1 weighted game':null;
    return {rate:reason?null:Math.min(1,over/n),n,small,reason};
  }
  const tooFew='Fewer than '+limits.estimateGames+' games of 5+ minutes';

  // Only the anchor looks beyond the three-hint matches: it is the mean of all
  // same-minutes games in the sample. All shot attempts, conversion rates and
  // observed clears come from the same exact three-hint candidate set.
  function assess(games,exact,ppg,count,line){
    const shots=shooting(games);
    const n=exact.n;
    const small=n<10 || [shots.two,shots.three,shots.ft].some(s=>s.attempts>0 && s.small);
    const info={shots,ppg,rate:null,matches:n,small};
    if(!n)return {...info,reason:'No matching history'};
    if(count<limits.estimateGames)return {...info,reason:tooFew};
    if(!shots.covered)return {...info,reason:'Shooting unavailable'};
    if(shots.covered!==n)return {...info,reason:'Incomplete shooting history'};
    if(n<3 || shots.fg.attempts<30)return {...info,reason:'Small shooting sample'};
    const simulated=meanTail(games,shots,line);
    // Three equivalent games at the same-minutes mean. Logistic SD of 8
    // points is a fixed heuristic. A tied score never clears.
    const anchor=1/(1+Math.exp((Math.floor(line)+.5-ppg)*Math.PI/(8*Math.sqrt(3))));
    const blend=rate=>(n*rate+3*anchor)/(n+3);
    return {...info,simulated,anchor,withoutShooting:blend(exact.rate),
      rate:blend((exact.rate+simulated)/2)};
  }
  function meanTail(games,shots,line){
    return games.reduce((sum,g)=>sum+shotTail(g.shots,shots,line),0)/games.length;
  }
  // Only the selected player's same-era, same-minutes games enter this kernel.
  // Outcomes and the line never influence similarity or candidate membership.
  function estimate(sameMin, card, line) {
    let mass=0, hits=0, matches=0;
    for (const game of sameMin) {
      const weight=similarity(game,card);
      if (weight===1) matches++;
      mass+=weight;
      if (game.points>line) hits+=weight;
    }
    return matches && matches<sameMin.length ? hits/mass : null;
  }
  function analyze(roster, card, line, sample='rs') {
    const player=findPlayer(roster,card.name,card.era);
    if (!card.era) return {error:'Check era'};
    if (!player || card.pid!==player.id) return {error:card.pid?'History unavailable':'Check name / era'};
    if (Object.keys(bands).some(k=>!bands[k].includes(card[k]))) return {error:'Check hints',player};
    if (!validLine(line)) return {error:'Set line',player};
    const all=player.games.filter(g=>inSample(g,sample));
    const sameMin=all.filter(g=>g.minutes===card.minutes);
    const samePace=sameMin.filter(g=>g.pace===card.pace);
    const games=samePace.filter(g=>g.defense===card.defense);
    const exact=summary(games,line);
    const base=summary(all,line);
    const minutes=summary(sameMin,line);
    const count=player.games.filter(counted).length; // games of 5+ minutes in the era
    const assessment=assess(games,exact,minutes.mean,count,line);
    return {player,count,games,exact,assessment,weighted:weighted(sameMin,card,player.cut,count,line),ppg:ppgCheck(card,player),
            base,minutes,withPace:samePace.length,
            paceSample:summary(samePace,line),
            adjusted:estimate(sameMin,card,line), error:exact.n ? null : all.length ? '0 matches' : 'No games'};
  }
  // Dated review only. The full-season DRtg labels can encode later games,
  // so discard the entire target season as well as every later season.
  // Never pass the card PPG, target row or cached full-era means to analyze.
  function analyzeBefore(roster,card,line,sample,date){
    const {pid,name,era,pace,defense,minutes}=card;
    const p=findPlayer(roster,name,era);
    if(!p || p.id!==pid)return {error:'Check name / era'};
    const dates=p.games.filter(g=>g.date===date);
    const target=dates.length===1?dates[0]:null;
    const games=target?p.games.filter(g=>g.end<target.end && g.date<date):[];
    const prior={id:pid,name:p.name,era,games,cut:p.cut,ppg:mean(games.filter(counted))};
    const r=analyze([prior],{pid,name,era,pace,defense,minutes},line,sample);
    if(!target || !r.base?.n){
      r.error=target?'No earlier completed seasons in sample':dates.length?'Ambiguous target date':'Unknown target date';
      if(r.assessment)r.assessment.reason=r.error;
    }
    return r;
  }
  function opponents(games) {
    const counts=new Map();
    for (const g of games) counts.set(g.opp,(counts.get(g.opp)||0)+1);
    return Array.from(counts,([opp,n])=>({opp,n})).sort((a,b)=>b.n-a.n||a.opp.localeCompare(b.opp));
  }
  // A post-reveal lookup never modifies the card, selected sample or counts.
  function checkDate(player,card,date,sample='rs') {
    const matches=player.games.filter(g=>g.date===date);
    if(matches.length!==1)return null;
    const [game]=matches;
    const excluded=[];
    if(!inSample(game,sample))excluded.push('sample');
    for(const k of Object.keys(bands))if(game[k]!==card[k])excluded.push(k);
    return {game,excluded};
  }
  function spread(games) {
    if(games.length<2) return null;
    const avg=mean(games);
    return Math.sqrt(games.reduce((s,g)=>s+(g.points-avg)**2,0)/(games.length-1));
  }
  function ranges(card,cut) {
    const range=(key,a,b)=>{
      const index=bands[key].indexOf(card[key]);
      return index===0 ? '< '+a : index===1 ? a+' to < '+b : '≥ '+b;
    };
    return {minutes:range('minutes',cut.min_med,cut.min_high),pace:range('pace',cut.pace_med,cut.pace_fast),
            defense:range('defense',cut.def_avg,cut.def_weak)};
  }

  const eraPattern=/\b(20[0-9][05])\s*[-–—−~\/]\s*((?:20)?[0-9]{2})\b/;
  function readEra(s) {
    const m=s.match(eraPattern);
    return m && +m[1]+5===(m[2].length===2 ? 2000 : 0)+Number(m[2]) ? Number(m[1]) : null;
  }
  const lineLabel=/\b(?:go\s+over|over|(?:points?|pts?|line)(?:\s+to\s+beat)|line|target(?:\s+line)?)\b/i;
  // Match the entire value, never a numeric prefix of a payout or broken decimal.
  function points(text) {
    const m=text.trim().match(/^(\d{1,3}(?:[.,][05])?)(?:\s*(?:pts?\.?|points?))?$/i);
    const n=m ? Number(m[1].replace(',','.')) : null;
    return validLine(n) ? n : null;
  }
  function resolveLines(values) {
    const lines=new Set(values);
    const conflict=lines.has(null) || lines.size>1;
    return {line:!conflict && lines.size===1 ? [...lines][0] : null,conflict};
  }
  function lineReading(text, below) {
    const match=lineLabel.exec(text);
    if(!match)return [];
    const tail=text.slice(match.index+match[0].length).replace(/^\s*[:=–]?\s*/,'');
    if(!tail && below)return [below()];
    return [points(tail)];
  }
  function lineBelow(label,items) {
    // A bare numeric box and another nearby fragment ("2" + "X", "15" +
    // ".5", or two different values) are not an unambiguous points label.
    const nearby=items.filter(v=>v.cy>label.cy && v.cy-label.cy<5*label.h &&
      Math.abs(v.cx-label.cx)<Math.max(label.w*.9,.05) &&
      /^(?:[.,]?\d|[x×]|[.,]$)/i.test(v.t)).sort((a,b)=>a.cy-b.cy);
    if(!nearby.length || (nearby[1] && nearby[1].cy-nearby[0].cy<=label.h))return null;
    const value=nearby[0];
    if(items.some(b=>/ppg/i.test(b.t) && Math.abs(b.cx-value.cx)<label.w*.6 &&
        Math.abs(b.cy-value.cy)<2.5*label.h))return null;
    return points(value.t);
  }
  function grade(s,key) {
    const word=norm(s);
    if (['medium','med','avg','average'].includes(word)) return bands[key][1];
    return bands[key].find(v=>norm(v)===word) || null;
  }
  function hints(s,fromImage=false) {
    const empty={pace:null,defense:null,minutes:null};
    const hits=s.match(/\b(slow|medium|med|fast|weak|elite|avg|average|low|high)\b/gi)||[];
    const labels=[...s.matchAll(/\b(pace|def(?:ense)?|min(?:utes|s)?)\b/gi)];
    // Only explicitly pasted shorthand can use a positional triple.
    if(!labels.length && !fromImage && hits.length===3)
      return Object.fromEntries(Object.keys(bands).map((k,i)=>[k,grade(hits[i],k)]));
    if(labels.length!==3 || hits.length!==3)return empty;
    const result={};
    for(const m of labels) {
      const key=/^p/i.test(m[0])?'pace':/^d/i.test(m[0])?'defense':'minutes';
      const value=s.slice(m.index+m[0].length).match(/^\W+(\w+)/)?.[1];
      if(key in result || !grade(value,key))return empty;
      result[key]=grade(value,key);
    }
    return result;
  }
  function ppgValue(s) {
    const values=[...s.matchAll(/\b(\d{1,2}[.,]\d)\b/g)].map(m=>Number(m[1].replace(',','.'))).filter(n=>n>=0 && n<60);
    return values.length===1 ? values[0] : null;
  }
  function makeCard(roster,name,era,ppg,labels,fromImage=false) {
    const p=findPlayer(roster,name,era,fromImage);
    return {name:p?.name || name.trim().slice(0,60) || 'Unknown player',pid:p?.id ?? null,era,ppg,...labels};
  }
  // Reject reveal sheets even when an underlying board is still readable.
  const resultSheet=/\b(?:round\s*\d+\s*(?:cleared|winners)|results|winners|players cleared|just missed|current payout|game over|play again|game in progress|skip to 4th quarter|scored \d+ points|fg\s+3pt\s+ft)\b/i;
  function readText(text,roster) {
    if(resultSheet.test(text))return {cards:[],line:null,conflict:false};
    const cards=[];
    for (const row of text.split(/\r?\n/)) {
      const m=row.match(eraPattern);
      if (!m) continue;
      const prefix=row.slice(0,m.index);
      const name=prefix.replace(/^\s*\d{1,2}[.,]\d[, ]+avg\.?\s*ppg[, ]+/i,'').replace(/^\s*\d+[.)]?\s+/,'').replace(/[,|\s]+$/,'');
      const rest=row.slice(m.index+m[0].length);
      cards.push(makeCard(roster,name,readEra(row),ppgValue(rest)??(/ppg/i.test(prefix)?ppgValue(prefix):null),hints(rest.replace(/avg\.?\s*ppg/gi,''))));
    }
    const rows=text.split(/\r?\n/);
    return {cards,...resolveLines(rows.flatMap((row,i)=>lineReading(row,()=>points(rows[i+1]||''))))};
  }

  // Vision boxes use top-left coordinates normalized to image size. Anchor on each
  // printed era, split rows into columns, then parse only inside that card's bounds.
  function readImage(boxes,roster) {
    if(resultSheet.test(boxes.map(b=>b.t).join(' ')))return {cards:[],anchors:[],line:null,conflict:false};
    const items=boxes.map(b=>({...b,t:b.t.trim(),cx:b.x+b.w/2,cy:b.y+b.h/2})).filter(b=>b.t);
    const eras=items.filter(b=>eraPattern.test(b.t));
    const groups=[];
    for (const b of eras.sort((a,b)=>a.cy-b.cy)) {
      let row=groups.at(-1);
      if (!row || Math.abs(row[0].cy-b.cy)>Math.max(b.h,row[0].h)*1.6) {
        row=[]; groups.push(row);
      }
      row.push(b);
    }
    const lines=items.flatMap(b=>{
      const reading=lineReading(b.t,()=>lineBelow(b,items));
      if(!reading.length)return [];
      // Vision may separate a multiplier suffix or a decimal from a merged label.
      if(items.some(v=>v!==b && Math.abs(v.cy-b.cy)<b.h*.75 &&
          Math.abs(v.x-(b.x+b.w))<b.h*2 && /^(?:[x×]$|[.,]?\d)/i.test(v.t)))return [null];
      return reading;
    });
    const cards=[], anchors=[];
    // A pinned line can cover the top half of a card as it scrolls in.
    const headerBottom=Math.max(0,...items.filter(x=>/line to beat|next payout|make [12] picks?/i.test(x.t))
      .map(x=>x.cy+3.8*x.h));
    for (const [rowIndex,row] of groups.entries()) {
      row.sort((a,b)=>a.cx-b.cx);
      for (const [i,b] of row.entries()) {
        // Phone cards have left-aligned years, but right-aligned grades.
        // Estimate the gutter from the separation of the two year labels.
        const spacing=row.length===2 ? row[1].x-row[0].x : 0;
        const pair=spacing>.25 && spacing<.65 && row.every(x=>x.w<spacing*.8);
        // A dragged rectangle need not be centered on the two columns.
        // Preserve the original center seam for an uncropped phone window.
        const seam=pair && Math.abs(row[1].x-.54)>.04 ? row[1].x-.08*spacing : .5;
        // If only one year label survives recognition, the other column's
        // player name and grades must never be used to complete that card.
        const column=pair ? i : b.cx<.5 ? 0 : 1;
        const phone=pair || (row.length===1 && b.w<.28 && Math.abs(b.x-.065-.475*column)<.065);
        const left=phone ? (column ? seam : 0) : i ? (row[i-1].cx+b.cx)/2 : Math.max(0, b.cx-Math.max(.22,b.w*1.55));
        const right=phone ? (column ? 1 : seam) : i+1<row.length ? (row[i+1].cx+b.cx)/2 : Math.min(1,b.cx+Math.max(.22,b.w*1.55));
        const bottom=Math.min(b.cy+12*b.h,(groups[rowIndex+1]?.[0].cy ?? 2)-3*b.h);
        const region=items.filter(x=>x!==b && x.cx>=left && x.cx<right);
        const above=region.filter(x=>x.cy<b.cy-.45*b.h && x.cy>b.cy-4.5*b.h
          && /\p{L}/u.test(x.t) && !/\d|ppg|over|payout|picks?|line|pts|avg|minutes|pace|defense/i.test(x.t))
          .sort((a,c)=>c.cy-a.cy);
        let name=b.t.split(eraPattern)[0].trim() || above[0]?.t || '';
        if (above.length>=2 && !findPlayer(roster,name,readEra(b.t),true)) {
          const combo=[above[0],above[1]].sort((a,c)=>Math.abs(a.cy-c.cy)<b.h*.6 ? a.cx-c.cx : a.cy-c.cy)
            .map(x=>x.t).join(' ');
          if (findPlayer(roster,combo,readEra(b.t),true)) name=combo;
        }
        if(!name || /\d|^(?:x|rewind|chalkboard|how to play|submit|cash out)$/i.test(name))continue;
        const nextPPG=region.filter(x=>x.cy>b.cy && /ppg/i.test(x.t)).map(x=>x.cy);
        const limit=Math.min(bottom,...nextPPG);
        const below=region.filter(x=>x.cy>b.cy+.45*b.h && x.cy<limit);
        const text=below.sort((a,c)=>Math.abs(a.cy-c.cy)<b.h*.65 ? a.cx-c.cx : a.cy-c.cy)
                        .map(x=>x.t).join(' ');
        const ppg=region.filter(x=>x.cy<b.cy-1.5*b.h && x.cy>b.cy-10*b.h
                       && (!phone || (x.y>=headerBottom && x.h>=b.h*.88))
                       && !/over|line|payout|picks?|pts/i.test(x.t) && ppgValue(x.t)!=null
                       && region.some(label=>/ppg/i.test(label.t) && Math.abs(label.cy-x.cy)<4*b.h))
                       .sort((a,c)=>c.cy-a.cy)[0];
        // Use screen coordinates only to place a label in the gap by the printed era.
        // Keep them separate from saved/imported cards and ignore cropped rows.
        const edge=phone ? (seam===.5 ? (column===0 ? .455 : .93) : Math.min(right-.015,b.x+.83*spacing)) : Math.min(right-.015,b.cx+.31);
        // The badge stays between the bottom of the printed name and the first hint row.
        const named=b.t.split(eraPattern)[0].trim()?[]:above.filter(x=>above[0].cy-x.cy<b.h*.6);
        const top=Math.max(...named.map(x=>x.y+x.h));
        const under=Math.min(...below.filter(x=>/\p{L}/u.test(x.t)).map(x=>x.y));
        anchors.push({left:b.x+b.w+.012,right:edge,y:b.cy,height:b.h,
          ...(top>0&&top<b.cy&&under>b.cy&&under<1?{top,bottom:under}:{})});
        cards.push(makeCard(roster,name,readEra(b.t),ppg ? ppgValue(ppg.t) : null,hints(text,true),true));
      }
    }
    return {cards,anchors,...resolveLines(lines)};
  }
  function overlayFrame(boxes,directory,roster,sample='rs') {
    const {cards,anchors,line,conflict}=readImage(boxes,directory);
    // A frame stands alone. Never combine a previous line, player or hint with it.
    const empty={marks:[],missing:[]};
    if(conflict || !validLine(line) || !cards.length || cards.length>10) return empty;
    if(merge([],cards).conflicts)return empty;
    const marks=[], complete=[];
    for(const [i,c] of cards.entries()) {
      if(!c.era || /\d/.test(c.name) || c.name==='Unknown player' || Object.keys(bands).some(k=>!bands[k].includes(c[k])))continue;
      const a=anchors[i];
      if(a.left>=a.right || a.y<=0 || a.y>=1)continue;
      complete.push(c);
      const r=analyze(roster,c,line,sample);
      const group=r.exact;
      // An average more than a point off is a wrong or clipped reading, and
      // the panel asks to check it. A smaller gap is passed on as read. Neither
      // changes this player's matched history.
      const uncertain=c.ppg!=null && r.player && !['match','near'].includes(ppgCheck(c,r.player).state);
      marks.push({...a,line,estimate:r.assessment?.rate??null,small:r.assessment?.small??false,card:uncertain?{...c,ppg:null}:c,reason:r.error,rate:group?.rate??null,over:group?.over??0,n:group?.n??0});
    }
    return {marks,missing:missingHistory(roster,directory,complete)};
  }

  // Each image has its own coordinate system. Merge only after parsing.
  function readBatch(pages,roster) {
    if(pages.some(boxes=>resultSheet.test(boxes.map(b=>b.t).join(' '))))
      return {error:'Results detected. Import only unrevealed cards.'};
    const inputs=pages.map(boxes=>readImage(boxes,roster));
    const lines=resolveLines(inputs.map(p=>p.line).filter(validLine));
    if (pages.length>1 && (lines.conflict || inputs.some(p=>p.conflict))) {
      return {error:'Different lines detected. Open screenshots from just one round.'};
    }
    const cards=inputs.flatMap(p=>p.cards);
    if (merge([],cards).overflow) return {error:'More than 10 cards detected. Check the screenshots and try again.'};
    return {cards,line:lines.line,conflict:inputs.some(p=>p.conflict),
            unreadable:inputs.filter(p=>!p.cards.length).length};
  }

  function merge(existing, incoming) {
    const cards=existing.slice();
    let duplicates=0, overflow=0, conflicts=0;
    for (const c of incoming) {
      const idx=cards.findIndex(old=>norm(old.name)===norm(c.name) && old.era===c.era && c.name!=='Unknown player');
      if (idx<0) {
        if (cards.length<10) cards.push(c); else overflow++;
        continue;
      }
      const prev=cards[idx];
      if (['ppg',...Object.keys(bands)].some(k=>prev[k]!=null && c[k]!=null && prev[k]!==c[k])) {
        conflicts++;
        continue;
      }
      duplicates++;
      const updated={...prev};
      for (const key of ['ppg',...Object.keys(bands)]) updated[key] ??= c[key];
      cards[idx]=updated;
    }
    return {cards,duplicates,overflow,conflicts};
  }
  return {prepare,shooting,shotTail,analyze,analyzeBefore,merge,readImage,overlayFrame,readBatch,readText,readEra,findPlayer,missingHistory,validLine,summary,estimate,
          bands,samples,limits,spreads,counted,gradeDefense,gradeMinutes,trueMinutes:USE_TRUE_MINUTES_2000_05,normal,bandOdds,ppgCheck,eraLabel,norm,opponents,spread,ranges,checkDate,seasonSensitivity,coverage};
})();
if (typeof module!=='undefined') module.exports=Chalk;
