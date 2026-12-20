'use strict';
// The button band from the read (an Android nav bar pushes the buttons up)
// and the text-unchanged rule (a tap during a slow read), frames.js + checks.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../reader/frames');
const { checks } = require('../../reader/checks');

const W = F.WIDTH, H = F.HEIGHT;
const SIZE = { w: 400, h: 756 };
const CLOCK = { x: 168 / W, y: 42 / H, w: 22 / W, h: 6 / H };
const box = (t, row, x = 0.6, w = 0.25, rows = 10) => ({ t, x, y: row / H, w, h: rows / H });

// A board thumbnail: card text rows, and a button bar whose shine is a bright
// stripe at rows [top, top + 26) moved by `phase` pixels (the loop).
function board({ shift = 0, phase = 0 } = {}) {
  const t = new Uint8Array(W * H);
  for (let y = 100; y < 300; y += 20) for (let x = 20; x < 200; x++) t[(y - shift) * W + x] = 200;
  for (let y = 325 - shift; y < 351 - shift; y++) for (let x = 10 + phase; x < 20 + phase; x++) t[y * W + x] = 230;
  return t;
}

test('buttonBand: the topmost bar label, 14 rows up, to the bottom; fixed band until one is read', () => {
  assert.deepEqual(F.buttonBand([box('SUBMIT', 333.9), box('CASH OUT1.25X', 334.4, 0.1)]), [320, H]);
  assert.deepEqual(F.buttonBand([box('SELECT 2 PLAYERS', 334.8, 0.3)]), [321, H]);
  assert.deepEqual(F.buttonBand([box('CONTINUE', 326.6, 0.4)]), [313, H], 'a 24 px nav bar under a 1,026 px screen');
  for (const t of ['PLAY AGAIN • FREE', 'SKIP TO 4TH QUARTER', 'Select a player', 'PICK 2PLAYERS', 'CASHOUT 2X']) assert.ok(F.buttonBand([box(t, 334)]), t);
  // Not a bar label, or not in the bottom fifth: no band from this read.
  assert.equal(F.buttonBand([box('PICK 2 PLAYERS', 125, 0.3)]), null, 'the instruction at the top of the board');
  assert.equal(F.buttonBand([box('Kobe Bryant', 312), box('Players who cleared 14.5', 293), box('Cash out', 90)]), null);
  assert.equal(F.buttonBand([]), null);
  assert.equal(F.buttonBand(null), null);
  assert.equal(F.buttonBand([{ t: 'SUBMIT' }, { t: 'SUBMIT', y: NaN, h: 1 }, null]), null);
});

test('a nav bar pushes the shine above rows 320: masked once a read found the buttons', () => {
  const shift = 10; // about a 24 px bar on a 1,026 px screen
  const d = new F.Detector();
  const a = d.offer(board({ shift }), SIZE, 0);
  assert.equal(d.offer(board({ shift, phase: 40 }), SIZE, 100).kind, 'changed', 'fixed band: the shine counts as a change');
  assert.equal(d.setClock(CLOCK, d.stamp, F.buttonBand([box('SUBMIT', 334 - shift)])), true);
  assert.deepEqual(d.band, [310, H]);
  assert.equal(d.offer(board({ shift, phase: 80 }), SIZE, 200).kind, 'same');
  assert.equal(d.offer(board({ shift, phase: 120 }), SIZE, 300).kind, 'same');
  // A read without buttons keeps the band; a new crop goes back to the fixed band.
  assert.equal(d.setClock(CLOCK, d.stamp, null), true);
  assert.deepEqual(d.band, [310, H]);
  d.forget();
  assert.equal(d.band, null);
  assert.ok(a.token < d.stamp);
});

test('without a nav bar the band stays where the Mac has it, and card text is still watched', () => {
  const d = new F.Detector();
  d.offer(board(), SIZE, 0);
  d.setClock(CLOCK, d.stamp, F.buttonBand([box('SUBMIT', 333.9)]));
  assert.deepEqual(d.band, F.BUTTONS);
  assert.equal(d.offer(board({ phase: 40 }), SIZE, 100).kind, 'same');
  const card = board({ phase: 40 }); for (let x = 30; x < 40; x++) card[300 * W + x] = 230; // text at row 300 changed
  assert.equal(d.offer(card, SIZE, 200).kind, 'changed');
});

