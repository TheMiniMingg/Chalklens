'use strict';
// LiveBoard (port of Mac LiveBoard, Overlay.swift, unchanged 1.14.1 to a1c2ffa).
const test = require('node:test');
const assert = require('node:assert/strict');
const { LiveBoard } = require('../../reader/liveboard');

const header = (round = 2) => [{ t: `Round ${round}`, x: 0.8, y: 0.1, w: 0.1, h: 0.02 }, { t: 'Line to beat', x: 0.1, y: 0.2, w: 0.3, h: 0.02 }];
const mark = (pid, { line = 18.5, pace = 'Fast', defense = 'Avg', minutes = 'High', over = 30, n = 50, typical = 0.6 } = {}) => ({
  card: { name: 'P' + pid, pace, defense, minutes, era: 2010, pid, ppg: 20.1 },
  left: 0.1, right: 0.4, y: 0.3, height: 0.05, line, over, n, rate: over / n, estimate: 0.6, typical,
});

test('keeps a board across frames and ranks its cards', () => {
  const b = new LiveBoard();
  assert.equal(b.accept([mark(1), mark(2, { typical: 0.7 })], header()).length, 2);
  assert.equal(b.accept([mark(3, { typical: 0.5 })], header()).length, 1);
  assert.equal(b.best.typical, 70);
  assert.equal(b.warning, null);
});

test('results screen and a new round reset the board', () => {
  const b = new LiveBoard();
  b.accept([mark(1, { typical: 0.7 })], header(2));
  assert.deepEqual(b.accept([], [{ t: 'Round 2 cleared', x: 0.2, y: 0.4, w: 0.5, h: 0.03 }]), []);
  assert.equal(b.best, null);
  b.accept([mark(1, { typical: 0.7 })], header(2));
  b.accept([mark(2, { typical: 0.4 })], header(3));
  assert.equal(b.best.typical, 40);
});

test('conflicting round labels and a changed line warn and show nothing', () => {
  const b = new LiveBoard();
  assert.deepEqual(b.accept([mark(1)], [...header(2), { t: 'Round 3', x: 0.1, y: 0.9, w: 0.1, h: 0.02 }]), []);
  assert.equal(b.warning, 'Conflicting round labels');
  b.accept([mark(1)], header(2));
  assert.equal(b.warning, null);
  assert.deepEqual(b.accept([mark(2, { line: 20.5 })], header(2)), []);
  assert.equal(b.warning, 'Line changed · verify or reset');
});

test('a card whose hints change, or that shows twice, is blanked', () => {
  const b = new LiveBoard();
  b.accept([mark(1)], header());
  const [changed] = b.accept([mark(1, { pace: 'Slow' })], header());
  assert.equal(changed.reason, 'Check hints');
  assert.equal(changed.n, 0);
  assert.equal('rate' in changed, false);
  assert.equal('typical' in changed, false);
  const twice = b.accept([mark(2), mark(2)], header());
  assert.ok(twice.every(m => m.reason === 'Check hints'));
});

test('an 11th card warns and is skipped', () => {
  const b = new LiveBoard();
  for (let i = 1; i <= 10; i++) b.accept([mark(i)], header());
  assert.deepEqual(b.accept([mark(11)], header()), []);
  assert.equal(b.warning, 'Extra card · verify or reset');
});

test('marks are returned as copies', () => {
  const b = new LiveBoard();
  const m = mark(1);
  const [out] = b.accept([m], header());
  out.card.name = 'changed';
  assert.equal(m.card.name, 'P1');
});
