'use strict';
// The parts together on one real board (Round 1, read off the mirror window
// by the Windows reader): odds engine -> the reader's LiveBoard -> the
// overlay's scene. One ★, on the best Typical; with no Typical on any card,
// on the best H (overlay audit L2: the star must survive the hand-over).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { rules, LiveBoard, tidy } = require('../../reader');
const Ladder = require('../../engine/vendor/ladder.cjs');
const engines = require('../../engine');
const present = require('../../overlay/present');
const M = require('../../shared/mark');

const { boxes } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'board-r1-mirror.json'), 'utf8'));
const haveData = fs.existsSync(path.join(__dirname, '..', '..', 'engine', 'data', 'overlay-data.json'));
const skip = !haveData && 'needs engine/data (npm run build-data)';

async function marksFor(board) {
  const engine = engines.create({ worker: false });
  await engine.ready;
  const round = rules.round(board);
  assert.deepEqual(round, { state: 'known', number: 1 });
  const { marks } = await engine.score(board, round.number);
  return marks;
}

test('real board: engine, LiveBoard and overlay scene agree on one star', { skip }, async () => {
  const marks = await marksFor(boxes);
  assert.deepEqual(marks.map(m => m.card.name).sort(), ['Dwyane Wade', 'Russell Westbrook']);
  const board = new LiveBoard();
  const shown = board.accept(marks, boxes);
  assert.equal(shown.length, 2);
  const scene = present.scene({ marks: shown, best: board.best });
  const stars = scene.badges.filter(b => b.star);
  assert.equal(stars.length, 1, 'exactly one star');
  const top = shown.reduce((a, b) => (M.shownTypical(b) > M.shownTypical(a) ? b : a));
  assert.equal(stars[0].key, present.flashKey(top.card));
  assert.equal(stars[0].value, M.shownTypical(top) + '%');
  assert.equal(stars[0].fill, 'star');
});

test('real board without Typical: the star goes by H and is still drawn', { skip }, async () => {
  const marks = (await marksFor(boxes)).map(m => { const c = { ...m }; delete c.typical; return c; });
  const board = new LiveBoard();
  const shown = board.accept(marks, boxes);
  assert.equal(board.best.typical, null);
  const scene = present.scene({ marks: shown, best: board.best });
  const stars = scene.badges.filter(b => b.star);
  assert.equal(stars.length, 1);
  const top = shown.reduce((a, b) => (M.rankedH(b) > M.rankedH(a) ? b : a));
  assert.equal(stars[0].key, present.flashKey(top.card));
});

// ocr.read hands every consumer tidied boxes. The live loop sends rules.terms to
// the panel, Open board sends the boxes (Ladder.context): both must pass the
// schedule check, or the need line and cash-out tip are off on every board.
test('real board: the payout schedule checks out in the live loop and in Open board', async () => {
  const read = tidy(boxes);
  assert.equal(Ladder.termsOK(1, rules.terms(read)), true, 'live: liveFrame terms');
  const ctx = Ladder.context(Ladder.screenText(read));
  assert.equal(ctx.round, 1);
  assert.equal(ctx.changed, false, 'Open board: Ladder.context');
  assert.equal(Ladder.pickIssue(1, Ladder.mergePicks([], rules.terms(read))), '', 'live: picks merged over frames');
});

// PC reader audit 2, M2: a small mirror window reads "OppDef"; tidy restores
// the label, so the engine still finds every card's hints and rates.
test('real board read as "OppDef" (small window): same marks after tidy', { skip }, async () => {
  const small = boxes.map(b => (b.t === 'Opp Def' ? { ...b, t: 'OppDef' } : b));
  assert.ok(small.some(b => b.t === 'OppDef'), 'fixture has Opp Def labels');
  const engine = engines.create({ worker: false });
  await engine.ready;
  const full = await engine.score(tidy(boxes), 1);
  const raw = await engine.score(small, 1);
  const fixed = await engine.score(tidy(small), 1);
  assert.ok(raw.marks.length < full.marks.length, 'without tidy the cards lose their hints');
  assert.deepEqual(fixed.marks, full.marks);
});
