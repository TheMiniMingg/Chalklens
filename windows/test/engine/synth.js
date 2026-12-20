'use strict';
// Board frames made from card lists, laid out like a recorded Chalkboard board
// (positions taken from a Dec 15 frame read by PaddleOCR: two cards a row, the
// header with the line to beat). For parity checks on boards that exist only as
// card lists (the ladder book): the Mac and Windows engines read the same
// synthetic boxes, so any difference is in the engines, not in reading.
const HEADER = [
  ['Chalkboard', 0.292, 0.018, 0.258, 0.025],
  ['REWIND', 0.315, 0.111, 0.341, 0.032],
  ['How to play', 0.744, 0.189, 0.214, 0.023],
  ['Make 1 pick', 0.043, 0.251, 0.222, 0.020],
  ['Line to beat', 0.387, 0.248, 0.210, 0.021],
  ['Next payout', 0.734, 0.249, 0.213, 0.022],
  ['pts', 0.527, 0.306, 0.063, 0.021],
  ['PICK 1 PLAYER', 0.359, 0.385, 0.283, 0.023],
];
const LINE = [0.393, 0.279, 0.135, 0.049];
// One card: offsets from the row's PPG box top, for the left (0) and right (1) column.
const COLUMN = [
  { ppg: [0.333, 0.124], label: 0.314, name: 0.073, era: 0.073, key: 0.070, value: 0.330 },
  { ppg: [0.820, 0.111], label: 0.789, name: 0.550, era: 0.547, key: 0.545, value: 0.816 },
];
const ROW_TOP = 0.451;
const ppgText = v => (v == null ? '' : v.toFixed(1));
const shown = { defense: d => (d === 'Avg' ? 'Med' : d) };

// cards: up to 2 of {name, era, ppg, pace, defense, minutes}
function frame(line, cards, round = 1) {
  const boxes = HEADER.map(([t, x, y, w, h]) => ({ t, x, y, w, h }));
  boxes[3].t = round === 1 ? 'Make 2 picks' : 'Make 1 pick';
  boxes.splice(1, 0, { t: 'Round ' + round, x: 0.045, y: 0.192, w: 0.12, h: 0.019 });
  boxes.push({ t: String(line), x: LINE[0], y: LINE[1], w: LINE[2], h: LINE[3] });
  const y = ROW_TOP;
  cards.forEach((c, i) => {
    const col = COLUMN[i];
    if (c.ppg != null) boxes.push({ t: ppgText(c.ppg), x: col.ppg[0], y, w: col.ppg[1], h: 0.037 });
    boxes.push({ t: 'Avg. PPG', x: col.label, y: y + 0.040, w: 0.141, h: 0.022 });
    boxes.push({ t: c.name, x: col.name, y: y + 0.106, w: 0.03 + 0.016 * c.name.length, h: 0.022 });
    boxes.push({ t: c.era + ' - ' + (c.era + 5), x: col.era, y: y + 0.135, w: 0.180, h: 0.017 });
    [['Pace', c.pace], ['Opp Def', shown.defense(c.defense)], ['Minutes', c.minutes]].forEach(([k, v], j) => {
      const at = y + 0.169 + 0.0345 * j;
      boxes.push({ t: k, x: col.key, y: at, w: 0.08 + 0.008 * k.length, h: 0.020 });
      boxes.push({ t: v, x: col.value, y: at, w: 0.08, h: 0.021 });
    });
  });
  return boxes;
}

// A whole board as the frames of one scroll from the top: cards 1-2, 3-4, ...
function scroll(board) {
  const frames = [];
  for (let i = 0; i < board.cards.length; i += 2) frames.push(frame(board.line, board.cards.slice(i, i + 2), board.round));
  return frames;
}

module.exports = { frame, scroll };
