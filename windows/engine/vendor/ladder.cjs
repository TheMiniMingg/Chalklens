// View-only arithmetic. Inputs are the rates on this board, never a journal,
// previous board or reconstruction. Money is in gross cents for the $5 guide.
const Ladder=(()=>{
  const cash=Object.freeze([null,625,1000,1625,2750,5000,10000,25000,50000]);
  const board=n=>Number.isInteger(n)&&n>=1&&n<=8;
  const probability=x=>Number.isFinite(x)&&x>=0&&x<=1;
  const count=x=>Number.isSafeInteger(x)&&x>=0;
  const counts=x=>!!x&&count(x.n)&&count(x.over)&&x.over<=x.n;
  const history=x=>counts(x)&&(x.n===0?x.rate==null:probability(x.rate)&&x.rate===x.over/x.n);
  function validReading(x){
    return history(x)&&!x.invalid&&!x.stale&&!x.mismatch&&x.eligible!==false&&(x.estimate==null||x.n>=3&&probability(x.estimate));
  }
  function rates(x,est){
    if(!x||!history(x)||!x.n)return {H:null,Est:null};
    return {H:x.rate,Est:x.n>=3&&probability(est)?est:null,n:x.n};
  }
  // A card needs this many matched games to be ranked. With fewer it keeps its
  // rate and counts as rated, but gets no mark and is never the board's best.
  const leastMatches=5;
  // Whole percent, halves up: the panel's Typical and the badge. Rounded to six
  // decimals first to lose the binary noise of 64.4999….
  const whole=x=>Math.round(Number((100*x).toFixed(6)));
  // Typical (1.14.1): the star goes to the best Typical in whole percent, as the
  // badge shows it, ties broken by H in tenths; ◆ within 2 points. A board with
  // no Typical (round unknown, another sample) keeps the H rule. Never both.
  function rankTypical(entries){
    const tenths=v=>Number((100*v).toFixed(1).replace('.',''));
    const keys=entries.map(e=>e?.n>=leastMatches&&probability(e.H)&&probability(e.Typical)?[whole(e.Typical),tenths(e.H)]:null);
    const ranked=keys.filter(Boolean);
    if(!ranked.length)return null;
    const top=ranked.reduce((a,k)=>k[0]>a[0]||k[0]===a[0]&&k[1]>a[1]?k:a);
    const marks=keys.map(k=>!k?'':k[0]===top[0]&&k[1]===top[1]?'top':top[0]-k[0]<=2?'near':'');
    const best=Math.max(...entries.filter((e,i)=>keys[i]&&keys[i][0]===top[0]&&keys[i][1]===top[1]).map(e=>e.Typical));
    return {metric:'Typical',best,marks,rated:entries.filter(e=>probability(e?.Typical)).length,total:entries.length};
  }
  function rank(entries,metric){
    if(metric==='Typical')return rankTypical(entries)??rank(entries,'H');
    const rated=entries.map(e=>metric==='H'||metric==='Est'?e?.[metric]:null);
    const scores=rated.map((v,i)=>entries[i]?.n>=leastMatches?v:null);
    const valid=scores.filter(probability);
    const best=valid.length?Math.max(...valid):null;
    // Exactly the card formatter, compared as integer tenths of a point.
    // Only the visual grouping uses this precision. Keep best unrounded.
    const displayed=v=>Number((100*v).toFixed(1).replace('.',''));
    const marks=scores.map(v=>{
      if(!probability(v))return '';
      const gap=displayed(best)-displayed(v);
      return gap===0?'top':gap<=50?'near':'';
    });
    return {metric,best,marks,rated:rated.filter(probability).length,total:scores.length};
  }
  // Ten distinct offered players are required by Rewind rules. Identity,
  // completeness and currency are separate from the display ranking.
  function complete(items,metric){
    if(items.length!==10||new Set(items.map(i=>i.card.pid)).size!==10)return false;
    return items.every(({card,rates})=>Number.isSafeInteger(card.pid)&&card.pid>0&&
      !card.invalid&&!card.stale&&!card.mismatch&&card.eligible!==false&&probability(rates[metric]));
  }
  // The next payout is banked immediately. A miss earns zero on the ladder.
  function step(round,score,guide){
    if(!board(round))return {state:round===9?'complete':'unknown'};
    if(guide!==true)return {state:'schedule'};
    if(round===1)return {state:'entry',joint:500/cash[1]};
    const now=cash[round-1],next=cash[round],threshold=now/next;
    return {now,next,threshold,state:!probability(score)?'unavailable':
      score===threshold?'even':score>threshold?'climb':'cash'};
  }
  // Only for the explanation. With the same independent p for every
  // remaining pick, compare every possible later stopping point.
  function continuing(round){
    if(!board(round)||round===1)return null;
    return Math.min(...cash.slice(round).map((v,i)=>(cash[round-1]/v)**(1/(i+1))));
  }
  // null is reserved for a hand-built scenario. Captures start empty.
  // Accumulate unique counts only within the current batch.
  function mergePicks(prior,terms){
    const more=terms && typeof terms==='object' && !('picks' in terms)?[]:terms?.picks;
    return [...new Set([...(prior||[]),...(Array.isArray(more)?more:[-1])])];
  }
  function pickIssue(round,counts){
    if(!board(round)||counts===null)return '';
    if(!counts.length)return round===1?'':'Pick count missing · rescan';
    // An unreadable frame (-1) is not a second explicit count. Both
    // conditions still block the entire batch until reset or a new round.
    if(counts.includes(1)&&counts.includes(2))return 'Conflicting picks · reset';
    if(counts.length!==1||(counts[0]!==1&&counts[0]!==2))return 'Pick count unclear · reset';
    if(counts[0]!== (round===1?2:1))return round===1?'Entry needs two picks':'Multiple picks · joint odds unknown';
    return '';
  }
  function termsOK(round,terms={}){
    if(!board(round)||!terms||typeof terms!=='object')return false;
    const matches=(key,expected)=>!(key in terms)||Array.isArray(terms[key])&&
      terms[key].every(n=>Number.isFinite(n)&&n===expected);
    return matches('now',round===1?null:cash[round-1]/500)&&
      matches('next',cash[round]/500)&&matches('remaining',round===1?1:null)&&matches('picks',round===1?2:1);
  }
  // Never infer a board from a points line, an isolated multiplier or
  // history. Labelled payouts check the round but never imply it.
  // Only consume complete supported prompts. Keep every count so a
  // later one-pick prompt cannot cancel an earlier conflict. Reader.terms
  // runs the same grammar on-device before passing numbers to WebKit.
  // Consume an entire instruction, including split OCR tokens. A valid
  // prefix never licenses an unknown suffix. Keep progress distinct from
  // totals. Only R1 can have one pick left under this schedule.
  function pickEvidence(raw,round){
    const text=raw.normalize('NFKC').toLowerCase();
    const counts=[],remaining=[];
    // Bare R1 payout belongs to the header. Leave the full two-pick instruction for validation.
    const parts=text.split(/\x1f|\b(?:round\s+1\s+1\.25\s*[x×хХ](?=\s+make\s+2\s+picks\b)|round\s*[1-8](?:\s+for\s+\d+(?:\.\d+)?\s*[x×хХ])?|(?:cash\s*out|next\s+payout)\s*[:=]?\s*\d+(?:\.\d+)?\s*[x×хХ]|line(?:\s+to\s+beat)?\s*[:=]?\s*\d+(?:[.,]\d+)?(?:\s*pts)?|[0-9]{2}:[0-5]\d|(?:19|20)\d{2}\s*[-–—]\s*(?:\d{2}|\d{4})|avg\.?\s*ppg)(?!\w)/gu);
    for(let part of parts){
      if(!/\b(?:p\s*ick(?:s|ing)?|selections?|select|choose|choices?|make|take|lock\s+in|players?|cards?)\b/u.test(part)){
        if(/\b(?:required|needed|mandatory|remaining|more|additional)\b/.test(part))counts.push(-1);
        continue;
      }
      if(round===1)part=part.replace(/\b(?:pick|select|choose)\s+(?:one|1)\s+more\b/g,()=>{remaining.push(1);return ' ';});
      const start=counts.length;
      const rest=part.replace(/[:=]/g,' ').replace(/\b(?:(?:(?:make|select|choose|pick|take|lock\s+in|requires?)\s+(?:exactly\s+)?)?(a|one|1|two|2)\s+(?:picks?|selections?|choices?|players?|cards?)(?:\s+required)?|(?:pick|select|choose)\s+(?:exactly\s+)?(one|1|two|2)|(?:picks?|selections?|players?|cards?)\s+(?:required\s+)?(one|1|two|2))\b/g,(_,a,b,c)=>{
        const token=a||b||c;
        counts.push(token==='2'||token==='two'?2:1);
        return ' ';
      });
      if(/[^\s,•·.!]/u.test(rest)){
        if(!rest.includes('•'))counts.length=start;
        counts.push(-1);
      }
    }
    return {picks:counts,remaining};
  }
  // One screenshot as text. "How to play" and the arrow beside it say nothing
  // about the picks. "Make 1 pick", the "PICK 1 PLAYER" heading and the "SELECT 2
  // PLAYERS" button are sentences of their own, even when a card's name was read
  // right after them. An instruction that shares its line with any text other than
  // a header label or the cash-out button keeps it. Paired with Reader.screenText.
  function screenText(boxes){
    const words=boxes.map(b=>String(b?.t??'').toLowerCase().trim());
    const placed=b=>[b?.x,b?.y,b?.w,b?.h].every(Number.isFinite)&&b.w>0&&b.h>0;
    const middle=b=>b.y+b.h/2;
    const besides=i=>!placed(boxes[i])?[]:words.flatMap((w,j)=>j!==i&&w&&placed(boxes[j])&&
      Math.abs(middle(boxes[j])-middle(boxes[i]))<Math.max(boxes[j].h,boxes[i].h)/2?[j]:[]);
    const help=words.flatMap((w,i)=>/^(?:v\s+)?(?:[1i]\s+)?how\s+to\s+play$/.test(w)?[i]:[]);
    for(const i of help){
      for(const j of besides(i))if(words[j]==='v')words[j]='';
      words[i]='';
    }
    words.forEach((w,i)=>{
      if(!placed(boxes[i])||!/^(?:make\s+(?:1|2|one|two)\s+picks?|(?:pick|select)\s+(?:a|1|2|one|two)\s+players?|select\s+(?:1|one)\s+more)$/.test(w))return;
      if(besides(i).every(j=>/^(?:line\s+to\s+beat|next\s+payout|cash\s*out\s+\d+(?:\.\d+)?\s*[x×хХ])$/.test(words[j])))words[i]='\x1f'+w+'\x1f';
    });
    return words.join(' ');
  }
  function pickCounts(raw){return pickEvidence(raw,0).picks;}
  function batchContext(contexts){
    const round=contexts[0]?.round||0;
    if(contexts.some(c=>c.conflict||c.round!==round))return {conflict:true};
    const terms={};
    for(const key of ['now','next','picks','remaining'])
      terms[key]=contexts.flatMap(c=>c.terms[key]||[]);
    return {round,terms,changed:!!round&&!termsOK(round,terms)};
  }
  function context(text){
    const labels=text.match(/\bround(?=\b|\d)/ig)||[];
    const found=[...text.matchAll(/\bround\s*([1-8])\b(?![.,]\d)/ig)];
    const round=Number(found[0]?.[1])||0;
    if(labels.length!==found.length||found.some(m=>Number(m[1])!==round))
      return {round:0,conflict:true};
    const terms={now:[],next:[]};
    for(const m of text.matchAll(/\b(cash\s*out|next\s+payout)\b(?:\s*[:=]?\s*(\d+(?:\.\d+)?)\s*[x×хХ])?/ig))
      terms[/^cash/i.test(m[1])?'now':'next'].push(Number(m[2]));
    for(const m of text.matchAll(/\bround\s*[1-8]\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*[x×хХ]/ig))
      terms.next.push(Number(m[1]));
    const {picks,remaining}=pickEvidence(text,round);
    terms.picks=picks;
    if(remaining.length)terms.remaining=remaining;
    return {round,terms,changed:!!round&&!termsOK(round,terms)};
  }
  return {cash,board,probability,counts,history,validReading,rates,leastMatches,whole,rank,complete,step,continuing,context,screenText,batchContext,termsOK,pickCounts,mergePicks,pickIssue};
})();
if(typeof module!=='undefined')module.exports=Ladder;
