'use strict';
// tidy: the header and instruction text as Mac Vision gives it, so the shared
// Reader rules and the panel's schedule check read the payouts. Real boards
// from the Dec 15 recordings as PaddleOCR orders them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { rules, tidy } = require('../../reader');
const Ladder = require('../../engine/vendor/ladder.cjs');

const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8')).boxes;
const r1 = fixture('board-r1-mirror.json');
const r2 = fixture('board-r2-paddle.json');
const panel = (boxes) => Ladder.context(Ladder.screenText(boxes));
const text = (boxes) => boxes.map((b) => b.t);

test('Round 1: "Next payout" reads 1.25X, not the line under "Line to beat"', () => {
  assert.deepEqual(rules.terms(r1), { next: [-1, 1.25], picks: [2, 2, 2] }, 'as RapidOCR orders it');
  const t = tidy(r1);
  assert.deepEqual(rules.terms(t), { next: [1.25, 1.25], picks: [2, 2, 2] });
  assert.equal(Ladder.termsOK(1, rules.terms(t)), true);
  assert.deepEqual(panel(t), { round: 1, terms: { now: [], next: [1.25, 1.25], picks: [2, 2, 2] }, changed: false });
  const i = text(t).indexOf('Next payout');
  assert.equal(t[i + 1].t, '1.25X');
});

test('Round 2: the cash-out button and next payout both read, as on the Mac', () => {
  assert.equal(Ladder.termsOK(2, rules.terms(r2)), false, 'before tidy');
  const t = tidy(r2);
  assert.ok(text(t).includes('CASH OUT 1.25X'));
  assert.deepEqual(rules.terms(t), { next: [2, 2], now: [1.25], picks: [1, 1, 1] });
  assert.equal(Ladder.termsOK(2, rules.terms(t)), true);
  assert.equal(panel(t).changed, false);
  assert.deepEqual(panel(t).terms.now, [1.25]);
});

test('an unreadable payout under the label stays unreadable (-1)', () => {
  const bad = r2.map((b) => (b.t === '2X' ? { ...b, t: '2K' } : b));
  const t = tidy(bad);
  assert.ok(rules.terms(t).next.includes(-1));
  assert.equal(Ladder.termsOK(2, rules.terms(t)), false);
  const gone = tidy(r2.filter((b) => b.t !== '2X'));
  assert.ok(rules.terms(gone).next.includes(-1), 'no value under the label');
});

test('a multiplier elsewhere is never pulled under a label', () => {
  const label = r2.find((b) => b.t === 'Next payout');
  const far = r2.map((b) => (b.t === '2X' ? { ...b, y: label.y + label.h * 4 } : b));
  assert.ok(rules.terms(tidy(far)).next.includes(-1), 'too far below');
  const aside = r2.map((b) => (b.t === '2X' ? { ...b, x: 0.1 } : b));
  assert.ok(rules.terms(tidy(aside)).next.includes(-1), 'not under the label');
});

test('Vision order (label then value) is left as it is', () => {
  const i = text(r2).indexOf('Next payout');
  const vision = r2.slice();
  const [v] = vision.splice(text(vision).indexOf('2X'), 1);
  vision.splice(i + 1, 0, v);
  assert.deepEqual(text(tidy(vision)), text(vision).map((s) => (s === 'CASH OUT1.25X' ? 'CASH OUT 1.25X' : s)));
});

test('dropped spaces in the pick instructions are put back', () => {
  const at = (t) => ({ t, x: 0.36, y: 0.385, w: 0.28, h: 0.024 });
  assert.equal(tidy([at('PICK 2PLAYERS')])[0].t, 'PICK 2 PLAYERS');
  assert.equal(tidy([at('SELECT 1MORE')])[0].t, 'SELECT 1 MORE');
  assert.equal(tidy([at('SELECT APLAYER')])[0].t, 'SELECT A PLAYER');
  assert.equal(tidy([at('Make 1pick')])[0].t, 'Make 1 pick');
  assert.equal(tidy([at('1pick')])[0].t, '1 pick');
  assert.equal(rules.top(tidy([at('PICK 2PLAYERS')])), true);
  // Only a box that is exactly one of the phrases.
  for (const s of ['PICK 2PLAYERS NOW', 'SELECT 3MORE', 'Players who cleared 20.5', 'CASH OUT']) assert.equal(tidy([at(s)])[0].t, s);
  // A Round 1 board with one pick made: "SELECT 1MORE" is progress, not an unclear count.
  const one = r1.map((b) => (b.t === 'SELECT 2 PLAYERS' ? { ...b, t: 'SELECT 1MORE' } : b));
  assert.ok(rules.terms(one).picks.includes(-1), 'before tidy');
  const t = rules.terms(tidy(one));
  assert.deepEqual(t.remaining, [1]);
  assert.equal(Ladder.termsOK(1, t), true);
});

test('no boxes, odd boxes', () => {
  assert.deepEqual(tidy([]), []);
  assert.equal(tidy(null), null);
  const odd = [null, { t: 5 }, { t: 'Next payout' }, { t: 'Next payout', x: 0.7, y: 0.25, w: 0.2, h: 0.02 }];
  assert.equal(tidy(odd).length, 4);
});

// PC reader audit 2, M2: in small mirror windows RapidOCR reads the hint label
// "Opp Def" as "OppDef"; the model's \bdef\b misses it and the card loses all
// three hints (no badge). Also "Line tobeat", "SKIP TO 4THQUARTER", Greek chi.
test('small-window words: "OppDef", "Line tobeat", "4THQUARTER" get their space back; Greek chi reads as X', () => {
  const at = (t) => ({ t, x: 0.1, y: 0.6, w: 0.15, h: 0.02 });
  assert.equal(tidy([at('OppDef')])[0].t, 'Opp Def');
  assert.equal(tidy([at('Line tobeat')])[0].t, 'Line to beat');
  assert.equal(tidy([at('SKIP TO 4THQUARTER')])[0].t, 'SKIP TO 4TH QUARTER');
  assert.equal(tidy([at('2Χ')])[0].t, '2X');
  assert.equal(tidy([at('CASH OUT1.25χ')])[0].t, 'CASH OUT 1.25X');
  for (const s of ['OppDefense', 'Opp Def Elite', 'Χ2', 'Def']) assert.equal(tidy([at(s)])[0].t, s);
  // The real R2 board with every "Opp Def" read as "OppDef": hints come back.
  const small = r2.map((b) => (b.t === 'Opp Def' ? { ...b, t: 'OppDef' } : b));
  assert.ok(small.some((b) => b.t === 'OppDef'));
  assert.deepEqual(text(tidy(small)).filter((t) => /opp/i.test(t)), ['Opp Def', 'Opp Def']);
  assert.equal(rules.hint(tidy(small)), rules.hint(tidy(r2)));
});
