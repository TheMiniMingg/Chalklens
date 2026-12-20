'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../shared/mark');
const V = require('../../shared/contracts');

const card = (pid, era = 2010) => ({ name: 'P' + pid, pace: 'Med', defense: 'Avg', minutes: 'High', era, pid, ppg: 20.1 });
const mk = (pid, over, n, typical, extra = {}) => ({
  card: card(pid), left: 0.1, right: 0.4, y: 0.5, height: 0.05, line: 18.5,
  over, n, rate: n ? over / n : undefined, ...(typical === undefined ? {} : { typical }), ...extra,
});

test('rank uses whole Typical and H in tenths', () => {
  const m = mk(1, 31, 50, 0.6449999);
  assert.deepEqual(M.rank(m), { typical: 64, h: 620 });
  assert.equal(M.shownTypical(mk(2, 1, 8, 0.645)), 65); // halves up, like Realistic.whole
  assert.equal(M.rank(mk(3, 2, 4, undefined)), null); // under 5 games: never ranked
});

test('best: any Typical decides, ties broken by H; otherwise H alone', () => {
  const a = M.rank(mk(1, 30, 50, 0.61)), b = M.rank(mk(2, 40, 50, 0.61)), c = M.rank(mk(3, 45, 50));
  assert.deepEqual(M.best([a, b, c]), b);
  assert.deepEqual(M.best([M.rank(mk(4, 10, 20)), M.rank(mk(5, 15, 20))]), { typical: null, h: 750 });
  assert.equal(M.best([]), null);
});

test('outline: star, near within 2 Typical points, near within 5.0 H points without Typical', () => {
  const top = mk(1, 40, 50, 0.62), near = mk(2, 30, 50, 0.60), far = mk(3, 30, 50, 0.59), noT = mk(4, 49, 50);
  const best = M.best([top, near, far, noT].map(M.rank));
  assert.equal(M.outline(top, best), 'top');
  assert.equal(M.outline(near, best), 'near');
  assert.equal(M.outline(far, best), null);
  assert.equal(M.outline(noT, best), null); // a card without Typical is never near a Typical board
  assert.equal(M.outline(top, best, false), null); // emphasis off
  const h1 = mk(5, 30, 50), h2 = mk(6, 28, 50), h3 = mk(7, 27, 50);
  const hb = M.best([h1, h2, h3].map(M.rank));
  assert.equal(M.outline(h2, hb), 'near'); // 4.0 points under
  assert.equal(M.outline(h3, hb), null); // 6.0 points under
});

test('ring: orange on a less-sure star, teal on near', () => {
  const sure = mk(1, 40, 50, 0.70), thin = mk(2, 8, 8, 0.70);
  assert.equal(M.ring(sure, M.best([M.rank(sure)])), null);
  assert.equal(M.ring(thin, M.best([M.rank(thin)])), 'orange');
  const near = mk(3, 30, 50, 0.69);
  assert.equal(M.ring(near, M.best([sure, near].map(M.rank))), 'teal');
});

test('invalid readings never rank', () => {
  assert.equal(M.rank(mk(1, 30, 50, 0.6, { reason: 'Check hints' })), null);
  assert.equal(M.rank({ ...mk(1, 30, 50), rate: 0.5 }), null); // rate must equal over/n
  assert.equal(M.validReading(mk(1, 0, 0)), true);
});

test('contract validators', () => {
  assert.equal(V.boxes([{ t: 'Line to beat', x: 0.3, y: 0.2, w: 0.2, h: 0.02 }, { t: 'Round ?' }]), null);
  assert.match(V.boxes([{ t: 'x', x: 2, y: 0, w: 0, h: 0 }]), /box.x/);
  assert.equal(V.marks([mk(1, 3, 5, 0.6)]), null);
  assert.equal(V.cashTip({ title: 'Cash out $27.50', detail: 'Best 54% · needs 60%+', round: 4, line: 21.5 }), null);
  assert.match(V.cashTip({ title: 'x', detail: '', round: 1, line: 1 }), /round/);
});

test('fake native: client area defaults to the window rect', () => {
  const { createFake } = require('../../app/native');
  const n = createFake().add(5, { rect: { x: 10, y: 10, w: 400, h: 890 } }).add(6, { rect: { x: 0, y: 0, w: 400, h: 890 }, client: { x: 8, y: 38, w: 384, h: 844 } });
  assert.deepEqual(n.clientRect(5), { x: 10, y: 10, w: 400, h: 890 });
  assert.deepEqual(n.clientRect(6), { x: 8, y: 38, w: 384, h: 844 });
  assert.equal(n.clientRect(7), null);
});
