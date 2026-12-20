'use strict';
// A read that a newer frame superseded still counts when every newer frame
// changed only inside the clock that read found (frames.History).
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../reader/frames');

const W = F.WIDTH, H = F.HEIGHT;
// Reader.clock fractions for a clock at thumbnail cols 168..189, rows 42..47.
const CLOCK = { x: 168 / W, y: 42 / H, w: 22 / W, h: 6 / H };
const SIZE = { w: 400, h: 756 };

function board() {
  const t = new Uint8Array(W * H);
  for (let y = 100; y < 300; y += 20) for (let x = 20; x < 200; x++) t[y * W + x] = 200; // card text rows
  return t;
}
function withClock(base, digit) {
  const t = base.slice();
  for (let y = 43; y < 47; y++) for (let x = 170 + digit; x < 176 + digit; x++) t[y * W + x] = 230;
  return t;
}
function withChange(base) {
  const t = base.slice();
  for (let x = 30; x < 40; x++) t[150 * W + x] = 230; // a card changed
  return t;
}

test('clock-only frames after a read: the read keeps its clock and later ticks are the same board', () => {
  const d = new F.Detector();
  const base = board();
  const a = d.offer(withClock(base, 0), SIZE, 0);
  assert.equal(a.kind, 'changed');
  const b = d.offer(withClock(base, 6), SIZE, 1000); // tick before the read finished
  assert.equal(b.kind, 'changed');
  assert.equal(d.history.clockOnly(a.token, b.token, CLOCK), true);
  assert.equal(d.setClock(CLOCK, a.token), true, 'the late read still sets the clock');
  assert.equal(d.offer(withClock(base, 12), SIZE, 2000).kind, 'same', 'the next tick is masked');
});

test('a change outside the clock, a blank or a new crop after the read: it no longer counts', () => {
  const base = board();
  {
    const d = new F.Detector();
    const a = d.offer(withClock(base, 0), SIZE, 0);
    d.offer(withChange(withClock(base, 6)), SIZE, 1000);
    assert.equal(d.history.clockOnly(a.token, d.stamp, CLOCK), false);
    assert.equal(d.setClock(CLOCK, a.token), false);
    assert.equal(d.clock, null);
  }
  {
    const d = new F.Detector();
    const a = d.offer(withClock(base, 0), SIZE, 0);
    d.blank();
    d.offer(withClock(base, 6), SIZE, 1000);
    assert.equal(d.history.clockOnly(a.token, d.stamp, CLOCK), false);
  }
  {
    const d = new F.Detector();
    const a = d.offer(withClock(base, 0), SIZE, 0);
    d.forget(); // the phone screen moved in the window
    d.offer(withClock(base, 6), SIZE, 1000);
    assert.equal(d.history.clockOnly(a.token, d.stamp, CLOCK), false);
  }
  {
    const d = new F.Detector();
    const a = d.offer(withClock(base, 0), SIZE, 0);
    d.offer(withClock(base, 6), SIZE, 1000);
    assert.equal(d.history.clockOnly(a.token, d.stamp, null), false, 'no clock found: only the newest frame counts');
  }
});

test('the history keeps the last 16 frames only', () => {
  const h = new F.History();
  const base = board();
  for (let t = 1; t <= 20; t++) h.add(t, withClock(base, t % 2 ? 0 : 6), SIZE, 0);
  assert.equal(h.items.size, 16);
  assert.equal(h.clockOnly(2, 20, CLOCK), false, 'forgotten frame');
  assert.equal(h.clockOnly(10, 20, CLOCK), true);
});
