// Legacy folds are retrospective only. See validate-shooting.cjs for the
// chronological control where no target measurements supply the grades.
console.log('Legacy folds include realized hints and full-season ratings. Retrospective only.');
const {createHash} = require('node:crypto');
const C = require('./model.cjs');
const data = C.prepare(require('../build/overlay-data.json'));
const lines=[15.5,16.5,17.5,20.5,25.5,30.5];

function compare(foldFor) {
  let attempted=0,scored=0,empty=0,noComparison=0;
  const sums={era:0,minutes:0,exact:0,weighted:0};
  for(const player of data.roster) {
    const rows=player.games.filter(g=>g.phase==='RS' && g.research).map(g=>({...g,fold:foldFor(g)}));
    for(let fold=0;fold<5;fold++) {
      const train={...player,games:rows.filter(g=>g.fold!==fold)};
      const cache=new Map();
      for(const g of rows.filter(g=>g.fold===fold)) {
        attempted++;
        const key=[g.pace,g.defense,g.minutes].join('/');
        if(!cache.has(key))cache.set(key,lines.map(line=>C.analyze([train],{
          name:player.name,pid:player.id,era:player.era,pace:g.pace,defense:g.defense,minutes:g.minutes
        },line)));
        const results=cache.get(key);
        if(!results[0].exact.n){empty++;continue;}
        if(results[0].adjusted===null){noComparison++;continue;}
        scored++;
        results.forEach((r,i)=>{
          const hit=Number(g.points>lines[i]);
          sums.era+=(r.base.rate-hit)**2;
          sums.minutes+=(r.minutes.rate-hit)**2;
          sums.exact+=(r.exact.rate-hit)**2;
          sums.weighted+=(r.adjusted-hit)**2;
        });
      }
    }
  }
  if(!scored || attempted!==empty+noComparison+scored)throw Error('Invalid fold coverage');
  const losses=Object.entries(sums).map(([model,loss])=>[model,(loss/(scored*lines.length)).toFixed(5)]);
  return {attempted,scored,empty,noComparison,...Object.fromEntries(losses)};
}
console.log('Mean Brier loss (lower is better), lines:',lines);
console.table({
  game:compare(g=>createHash('sha256').update([g.date,...[g.team,g.opp].sort()].join('/')).digest().readUInt32BE()%5),
  season:compare(g=>g.end%5)
});
