// One record per committed evaluation. Never import a result sheet, target,
// inferred outcome, screenshot, frame position, or raw text into the journal.
const Journal = (() => {
  const L=typeof module==='undefined'?Ladder:require('./ladder.cjs');
  const model=typeof module==='undefined'?Chalk:require('./model.cjs');
  const prefix='chalk.lens.evaluation.1.';
  const method='H/Est/W 2 · strict over · RS 5+ min · matched shot tails · logistic SD 8 on the same-minutes mean · prior 3 · '+
    'W band SD '+model.spreads.pace+' pace, '+model.spreads.defense+' defense · NBA.com defense 2020–25'+(model.trueMinutes?' · true minutes 2000–05':'');
  // Boards saved by earlier versions stay readable, checked by their own rules:
  // every regular-season game, our own ratings and the era PPG as the anchor.
  const earlier='H/Est 1 · strict over · matched shot tails · logistic SD 8 · prior 3';
  const fields=['name','pid','era','ppg','minutes','pace','defense'];
  const cardOf=c=>Object.fromEntries(fields.map(k=>[k,c[k]??null]));
  const columns=['date','team','opp','site','points','secs','paceValue','drtg','pace','defense','minutes','phase','end','shots'];
  const encode=g=>columns.map(k=>g[k]);
  const decode=g=>Object.fromEntries(columns.map((k,i)=>[k,g[i]]));
  function freezeResult(r,cut){
    if(!r.exact)return {error:r.error};
    const {exact,base,minutes,paceSample,assessment,weighted,count,error}=r;
    return {exact,base,minutes,paceSample,assessment,weighted,count,error,cut,rows:r.games.map(encode)};
  }
  function readResult(value){
    if(!value.rows)return value;
    return {...value,games:value.rows.map(decode),withPace:value.paceSample.n};
  }
  // Only use counts, never a rounded percentage, a projected score or a
  // substitute denominator. This is an iid binomial reference for H alone.
  function wilson(over,n){
    if(!Number.isSafeInteger(n)||n<1||!Number.isSafeInteger(over)||over<0||over>n)return null;
    const z=1.959963984540054, p=over/n;
    const mid=over+z*z/2, half=z*Math.sqrt(n*p*(1-p)+z*z/4);
    return [over===0?0:(mid-half)/(n+z*z),over===n?1:(mid+half)/(n+z*z)];
  }
  // Rebuild only a comparison. Never pick an identity using the historical
  // fraction, an outcome, a team, a PPG value or a similar surname.
  function reconstruct(C,roster,offer,line){
    if(!offer.era||!offer.name||!C.validLine(line))return null;
    const p=C.findPlayer(roster,offer.name,offer.era);
    if(!p||(offer.pid!=null && offer.pid!==p.id))return null;
    const card={...cardOf(offer),name:p.name,pid:p.id,defense:offer.defense==='Med'?'Avg':offer.defense};
    const result=C.analyze(roster,card,line,'rs');
    return result.exact?{card,result}:null;
  }
  // Compare the live presentation to the panel scorer before attaching
  // evidence. A missing/changed score cannot be silently backfilled.
  function capture(card,r,cut,live){
    const entry={...cardOf(card),result:freezeResult(r,cut)};
    if(live){
      const {n,over,rate,estimate,reason}=live;
      const close=(a,b)=>a==null&&b==null || Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-12;
      if(!L.validReading(live)||reason==='Check hints'||!r.exact||n!==r.exact.n||over!==r.exact.over||
         !close(rate,r.exact.rate)||!close(estimate,r.assessment.rate)){
        entry.result={error:reason||'Live and calculated values differ'};
        entry.live={n,over,rate:rate??null,estimate:estimate??null};
      }
    }
    return entry;
  }
  // Persisted JSON can be partial or from a different build. Missing
  // counts, invalid rows and unsupported formula versions fail closed.
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  const optionalNumber=n=>n==null||Number.isFinite(n);
  const summaryOK=x=>x&&count(x.n)&&count(x.over)&&count(x.under)&&count(x.push)&&
    x.over+x.under+x.push===x.n&&x.rate===(x.n?x.over/x.n:null)&&optionalNumber(x.mean);
  // Check the frozen components against their own rows. Never substitute
  // a current roster, a new estimate or a different sample for a saved one.
  function assessmentOK(o,r,line,sample,old){
    const a=r.assessment,n=r.exact.n,games=r.rows.map(decode);
    const shots=model.shooting(games);
    if(r.exact.mean!==model.summary(games,line).mean)return false;
    for(const key of ['fg','two','three','ft']){
      const x=a.shots[key],y=shots[key];
      if(!x || ['made','attempts','rate'].some(k=>x[k]!==y[k]))return false;
    }
    if(old){
      const avg=r.base.mean;
      const useCard=['rs','six'].includes(sample)&&Number.isFinite(o.ppg)&&o.ppg>=0&&
        o.ppg<60&&avg!=null&&Math.abs(o.ppg-avg)<=1;
      if(a.useCard!==useCard || a.ppg!==(useCard?o.ppg:avg))return false;
    }else if(a.ppg!==r.minutes.mean||!weightedOK(r))return false;
    if(!old&&r.count<model.limits.estimateGames&&(a.rate!==null||r.weighted.rate!==null))return false;
    if(n<3||(!old&&r.count<model.limits.estimateGames)||shots.covered!==n||shots.fg.attempts<30)
      return a.rate===null&&a.simulated==null&&a.anchor==null&&a.withoutShooting==null;
    if(old&&a.rate===null&&a.anchor==null&&a.simulated==null&&a.withoutShooting==null)return true;
    if(![a.anchor,a.simulated,a.withoutShooting].every(L.probability)||
       !(a.rate===null||L.probability(a.rate)))return false;
    const anchor=1/(1+Math.exp((Math.floor(line)+.5-a.ppg)*Math.PI/(8*Math.sqrt(3))));
    const simulated=games.reduce((sum,g)=>sum+model.shotTail(g.shots,shots,line),0)/n;
    const blend=h=>(n*h+3*anchor)/(n+3);
    const close=(x,y)=>Math.abs(x-y)<1e-12;
    return close(anchor,a.anchor)&&close(simulated,a.simulated)&&
      close(a.withoutShooting,blend(r.exact.rate))&&(a.rate===null||close(a.rate,blend((r.exact.rate+simulated)/2)));
  }
  // Only the exact matches are saved, so W can be checked for form but not
  // recalculated: its pool is every same-minutes game.
  function weightedOK({weighted:w,minutes,count:games}){
    return !!w&&count(games)&&Number.isFinite(w.n)&&w.n>=0&&w.n<=minutes.n+1e-9&&
      (w.rate===null?typeof w.reason==='string':L.probability(w.rate)&&w.reason===null);
  }
  function validOffer(o,line,sample,old){
    if(typeof o?.name!=='string'||!optionalNumber(o.era)||!optionalNumber(o.ppg)||!o.result)return false;
    const r=o.result;
    if(!r.rows)return typeof r.error==='string'&&!r.exact&&!r.assessment&&
      (!('live' in o)||(L.validReading(o.live)&&'rate' in o.live&&'estimate' in o.live));
    if('live' in o)return false;
    const pools=[r.exact,r.paceSample,r.minutes,r.base];
    if(!Array.isArray(r.rows)||!pools.every(summaryOK)||
       !count(o.era)||!r.cut||r.rows.length!==r.exact.n)return false;
    // Each wider pool contains every narrower outcome, including pushes.
    for(let i=1;i<pools.length;i++){
      if(['n','over','under','push'].some(k=>pools[i-1][k]>pools[i][k]))return false;
    }
    const a=r.assessment,s=a?.shots;
    if(!s||!count(s.covered)||s.covered>s.n||s.n!==r.exact.n||a.matches!==s.n||
       ![a.rate,a.simulated,a.anchor,a.ppg].every(optionalNumber)||
       ![s.fg,s.two,s.three,s.ft].every(x=>x&&optionalNumber(x.made)&&optionalNumber(x.attempts)))return false;
    let over=0,push=0,covered=0;
    for(const row of r.rows){
      if(!Array.isArray(row)||row.length!==columns.length)return false;
      const g=decode(row);
      if(!count(g.end)||!count(g.secs)||!count(g.points)||g.points>200||
        g.minutes!==o.minutes||g.pace!==o.pace||g.defense!==o.defense||
        (g.shots&&(!Array.isArray(g.shots)||g.shots.length!==6||!g.shots.every(x=>count(x)&&x<=200))))return false;
      if(g.shots){
        const [m,f,t,b,u,v]=g.shots;
        if(t>b||b>f||t>m||m-t>f-b||u>v||2*m+t+u!==g.points)return false;
      }
      over+=g.points>line;push+=g.points===line;covered+=!!g.shots;
    }
    return over===r.exact.over&&push===r.exact.push&&covered===s.covered&&assessmentOK(o,r,line,sample,old);
  }
  function validBoard(b,old=false){
    return b.source==='Local'&&Array.isArray(b.offers)&&b.offers.length>0&&b.offers.length<=10&&
      count(b.time)&&count(b.revision)&&model.validLine(b.line)&&Object.hasOwn(model.samples,b.sample)&&
      b.offers.every(o=>validOffer(o,b.line,b.sample,old));
  }
  function open(getStorage){
    const records=[];
    let warning='',storage;
    try{
      storage=getStorage();
      for(let i=0;i<storage.length;i++){
        const key=storage.key(i);
        if(!key?.startsWith(prefix))continue;
        try{
          const b=JSON.parse(storage.getItem(key));
          if(b.schema!==1||key!==prefix+b.id||![method,earlier].includes(b.method)||
            !validBoard(b,b.method===earlier))throw Error();
          records.push(b);
        }catch{warning='Invalid or unreadable snapshot · H and Est unavailable. Original left in storage.';}
      }
      records.sort((a,b)=>b.time-a.time||b.revision-a.revision);
    }catch{warning='Storage unavailable. New boards stay in this session only.';}
    function add(board){
      // Validate before JSON can turn a non-finite value into null.
      if(!validBoard(board)){
        warning='Invalid snapshot · unavailable. No record written.';
        return null;
      }
      const record=JSON.parse(JSON.stringify({...board,schema:1,method}));
      records.unshift(record);
      try{storage.setItem(prefix+record.id,JSON.stringify(record));}
      catch{
        record.temporary=true;
        warning='Could not save all boards. Session-only entries will be lost on close.';
      }
      return record;
    }
    // The app reports a file it could not write. That board stays for this
    // session only, as when WebKit storage refuses it.
    function fail(key){
      const record=records.find(b=>prefix+b.id===key);
      if(record)record.temporary=true;
      warning='Could not save all boards. Session-only entries will be lost on close.';
    }
    // by: the record that replaces this one. The app then removes this file only
    // once that record's file is written, so a failed write never loses both.
    function remove(record,by=null){
      if(!records.includes(record))return false;
      try{if(!record.temporary)storage.removeItem(prefix+record.id,by&&prefix+by.id);}
      catch{warning='Could not remove this local board.';return false;}
      records.splice(records.indexOf(record),1);
      return true;
    }
    return {records,add,remove,fail,get warning(){return warning;}};
  }
  // Lens keeps History in files on the Mac, one per record, with no WebKit
  // 5 MB limit. The app hands the page every saved record before it loads.
  // Reads come from that copy; each change is sent to the app, which writes it
  // and reports a failure. Same calls as localStorage, so open() is unchanged.
  function fileStorage(items,send){
    const values=new Map(Object.entries(items||{}).filter(([k,v])=>typeof v==='string'));
    let keys=null;
    return {
      get length(){return values.size;},
      key(i){keys??=[...values.keys()];return keys[i]??null;},
      getItem:key=>values.has(key)?values.get(key):null,
      setItem(key,value){
        value=String(value);
        send({op:'set',key,value});
        if(!values.has(key))keys=null;
        values.set(key,value);
      },
      removeItem(key,after=null){if(values.delete(key)){keys=null;send(after?{op:'remove',key,after}:{op:'remove',key});}},
    };
  }
  // One copy per board: a live reading saved again with more cards replaces
  // the version before it when every card of that version is in the new one,
  // unchanged. Nothing else is removed.
  function supersedes(next,prior){
    if(!prior||prior.run!==next.run||prior.revision!==next.revision-1||prior.kind!=='Live'||next.kind!=='Live'||
       prior.line!==next.line||prior.sample!==next.sample||prior.round!==next.round||prior.temporary)return false;
    const offers=new Set(next.offers.map(o=>JSON.stringify(o)));
    return prior.offers.length<next.offers.length&&prior.offers.every(o=>offers.has(JSON.stringify(o)));
  }
  return {open,fileStorage,supersedes,prefix,readResult,cardOf,capture,reconstruct,wilson,method,earlier};
})();
if(typeof module!=='undefined')module.exports=Journal;