test('History.clockOnly and textSame use the band they are given', () => {
  const h = new F.History();
  const shift = 10;
  h.add(1, board({ shift }), SIZE, 0);
  h.add(2, board({ shift, phase: 40 }), SIZE, 0);
  assert.equal(h.clockOnly(1, 2, CLOCK), false, 'fixed band');
  assert.equal(h.clockOnly(1, 2, CLOCK, [310, H]), true);
});

// Text boxes of the board above, as a read would return them (fractions).
const cards = [];
for (let y = 100; y < 300; y += 20) cards.push(box('Name ' + y, y - 2, 20 / W, 180 / W, 5));

test('textSame: a highlight around the text counts, a change inside it, a blank or a new crop does not', () => {
  const h = new F.History();
  const base = board();
  const tapped = base.slice(); for (let y = 95; y < 120; y++) { tapped[y * W + 5] = 255; tapped[y * W + 210] = 255; } // a frame around a card
  const edited = base.slice(); for (let x = 30; x < 40; x++) edited[140 * W + x] = 0; // a name changed
  const dealt = base.slice(); for (let x = 20; x < 200; x++) dealt[310 * W + x] = 200; // text where the read saw none
  h.add(1, base, SIZE, 0); h.add(2, tapped, SIZE, 0);
  assert.equal(h.clockOnly(1, 2, CLOCK), false);
  assert.equal(h.textSame(1, 2, cards, CLOCK), true);
  h.add(3, dealt, SIZE, 0);
  assert.equal(h.textSame(1, 3, cards, CLOCK), true, 'a new card in an empty spot: the next read picks it up');
  h.add(4, edited, SIZE, 0);
  assert.equal(h.textSame(1, 4, cards, CLOCK), false);
  assert.equal(h.textSame(1, 2, [], CLOCK), false, 'a read with no text never counts this way');
  const g = new F.History();
  g.add(1, base, SIZE, 0); g.add(2, null); g.add(3, tapped, SIZE, 0);
  assert.equal(g.textSame(1, 3, cards, CLOCK), false, 'blank in between');
  g.add(4, tapped, SIZE, 1);
  assert.equal(g.textSame(3, 4, cards, CLOCK), false, 'new crop');
  assert.equal(g.textSame(3, 3, cards, CLOCK), true);
  assert.equal(g.textSame(4, 3, cards, CLOCK), false);
});

test('textSame ignores the clock and the button band', () => {
  const h = new F.History();
  const base = board();
  const later = board({ phase: 40 }); for (let y = 43; y < 47; y++) for (let x = 170; x < 176; x++) later[y * W + x] = 230;
  const withClock = [...cards, { t: '4:59', ...CLOCK }, box('SUBMIT', 333.9)];
  h.add(1, base, SIZE, 0); h.add(2, later, SIZE, 0);
  assert.equal(h.textSame(1, 2, withClock, CLOCK), true);
  assert.equal(h.textSame(1, 2, withClock, null), false, 'the clock ticked inside a box and was not found');
});

test('checks: current takes the clock rule, then (on a board) the text rule; clockOnly only the first', () => {
  const h = new F.History();
  const taken = [];
  let stamp = 1, band = null, stopped = false;
  const c = checks({ history: h, stamp: () => stamp, band: () => band, stopped: () => stopped, take: (r, b, t) => taken.push([r, b, t]) });
  const clock = { t: '4:59', ...CLOCK };
  const line = box('Line to beat', 60, 0.05, 0.3, 6);
  const read = [line, ...cards, clock, box('SUBMIT', 333.9)];
  const base = board();
  for (let y = 57; y < 68; y++) for (let x = 15; x < 75; x++) base[y * W + x] = 200; // the line's text
  const tapped = base.slice(); for (let y = 95; y < 120; y++) tapped[y * W + 5] = 255;
  h.add(1, base, SIZE, 0);
  assert.equal(c.current(read, 1), true);
  assert.equal(c.setClock(read, 1), true);
  assert.deepEqual(taken.pop(), [{ x: CLOCK.x, y: CLOCK.y, w: CLOCK.w, h: CLOCK.h }, [320, H], 1]);
  h.add(2, tapped, SIZE, 0); stamp = 2;
  assert.equal(c.clockOnly(read, 1), false);
  assert.equal(c.current(read, 1), true, 'a tap after the frame was read');
  assert.equal(c.setClock(read, 1), true);
  assert.equal(taken.pop()[2], 2, 'taken for the newest frame');
  const notBoard = read.filter(b => b !== line);
  assert.equal(c.current(notBoard, 1), false, 'only a board read counts by its text');
  stopped = true;
  assert.equal(c.current(read, 2), false);
  assert.equal(c.setClock(read, 2), false);
});
