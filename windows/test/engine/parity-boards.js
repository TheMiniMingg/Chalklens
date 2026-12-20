'use strict';
// Parity check on ladder-book boards: the Windows engine against Mac Lens
// 1.14.4's native scoring (mac-reference.js) on the same synthetic board frames
// (synth.js), one scroll of five frames a board, every board in one session per
// source file. Cards of players outside the built-in roster go through the
// on-demand lookup on both sides (history.py on the Mac side, src/league.js here).
//
// It also compares the Windows marks with the odds the Mac panel recorded in
// the ladder book while the boards were played (rounded to 4 places there):
// H (rate), matched games (over/n), Est and Typical.
//
// usage: node parity-boards.js MAC_OVERLAY_DIR DATA_DIR [boards_cards.json] [rounds_audit_final.csv] [OUT.json]
//   boards_cards.json      audits/odds-recheck-1141/data (Dec 19, Lens 1.14.1)
//   rounds_audit_final.csv audits/high-low-test/results (Dec 19-20, Lens 1.14.3, recorded odds)
const fs = require('fs');
const assert = require('assert/strict');
const { createScorer } = require('../../engine/src/scorer.js');
const { macScorer } = require('./mac-reference.js');
const { scroll } = require('./synth.js');

const [mac, dataDir, ...files] = process.argv.slice(2);

function csvRows(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch !== '\r') field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((k, i) => [k, r[i]])));
}

function loadBoards(file) {
  if (file.endsWith('.json')) {
    return JSON.parse(fs.readFileSync(file, 'utf8')).map(b => ({
      source: 'odds-recheck', round: b.round, line: b.line,
      cards: b.cards.sort((x, y) => x.slot - y.slot).map(c => ({ name: c.name, pid: c.pid, era: c.era, ppg: c.ppg_read ?? c.ppg,
        pace: c.pace, defense: c.defense, minutes: c.minutes })),
    }));
  }
  return csvRows(fs.readFileSync(file, 'utf8')).map(r => {
    const cards = Object.entries(JSON.parse(r.cards)).map(([token, c]) => {
      const [, pid, era, pace, defense, minutes] = token.match(/^(\d+)@(\d+):(\w+)\/(\w+)\/(\w+)$/);
      return { slot: c.slot, name: c.name, pid: +pid, era: +era, ppg: c.ppg, pace, defense, minutes, recorded: c };
    }).sort((x, y) => x.slot - y.slot);
    return { source: 'high-low', round: +r.round, line: +r.line, cards };
  });
}

const r4 = v => (v == null ? null : Math.round(v * 1e4) / 1e4);
const summary = { boards: 0, frames: 0, marks: 0, typical: 0, lookups: 0, archived: 0, recorded: { cards: 0, same: 0, differ: [] } };
for (const file of files.filter(f => /boards_cards\.json$|\.csv$/.test(f))) {
  const reference = macScorer(mac, dataDir), windows = createScorer({ dataDir });
  for (const board of loadBoards(file)) {
    summary.boards++;
    for (const boxes of scroll(board)) {
      const a = reference.score(boxes, board.round), b = windows.score(boxes, board.round);
      assert.deepStrictEqual(b, a, board.source + ' R' + board.round + ' ' + board.line);
      summary.frames++;
      summary.marks += b.marks.length;
      summary.typical += b.marks.filter(m => m.typical != null).length;
      summary.archived += b.archive.length;
      for (const m of b.marks) {
        const c = board.cards.find(k => k.pid === m.card.pid && k.era === m.card.era);
        if (!c?.recorded) continue;
        const rec = c.recorded, mine = { h: r4(m.rate), n: m.n, over: m.over, est: r4(m.estimate), typical: r4(m.typical) };
        const was = { h: rec.h, n: rec.n, over: rec.over, est: rec.est, typical: rec.typical };
        summary.recorded.cards++;
        if (JSON.stringify(mine) === JSON.stringify(was)) summary.recorded.same++;
        else summary.recorded.differ.push({ name: c.name, era: c.era, round: board.round, line: board.line, windows: mine, recorded: was });
      }
    }
  }
  summary.lookups += reference.calls();
}
console.log(JSON.stringify({ ...summary, recorded: { ...summary.recorded, differ: summary.recorded.differ.length } }));
const players = {};
for (const d of summary.recorded.differ) players[d.name + ' ' + d.era] = (players[d.name + ' ' + d.era] || 0) + 1;
console.log('recorded differences by player:', JSON.stringify(players));
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(summary, null, 1));
