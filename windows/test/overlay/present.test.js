'use strict';
// What each badge says and how it is coloured: the Mac BadgeRender.swift checks
// (03cbdc3) on the decisions in overlay/present.js, with shared/mark.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../../overlay/present');
const M = require('../../shared/mark');

const card = (pid, extra = {}) => ({ name: 'Player', pace: 'Med', defense: 'Avg', minutes: 'Med', era: 2015, pid, ppg: null, ...extra });
const mark = (over, n, extra = {}) => ({
  card: card(1), reason: n === 0 ? '0 matches' : null, left: 0, right: 1, y: 0.5, height: 0.05,
  rate: n === 0 ? null : over / n, line: 15.5, over, n, ...extra,
});
const bestOf = marks => M.best(marks.map(M.rank));

test('value: counts under 5 games and for all/none, a tenth otherwise, Invalid for bad readings', () => {
  const ratios = [[3, 4], [4, 5], [15, 20], [99, 100], [123, 456], [12, 12], [0, 112], [0, 0], [0, 1], [1, 1], [2, 3], [1, 4], [345, 399], [499, 499], [499, 500], [0, 500]];
  for (const [over, n] of ratios) {
    const word = P.value(mark(over, n));
    if (n === 0) assert.equal(word, '0 games');
    else if (n < M.LEAST_MATCHES || over === 0 || over === n) assert.equal(word, `${over}/${n}`);
    else assert.equal(word, (100 * over / n).toFixed(1) + '%', `${over}/${n}`);
  }
  const m = mark(17, 25, { rate: 0.68, line: 22.5 });
  for (const v of [NaN, Infinity, -0.1, 1.25, 0.5]) assert.equal(P.value({ ...m, rate: v }), 'Invalid');
  assert.equal(P.value(mark(1, 16)), '6.3%');
  assert.equal(P.value(mark(3, 4)), '3/4');
  assert.equal(P.value({ ...mark(9, 12), n: 3 }), 'Invalid'); // over > n
  assert.equal(P.value({ ...mark(9, 12), estimate: 1.25 }), 'Invalid');
  // Reasons without a rate.
  for (const [reason, word] of [['0 matches', '0 games'], ['History unavailable', 'No log'], ['No games', 'No data'], ['Check hints', 'Hints?'], ['Check name', 'Name?'], [null, 'Name?']]) {
    assert.equal(P.value({ ...mark(0, 0), reason }), word, String(reason));
  }
});

test('value: Typical in whole percent like the panel (halves up after six decimals)', () => {
  const real = mark(9, 12, { line: 22.5 });
  for (const [v, shown] of [[0.645, '65%'], [0.6449999999, '65%'], [0.644999, '64%'], [0.6449, '64%'], [0, '0%'], [1, '100%'], [0.005, '1%'], [0.61499, '61%']]) {
    assert.equal(P.value({ ...real, typical: v }), shown, String(v));
    assert.equal(M.rankedH({ ...real, typical: v }), 750);
  }
  assert.equal(P.value({ ...real, over: 12, rate: 1, typical: 0.88 }), '88%'); // all cleared: still the chance
  for (const bad of [NaN, Infinity, -0.01, 1.01]) assert.equal(P.value({ ...real, typical: bad }), 'Invalid');
  assert.equal(P.value({ ...real, n: 4, over: 3, rate: 0.75, typical: 0.6 }), 'Invalid'); // only ranked cards
  assert.equal(P.value({ ...real, reason: '0 matches', typical: 0.6 }), 'Invalid');
});

test('outline, fill, ink and ring follow the panel ★ and ◆ (rank-cases.json)', () => {
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'mac', 'rank-cases.json'), 'utf8'));
  assert.equal(cases.leastMatches, M.LEAST_MATCHES);
  const dealt = (board, base, typical) => board.counts.map(([over, n], i) => {
    const m = { ...mark(over, n, { line: 22.5 }), card: card(base + i) };
    if (typical && n >= M.LEAST_MATCHES && typical[i] !== null && typical[i] !== undefined) m.typical = typical[i];
    return m;
  });
  for (const board of cases.boards) {
    const marks = dealt(board, 100), best = bestOf(marks);
    const s = P.scene({ marks, best, emphasize: true });
    assert.deepEqual(s.badges.map(b => (b.fill === 'star' ? 'top' : b.fill === 'near' ? 'near' : '')), board.marks, board.name);
    // Est on in the panel: no ★ or ◆ on the game.
    assert.ok(P.scene({ marks, best, emphasize: false }).badges.every(b => b.fill === 'plain' && !b.ring && !b.star));
  }
  for (const board of cases.typical) {
    const marks = dealt(board, 200, board.typical), best = bestOf(marks);
    const s = P.scene({ marks, best });
    assert.deepEqual(s.badges.map(b => (b.star ? 'top' : b.fill === 'near' ? 'near' : '')), board.marks, board.name);
  }
});

