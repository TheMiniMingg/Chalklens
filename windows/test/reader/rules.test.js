'use strict';
// Reader rules (port of Mac Reader.swift, 1.14.4 a1c2ffa) on hand-made boxes.
// The port was also checked against the audited JS port (swiftport3.cjs) on
// 6,141 real reads; those reads stay in project files, not in git.
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../../reader/rules');

const box = (t, x = 0.1, y = 0.5, w = 0.2, h = 0.02) => ({ t, x, y, w, h });

test('round: known, missing, ambiguous', () => {
  assert.deepEqual(rules.round([box('Round 3'), box('Line to beat 18.5 pts')]), { state: 'known', number: 3 });
  assert.deepEqual(rules.round([box('Round 3'), box('ROUND 3 for 3.25x')]), { state: 'known', number: 3 });
  assert.deepEqual(rules.round([box('Line to beat 18.5')]), { state: 'missing' });
  assert.deepEqual(rules.round([box('Round 3'), box('Round 4')]), { state: 'ambiguous' });
  // A label without a readable number makes the header ambiguous, never a guess.
  assert.deepEqual(rules.round([box('Round 3'), box('Round')]), { state: 'ambiguous' });
  assert.deepEqual(rules.round([box('Round 9')]), { state: 'ambiguous' });
});

test('hint: the Mac strings', () => {
  assert.equal(rules.hint([]), 'No text detected');
  assert.equal(rules.hint([box('Line to beat'), box('18.5 pts')]), 'Show names, years and all hints');
  assert.equal(rules.hint([box('GAME OVER'), box('Line to beat')]), 'Results · waiting for next board');
  assert.equal(rules.hint([box('Round 2 cleared')]), 'Results · waiting for next board');
  assert.equal(rules.hint([box('Chalkboard')]), 'Waiting for line and cards');
  assert.equal(rules.isResults([box('Play again')]), true);
});

test('terms: cash out and next payout, Latin x, × and Cyrillic Х', () => {
  assert.deepEqual(rules.terms([box('Cash out 2X'), box('Next payout 3.25x')]), { now: [2], next: [3.25] });
  assert.deepEqual(rules.terms([box('Next payout 1.25Х')]), { next: [1.25] }); // Cyrillic capital Ha
  assert.deepEqual(rules.terms([box('Round 4 for 5.5×')]), { next: [5.5] });
  assert.deepEqual(rules.terms([box('Cash out')]), { now: [-1] }); // label seen, value unread
});

test('top: the pick prompt', () => {
  assert.equal(rules.top([box('Pick 2 players')]), true);
  assert.equal(rules.top([box('Pick two players now')]), false);
});

test('clock: top-right m:ss, joined boxes, padding never covers another field', () => {
  const clock = rules.clock([box('0:23', 0.8, 0.05, 0.08, 0.025), box('Round 2', 0.1, 0.05)]);
  assert.ok(clock);
  assert.deepEqual(clock.indices, [0, 1]);
  assert.deepEqual(clock.rect, { x: 0.8, y: 0.05, w: 0.08, h: 0.025 });
  // "0:" and "23" read as two boxes next to each other.
  const split = rules.clock([box('0:', 0.8, 0.05, 0.03, 0.025), box('23', 0.831, 0.05, 0.04, 0.025)]);
  assert.deepEqual(split.indices, [0, 2]);
  assert.equal(rules.clock([box('0:23', 0.5, 0.05, 0.08, 0.025)]), null); // not on the right
  assert.equal(rules.clock([box('0:23', 0.8, 0.3, 0.08, 0.025)]), null);  // too low
  assert.equal(rules.clock([box('0:23', 0.8, 0.05, 0.08, 0.025), box('2X', 0.885, 0.05, 0.03, 0.025)]), null);
  assert.equal(rules.clock([box('0:23', 0.8, 0.05, 0.08, 0.025), box('0:24', 0.8, 0.1, 0.08, 0.025)]), null); // two clocks
});

test('clockRegion and clockEvidence: an isolated corner read joins the whole read', () => {
  assert.deepEqual(rules.clockRegion(576, 1026), { x: 392, y: 0, w: 184, h: 184 });
  const whole = [box('Round 2', 0.1, 0.05)];
  const corner = [{ t: '0:23', x: 0.4, y: 0.25, w: 0.3, h: 0.15 }];
  const evidence = rules.clockEvidence(whole, corner, 576, 1026);
  assert.equal(evidence.length, 2);
  assert.ok(rules.clock(evidence));
  assert.equal(rules.clockEvidence(whole, [...corner, ...corner, ...corner, ...corner], 576, 1026), null); // over 3 boxes
});

test('retryEvidence keeps the first read\'s terms and a round contradiction', () => {
  const first = [box('Round 2'), box('Cash out 2x')];
  const retry = [box('Round 3'), box('Line to beat 18.5')];
  const evidence = rules.retryEvidence(first, retry);
  assert.deepEqual(rules.round(evidence), { state: 'ambiguous' });
  assert.deepEqual(rules.terms(evidence).now, [2]);
  const same = rules.retryEvidence([box('Round 2')], [box('Round 2')]);
  assert.deepEqual(rules.round(same), { state: 'known', number: 2 });
});
