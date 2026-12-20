'use strict';
// Parity check of the live panel: the Windows page (panel/build/ChalkLens.html)
// against the Mac 1.14.4 page (mac-page.js, the Mac's own panel files with the
// same data and its ladder book answering on an empty book), fed the same
// frames: every audit board as a scroll of five frames, scored by the Windows
// engine (which test/engine/parity-boards.js proves equal to the Mac's scoring).
//
// For each board it compares what the live list shows with Needs, Stats and Who
// on: the cards in order with ★/◆, Typical, H, W, Pts SD, close-call lines,
// the strip (holding, needs, best pick, cash-out tip) in Play safe and in Max
// EV, the list with Est on, and what the page posts (the tip sent to the game).
// The only difference allowed is the ladder book's word at the end of the
// Mac title (for example "· PPG not read"), which Windows does not have.
//
// usage: node parity-panel.js MAC_COMMIT boards_cards.json rounds_audit_final.csv
//   env MARKS=<cache.json> reuses scored frames; OUT=<file> writes the summary;
//   LIMIT=<n> stops after n boards.
const fs = require('node:fs');
const path = require('node:path');
const { launch, openPanel } = require('./live-page.js');
const { macPage, macLadder } = require('./mac-page.js');
const { loadBoards } = require('../engine/boards.js');
const { scroll } = require('../engine/synth.js');

const WINDOWS = path.resolve(__dirname, '../..');
const DATA = path.join(WINDOWS, 'engine', 'data');
const [commit, ...files] = process.argv.slice(2);
const limit = Number(process.env.LIMIT) || Infinity;

function boards() {
  if (process.env.MARKS) return JSON.parse(fs.readFileSync(process.env.MARKS, 'utf8'));
  const { createScorer } = require('../../engine/src/scorer.js');
  const scorer = createScorer({ dataDir: DATA });
  const out = [];
  for (const file of files) for (const b of loadBoards(file)) {
    if (out.length >= limit) break;
    out.push({ source: b.source, round: b.round, line: b.line, frames: scroll(b).map(boxes => scorer.score(boxes, b.round)) });
  }
  return out;
}

const KEYS = ['round', 'rows', 'rowsHTML', 'strip', 'cash', 'key', 'coverage', 'estNote'];
const MAC_ONLY = ['ladder', 'bookMarks'];

(async () => {
  const list = boards().slice(0, limit);
  const browser = await launch();
  if (!browser) throw new Error('Playwright with Chrome is needed');
  const ladder = macLadder({ commit });
  const mac = await openPanel(browser, macPage({ commit, dataDir: DATA }), { ladder });
  const win = await openPanel(browser, path.join(WINDOWS, 'panel', 'build', 'ChalkLens.html'));
  for (const p of [mac, win]) for (const id of ['viewNeeds', 'viewStats', 'viewWho']) await p.toggle(id);
  const summary = { commit, boards: 0, passes: 0, same: 0, titleBook: {}, differ: [], tips: { safe: 0, ev: 0 }, stars: 0, closeCalls: 0, posts: 0 };
  const both = f => Promise.all([f(mac), f(win)]);
  const t0 = Date.now();
  for (const b of list) {
    summary.boards++;
    await both(p => p.board(b.frames, b.round));
    const passes = [];
    passes.push(['safe', ...await both(p => p.shown())]);
    await both(p => p.mode(true));
    passes.push(['ev', ...await both(p => p.shown())]);
    await both(p => p.mode(false));
    await both(p => p.toggle('liveEst'));
    passes.push(['est', ...await both(p => p.shown())]);
    await both(p => p.toggle('liveEst'));
    const [pm, pw] = await both(p => p.posts());
    const posts = [pm.filter(x => !MAC_ONLY.includes(x.action)), pw];
    summary.posts += pw.length;
    let ok = JSON.stringify(posts[0]) === JSON.stringify(posts[1]);
    if (!ok) summary.differ.push({ source: b.source, round: b.round, line: b.line, what: 'posts', mac: posts[0], win: posts[1] });
    for (const [pass, A, B] of passes) {
      summary.passes++;
      const keys = KEYS.filter(k => JSON.stringify(A[k]) !== JSON.stringify(B[k]));
      let title = A.title === B.title;
      if (!title && A.title && B.title && A.title.startsWith(B.title + ' · ')) {
        const extra = A.title.slice(B.title.length + 3);
        summary.titleBook[extra] = (summary.titleBook[extra] || 0) + 1;
        title = true;
      }
      if (!title) keys.push('title');
      if (keys.length) {
        ok = false;
        summary.differ.push({ source: b.source, round: b.round, line: b.line, pass, keys,
          mac: Object.fromEntries(keys.map(k => [k, A[k]])), win: Object.fromEntries(keys.map(k => [k, B[k]])) });
      } else summary.same++;
      if (pass !== 'est' && B.cash && /Cash-out tip/.test(B.cash)) summary.tips[pass]++;
      if (pass === 'safe') {
        summary.stars += B.rows.filter(r => r.startsWith('★')).length;
        summary.closeCalls += B.rows.filter(r => / over line · \d+ games/.test(r)).length;
      }
    }
    if (summary.boards % 50 === 0) console.log(summary.boards, 'boards', Math.round((Date.now() - t0) / 1000) + 's', summary.differ.length, 'differences');
  }
  summary.ladderCalls = ladder.calls();
  summary.errors = { mac: mac.errors, win: win.errors };
  await browser.close();
  const short = { ...summary, differ: summary.differ.length };
  console.log(JSON.stringify(short));
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(summary, null, 1));
  process.exitCode = summary.differ.length || summary.errors.mac.length || summary.errors.win.length ? 1 : 0;
})().catch(error => { console.error(error); process.exit(2); });