test('Typical reversed against H: the ★ follows the badge number; less-sure ★ gets the orange ring', () => {
  const real = { ...mark(9, 12, { line: 22.5 }), typical: 0.6 };
  const other = { ...mark(7, 10, { line: 22.5 }), card: card(2, { name: 'Other' }), typical: 0.66 };
  const best = bestOf([real, other]);
  assert.deepEqual(best, { typical: 66, h: 700 });
  const s = P.scene({ marks: [real, other], best });
  assert.deepEqual(s.badges.map(b => [b.value, b.fill, b.ink, b.ring, b.ringPad]), [
    ['60%', 'plain', 'white', null, 0], ['66%', 'star', 'dark', null, 0]]);
  for (const [over, n] of [[4, 6], [9, 9], [0, 12]]) {
    const few = { ...other, over, n, rate: over / n };
    const b = P.badge(few, M.rank(few), true);
    assert.deepEqual([b.fill, b.ink, b.ring, b.ringPad, b.star], ['star', 'dark', 'orange', 4, true], `${over}/${n}`);
  }
  // Orange text off the ★: few games or all/none; gray without a rate.
  assert.equal(P.badge({ ...mark(3, 4), card: card(5) }, best, true).ink, 'orange');
  assert.equal(P.badge({ ...mark(9, 12), card: card(6) }, best, true).ink, 'white');
  assert.equal(P.badge({ ...mark(0, 0), card: card(7) }, best, true).ink, 'gray');
  // ◆ gets the teal ring.
  const near = { ...mark(8, 10, { line: 22.5 }), card: card(3), typical: 0.65 };
  assert.deepEqual([P.badge(near, best, true).fill, P.badge(near, best, true).ring], ['near', 'teal']);
});

test('no badge outside the ★ shows a higher % than a starred one (4,000 random boards, Mac seed)', () => {
  let seed = 0x9E3779B97F4A7C15n;
  const mask = (1n << 64n) - 1n;
  const next = k => { seed = (seed * 6364136223846793005n + 1442695040888963407n) & mask; return Number((seed >> 33n) % BigInt(k)); };
  let starred = 0;
  for (let round = 0; round < 4000; round++) {
    const marks = Array.from({ length: 10 }, (_, i) => {
      const n = next(30), over = n === 0 ? 0 : next(n + 1);
      const m = { ...mark(over, n, { line: 22.5 }), card: card(300 + i) };
      if (n >= M.LEAST_MATCHES && next(10) > 0) m.typical = next(1001) / 1000;
      return m;
    });
    const s = P.scene({ marks, best: bestOf(marks) });
    const stars = marks.filter((_, i) => s.badges[i].star);
    if (marks.some(m => M.shownTypical(m) !== null)) {
      const top = Math.min(...stars.map(m => M.shownTypical(m)));
      assert.ok(marks.filter((_, i) => !s.badges[i].star).every(m => (M.shownTypical(m) ?? -1) <= top));
    }
    starred += stars.length;
  }
  assert.ok(starred >= 4000);
});

test('the tip belongs to the board: no marks or another line, no tip; the hint only without marks', () => {
  const marks = [mark(9, 12, { line: 18.5 }), { ...mark(5, 10, { line: 18.5 }), card: card(2) }];
  const tip = { title: 'Cash out $6.25', detail: 'Best 47% · needs 61%+', round: 3, line: 18.5 };
  const spot = { area: { x: 0.6, y: 0.23, w: 0.39, h: 0.1 }, cover: { x: 0.73, y: 0.24, w: 0.21, h: 0.07 } };
  assert.deepEqual(P.scene({ marks, tip, spot }).tip, { title: tip.title, detail: tip.detail, quiet: false });
  assert.equal(P.scene({ marks, tip: { ...tip, title: 'Under the need', quiet: true }, spot }).tip.quiet, true);
  assert.deepEqual(P.scene({ marks, tip, spot }).spot, spot);
  assert.equal(P.scene({ marks: [], tip, spot }).tip, null);
  assert.equal(P.scene({ marks, tip: { ...tip, line: 19.5 }, spot }).tip, null);
  assert.equal(P.scene({ marks: [marks[0], { ...marks[1], line: 19.5 }], tip, spot }).tip, null);
  assert.equal(P.scene({ marks, tip: null, spot }).spot, null);
  // As on the Mac in live mode, hints are not drawn on the game unless asked.
  assert.equal(P.scene({ marks: [], hint: 'Waiting for cards' }).hint, null);
  assert.equal(P.scene({ marks: [], hint: 'Waiting for cards' }, { drawHints: true }).hint, 'Waiting for cards');
  assert.equal(P.scene({ marks, hint: 'Waiting for cards' }, { drawHints: true }).hint, null);
  assert.ok(!P.showsAnything(P.empty()) && P.showsAnything(P.scene({ marks })));
});

test('flash key: player id or the name read, with the era', () => {
  assert.equal(P.flashKey(card(201939, { era: 2015 })), '201939/2015');
  assert.equal(P.flashKey({ ...card(null), name: 'Mo Willliams', era: 2005 }), 'Mo Willliams/2005');
  assert.equal(P.badge(mark(9, 12), null, true).key, '1/2015');
});
