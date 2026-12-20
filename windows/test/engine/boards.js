'use strict';
// Audit boards for the parity checks, from the project's audit files (never in git):
//   audits/odds-recheck-1141/data/boards_cards.json (Dec 19, Lens 1.14.1)
//   audits/high-low-test/results/rounds_audit_final.csv (Dec 19-20, Lens 1.14.3, with the odds it recorded)
// Each board: {source, round, line, cards:[{name, pid, era, ppg, pace, defense, minutes, recorded?}]} in slot order.
const fs = require('fs');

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

module.exports = { csvRows, loadBoards };
