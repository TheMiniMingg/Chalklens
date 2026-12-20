#!/usr/bin/env node
'use strict';
// Scan the Windows app's built files for traces of the owner's own data: the
// names and paths the Mac share check (ChalkLens-1.14.4-share/verify.py) looks
// for, plus every run ID, card reference and logged time of the recorded
// History boards (history/offers.json at the pinned Mac commit) and the
// recorded example boards (inputs/cards.csv).
//
//   node scripts/check-private.cjs DIR_OR_FILE... [--tree EXTRACTED_PINNED_TREE]
// Exit 1 with the hits listed. build-data.cjs runs it on everything it writes.
const fs = require('node:fs');
const path = require('node:path');

const FIXED = ['ericzhou', '/Users/', 'ChatGPT', 'Documents/', '@gmail', 'MiniMe', 'TheMiniMingg', 'dddresearch',
  'live-2026', 'live-20261215', 'free-manual', 'playtest', 'Simulated', 'observations.csv', 'inputs/',
  'Saved rounds', 'revealed cards', 'nba.sqlite', 'claude', 'ladder-book', 'run-record', 'Application Support'];
// Words that contain a FIXED term but are not a trace (as in verify.py).
const HARMLESS = { Simulated: ['a.simulated', 'simulate'], 'revealed cards': ['unrevealed cards'] };

function traces(tree) {
  const found = new Set();
  if (!tree) return found;
  const offers = path.join(tree, 'history', 'offers.json');
  if (fs.existsSync(offers)) {
    const ledger = JSON.parse(fs.readFileSync(offers, 'utf8'));
    for (const b of ledger.boards || []) {
      if (b.run && b.run !== b.source) found.add(b.run);
      for (const o of b.offers || []) {
        if (o.ref) found.add(o.ref);
        if (o.logged) found.add(o.logged);
      }
    }
    for (const s of Object.values(ledger.sources || {})) if (s.path) found.add(s.path.split('/')[0]);
  }
  return new Set([...found].filter(t => String(t).length > 4));
}

function files(target) {
  const st = fs.statSync(target);
  if (st.isFile()) return [target];
  return fs.readdirSync(target).flatMap(f => files(path.join(target, f)));
}

function scan(targets, { traces: marks = new Set() } = {}) {
  const hits = [];
  for (const file of targets.flatMap(files)) {
    if (/\.zip$/.test(file)) continue; // league.zip is checked by SHA-256 (public NBA data)
    let text = fs.readFileSync(file, 'utf8').toLowerCase();
    for (const [word, fine] of Object.entries(HARMLESS)) for (const f of fine) text = text.split(f.toLowerCase()).join(' ');
    for (const t of [...FIXED, ...marks]) if (text.includes(String(t).toLowerCase())) hits.push(path.basename(file) + ': ' + t);
  }
  return hits;
}

module.exports = { scan, traces, FIXED };

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--tree');
  const tree = i >= 0 ? args.splice(i, 2)[1] : null;
  const hits = scan(args, { traces: traces(tree) });
  if (hits.length) { console.error(hits.join('\n')); process.exit(1); }
  console.log('no owner traces in', args.join(', '));
}
