'use strict';
// The badge odds for one live frame, as Mac Lens 1.14.4 computes them natively:
// Scoring.swift (model.cjs + ladder.cjs + realistic.cjs in one JavaScript
// context) plus Lens.swift probabilities(), which looks up the on-demand player
// eras a frame needs and scores the frame again with them.
//
// The three model files are byte-identical copies of the Mac 1.14.4 ones (see
// ../vendor/SOURCE.md), loaded in a fresh VM context exactly as JavaScriptCore
// loads them on the Mac: concatenated, as globals, then the same factory script.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { openLeague } = require('./league.js');

const VENDOR = path.join(__dirname, '..', 'vendor');

// Scoring.swift init(modelURL:dataURL:), the script after the model files.
const FACTORY = `
(function(raw){
  const data=Chalk.prepare(JSON.parse(raw));
  const roster=data.roster, directory=[...roster,...data.candidates];
  return function(input,added,sample,round){
    const fresh=JSON.parse(added).filter(p=>!Chalk.findPlayer(roster,p.name,p.era) &&
      Chalk.findPlayer(directory,p.name,p.era)?.id===p.id);
    if(fresh.length)roster.push(...Chalk.prepare({...data,roster:fresh}).roster);
    const frame=Chalk.overlayFrame(JSON.parse(input),directory,roster,sample);
    // The badge shows the panel's Typical for this round: the same
    // player, card, line and round as Realistic.rate in the panel.
    // Only a ranked card (5+ matched games) without a problem gets one.
    if(typeof Realistic!=='undefined'&&Ladder.board(round))for(const m of frame.marks){
      if(m.reason||!(m.n>=Ladder.leastMatches))continue;
      const player=Chalk.findPlayer(roster,m.card.name,m.card.era);
      if(!player||player.id!==m.card.pid)continue;
      const value=Realistic.rate(player,m.card,m.line,round);
      if(Ladder.probability(value))m.typical=value;
    }
    return JSON.stringify(frame);
  };
})
`;

function modelSource() {
  // The vendored files guard their require() calls behind typeof module, so as
  // plain scripts they define Chalk, Ladder and Realistic as globals.
  return ['model.cjs', 'ladder.cjs', 'realistic.cjs']
    .map(f => fs.readFileSync(path.join(VENDOR, f), 'utf8')).join('\n');
}

// dataDir holds overlay-data.json, history-index.json and league.zip.
function createScorer({ dataDir }) {
  const raw = fs.readFileSync(path.join(dataDir, 'overlay-data.json'), 'utf8');
  const context = vm.createContext({});
  const factory = vm.runInContext(modelSource() + '\n' + FACTORY, context, { filename: 'lens-model.js' });
  const evaluate = factory(raw);
  let league = null, leagueError = null;
  try {
    const index = JSON.parse(fs.readFileSync(path.join(dataDir, 'history-index.json'), 'utf8'));
    league = openLeague(path.join(dataDir, 'league.zip'), index);
  } catch (e) {
    leagueError = e;  // as on a Mac without python3: fewer cards get a percentage
  }

  // Scoring.score(boxes:extra:sample:round:)
  function scoreOnce(boxes, extra, round) {
    const text = evaluate(JSON.stringify(boxes), JSON.stringify(extra), 'rs', round);
    const result = JSON.parse(text);
    if (!Array.isArray(result.marks) || !Array.isArray(result.missing)) throw new Error('Bad scoring result');
    return result;
  }

  // Lens.swift probabilities(boxes): round is the frame's own round from the
  // reader (Reader.round), 1 to 8, or 0 when it is not known (no Typical then).
  // archive: the player eras looked up for this frame, which the host passes to
  // the panel's window.lensArchive(entries) before window.liveFrame(...).
  function score(boxes, round = 0) {
    if (!Array.isArray(boxes)) throw new TypeError('boxes must be an array');
    const r = Number.isInteger(round) && round >= 1 && round <= 8 ? round : 0;
    let result = scoreOnce(boxes, [], r);
    let archive = [];
    const keys = result.missing;
    if (league && keys.length >= 1 && keys.length <= 10 && keys.every(k => Array.isArray(k) && k.length === 2)) {
      try {
        archive = league.lookup(keys);
      } catch {
        archive = [];  // history.py exited non-zero: Lens.history returns []
      }
      if (archive.length) result = scoreOnce(boxes, archive, r);
    }
    return { marks: result.marks, archive };
  }

  // The same lookup for a reviewed board (the panel's 'history' and 'replay'
  // actions on the Mac): keys are [[pid, era], ...], 1 to 10 of them.
  function lookup(keys) {
    if (!league || !Array.isArray(keys) || keys.length < 1 || keys.length > 10 ||
        !keys.every(k => Array.isArray(k) && k.length === 2)) return [];
    try { return league.lookup(keys); } catch { return []; }
  }

  return { score, lookup, leagueError: () => leagueError };
}

module.exports = { createScorer, FACTORY };
