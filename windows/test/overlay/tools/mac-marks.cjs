'use strict';
// Makes test/overlay/fixtures/badge-marks.json: the recorded frames of
// mac/badge-cases.json scored by the Mac 1.14.4 model exactly as Scoring.swift
// does (model.cjs + ladder.cjs + realistic.cjs in one script, with the Mac
// build's overlay-data.json). Nothing here ships; the Mac files are read from
// a folder you give it, e.g. extracted with
//   for f in model.cjs ladder.cjs realistic.cjs; do git show 03cbdc3:overlay/$f > /tmp/mac/$f; done
// usage: node mac-marks.cjs <macdir> <overlay-data.json> <cases.json> <out.json> [commit]
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path'), crypto = require('node:crypto');
const [macdir, dataPath, casesPath, out, commit = '03cbdc3f35c5a4bcdac1bcb5164a20c0a700e169'] = process.argv.slice(2);
const src = ['model.cjs', 'ladder.cjs', 'realistic.cjs'].map(f => fs.readFileSync(path.join(macdir, f), 'utf8')).join('\n');
const script = src + `
(function(raw){
  const data=Chalk.prepare(JSON.parse(raw));
  const roster=data.roster, directory=[...roster,...data.candidates];
  return function(input,sample,round){
    const frame=Chalk.overlayFrame(input,directory,roster,sample);
    if(typeof Realistic!=='undefined'&&Ladder.board(round))for(const m of frame.marks){
      if(m.reason||!(m.n>=Ladder.leastMatches))continue;
      const player=Chalk.findPlayer(roster,m.card.name,m.card.era);
      if(!player||player.id!==m.card.pid)continue;
      const value=Realistic.rate(player,m.card,m.line,round);
      if(Ladder.probability(value))m.typical=value;
    }
    return JSON.parse(JSON.stringify(frame));
  };
})`;
const ctx = vm.createContext({ console });
const factory = vm.runInContext(script, ctx, { filename: 'mac-scoring.js' });
const score = factory(fs.readFileSync(dataPath, 'utf8'));
const cases = JSON.parse(fs.readFileSync(casesPath, 'utf8'));
const roundOf = boxes => { for (const b of boxes) { const m = /^round\s+([1-8])\b/i.exec(b.t); if (m) return +m[1]; } return 0; };
const res = cases.map(c => {
  const boxes = c.boxes;
  const round = roundOf(boxes);
  return { name: c.name, round, plain: score(boxes, 'rs', 0).marks, typical: score(boxes, 'rs', round).marks };
});
const sha = crypto.createHash('sha256').update(fs.readFileSync(dataPath)).digest('hex').slice(0, 16);
fs.writeFileSync(out, JSON.stringify({
  source: {
    what: 'Marks for mac/badge-cases.json scored by the Mac 1.14.4 model as Scoring.swift does (plain: round 0, no Typical, as BadgeRender.swift; typical: the frame\'s own round).',
    mac: commit + ' overlay/model.cjs + ladder.cjs + realistic.cjs',
    data: 'Mac 1.14.4 build/overlay-data.json sha256 ' + sha + '...',
    made_by: 'test/overlay/tools/mac-marks.cjs',
  },
  cases: res,
}));
console.log(res.map(r => `${r.name} R${r.round} ${r.plain.length} marks, typical ${r.typical.filter(m => m.typical != null).length}`).join('\n'));
