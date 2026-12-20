'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { LiveSession } = require('../../app/live');
const { world, ocr, tick } = require('./fakes');

const board = (round, cards) => [{ t: `Round ${round} for 2x`, x: 0.03, y: 0.2, w: 0.3, h: 0.02 }, { t: 'Make 1 pick', x: 0.03, y: 0.25, w: 0.2, h: 0.02 },
  ...cards.map(c => ({ t: c, card: c, x: 0.3, y: 0.5, w: 0.2, h: 0.03 }))];

function session(script) {
  const w = world();
  w.ocr = ocr(script);
  const s = new LiveSession({ ...w, capture: w.capture.start });
  return { w, s };
}

test('a changed frame is read, scored and published with the current generation', async () => {
  const { w, s } = session(img => board(3, ['A', 'B']));
  assert.equal(s.start({ sourceId: 'window:42:0' }), true);
  assert.equal(w.capture.source.hwnd, 42);
  w.capture.frame('f1');
  await tick(150);
  const frame = w.host.last('liveFrame');
  assert.ok(frame, 'liveFrame sent');
  const [, rows, round, reset, terms, generation, top] = frame;
  assert.equal(rows.length, 2);
  assert.equal(round, 3);
  assert.equal(reset, false);
  assert.deepEqual(terms, { picks: [1] });
  assert.equal(generation, 0);
  assert.equal(top, true);
  assert.equal(w.overlay.last('marks')[1].length, 2);
  assert.deepEqual(w.overlay.last('follow')[1].content, { x: 0, y: 30, w: 400, h: 860 });
  assert.ok(w.overlay.last('tipSpot'));
  assert.equal(w.host.last('overlayStatus')[1], 'Connected · 2 rates over 18.5');
  // the next changed frame clears the exposed verdict first: generation 1
  w.capture.frame('f2');
  assert.deepEqual(w.host.last('invalidateLive'), ['invalidateLive', 1]);
  await tick(150);
  assert.equal(w.host.last('liveFrame')[5], 1);
  s.stop();
});

test('only the newest frame is read while one read is running', async () => {
  const { w, s } = session(img => board(2, [img.id]));
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w.capture.frame('a');
  w.capture.frame('b');
  w.capture.frame('c');
  await tick(250);
  assert.deepEqual(w.ocr.reads.map(r => r.id), ['c']);
  assert.equal(w.host.last('liveFrame')[1][0].card.name, 'c');
  s.stop();
});

test('a read finished after a newer frame arrived is dropped', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const w0 = world();
  w0.ocr = { isReady: true, ready: Promise.resolve(), reads: [], async read(img) { this.reads.push(img.id); if (img.id === 'slow') await gate; return board(4, [img.id]); } };
  const s = new LiveSession({ ...w0, capture: w0.capture.start });
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w0.capture.frame('slow');
  await tick(100);
  w0.capture.frame('fresh');
  release();
  await tick(200);
  const names = w0.host.calls.filter(c => c[0] === 'liveFrame' && c[1].length).map(c => c[1][0].card.name);
  assert.deepEqual(names, ['fresh']);
  s.stop();
});

test('a read that outlasts clock-only frames still counts, and they are not re-read', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const w0 = world();
  w0.ocr = { isReady: true, ready: Promise.resolve(), reads: [], async read(img) { this.reads.push(img.id); if (img.id === 'slow') await gate; return board(4, [img.id]); } };
  const s = new LiveSession({ ...w0, capture: w0.capture.start });
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w0.capture.frame('slow');
  await tick(100);
  w0.capture.frame('tick1', {}, { clockOnly: true });
  w0.capture.frame('tick2', {}, { clockOnly: true });
  release();
  await tick(250);
  const names = w0.host.calls.filter(c => c[0] === 'liveFrame' && c[1].length).map(c => c[1][0].card.name);
  assert.deepEqual(names, ['slow']);
  assert.deepEqual(w0.ocr.reads, ['slow'], 'the clock-only frames are not read again');
  assert.deepEqual(w0.capture.clocks, [1], 'the clock of the read frame is masked');
  assert.equal(w0.overlay.last('marks')[1].length, 1);
  s.stop();
});

test('a read outlasted by a tap that left its text alone still counts, and the newest frame is read again', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const w0 = world();
  w0.ocr = { isReady: true, ready: Promise.resolve(), reads: [], async read(img) { this.reads.push(img.id); if (img.id === 'slow') await gate; return board(4, [img.id]); } };
  const s = new LiveSession({ ...w0, capture: w0.capture.start });
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w0.capture.frame('slow');
  await tick(100);
  w0.capture.frame('tap', {}, { textOnly: true }); // a card highlighted while 'slow' was read
  release();
  await tick(300);
  const names = w0.host.calls.filter(c => c[0] === 'liveFrame' && c[1].length).map(c => c[1][0].card.name);
  assert.deepEqual(names, ['slow', 'tap'], 'the slow read shows, then the tapped frame is read');
  assert.deepEqual(w0.ocr.reads, ['slow', 'tap']);
  s.stop();
});

test('a read outlasted by a clock tick and then a real change is dropped', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const w0 = world();
  w0.ocr = { isReady: true, ready: Promise.resolve(), reads: [], async read(img) { this.reads.push(img.id); if (img.id === 'slow') await gate; return board(4, [img.id]); } };
  const s = new LiveSession({ ...w0, capture: w0.capture.start });
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w0.capture.frame('slow');
  await tick(100);
  w0.capture.frame('tick', {}, { clockOnly: true });
  w0.capture.frame('flip');
  release();
  await tick(250);
  const names = w0.host.calls.filter(c => c[0] === 'liveFrame' && c[1].length).map(c => c[1][0].card.name);
  assert.deepEqual(names, ['flip']);
  s.stop();
});

test('without cap.current only the newest frame counts (Mac rule)', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const w0 = world();
  w0.capture.withCurrent = false;
  w0.ocr = { isReady: true, ready: Promise.resolve(), reads: [], async read(img) { this.reads.push(img.id); if (img.id === 'slow') await gate; return board(4, [img.id]); } };
  const s = new LiveSession({ ...w0, capture: w0.capture.start });
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w0.capture.frame('slow');
  await tick(100);
  w0.capture.frame('tick', {}, { clockOnly: true });
  release();
  await tick(250);
  const names = w0.host.calls.filter(c => c[0] === 'liveFrame' && c[1].length).map(c => c[1][0].card.name);
  assert.deepEqual(names, ['tick']);
  s.stop();
});

test('a blank frame after a read stops it counting even if the board comes back', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const w0 = world();
  w0.ocr = { isReady: true, ready: Promise.resolve(), reads: [], async read(img) { this.reads.push(img.id); if (img.id === 'slow') await gate; return board(4, [img.id]); } };
  const s = new LiveSession({ ...w0, capture: w0.capture.start });
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w0.capture.frame('slow');
  await tick(100);
  w0.capture.stamp++;
  w0.capture.clockOnly.add(w0.capture.stamp); // even if the fake calls it clock-only
  w0.capture.cb.onBlank(w0.capture.stamp);
  release();
  await tick(250);
  const names = w0.host.calls.filter(c => c[0] === 'liveFrame' && c[1].length).map(c => c[1][0].card.name);
  assert.deepEqual(names, []);
  s.stop();
});

test('a board with no marks and the full-hint prompt is re-read at twice the scale', async () => {
  const { w, s } = session((img, opts) => (opts && opts.scale === 2 ? board(1, ['Z']) : board(1, [])));
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w.capture.frame('x');
  await tick(150);
  assert.deepEqual(w.ocr.reads.map(r => r.opts && r.opts.scale), [undefined, 2]);
  assert.equal(w.host.last('liveFrame')[1][0].card.name, 'Z');
  s.stop();
});

test('cash-out tip and blink only for the frame on screen', async () => {
  const { w, s } = session(() => board(4, ['A']));
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w.capture.frame('f');
  await tick(150);
  const ok = { title: 'Cash out $27.50', detail: 'Best 54% · needs 60%+', round: 4, line: 18.5, generation: 0 };
  s.cashTip(ok);
  assert.deepEqual(w.overlay.last('cashTip')[1], { title: ok.title, detail: ok.detail, round: 4, line: 18.5, quiet: false });
  // "Under the need" (Mac 1.14.4 build 30) keeps its quiet flag; only true counts.
  s.cashTip({ ...ok, title: 'Under the need', quiet: true });
  assert.equal(w.overlay.last('cashTip')[1].quiet, true);
  s.cashTip({ ...ok, quiet: 'yes' });
  assert.equal(w.overlay.last('cashTip')[1].quiet, false);
  s.cashTip({ ...ok, generation: 5 });
  assert.equal(w.overlay.last('cashTip')[1], null);
  s.cashTip({ ...ok, round: 3 });
  assert.equal(w.overlay.last('cashTip')[1], null);
  s.cashTip({ ...ok, title: 'x'.repeat(41) });
  assert.equal(w.overlay.last('cashTip')[1], null);
  s.flashCard({ card: w.host.last('liveFrame')[1][0].card });
  assert.ok(w.overlay.last('flash'));
  s.stop();
});

test('a blank frame clears the board and the panel', async () => {
  const { w, s } = session(() => board(2, ['A']));
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w.capture.frame('f');
  await tick(150);
  w.capture.stamp++;
  w.capture.cb.onBlank(w.capture.stamp);
  assert.equal(w.overlay.log.at(-1)[0] === 'clear' || w.overlay.log.some(e => e[0] === 'clear'), true);
  const last = w.host.last('liveFrame');
  assert.deepEqual(last.slice(1, 4), [[], 0, false]);
  assert.equal(w.host.last('overlayStatus')[1], 'Waiting for a readable frame from the mirror window.');
  s.stop();
});

test('closing the mirror window ends the session with a message', async () => {
  const { w, s } = session(() => board(2, ['A']));
  let ended;
  s.on('ended', r => { ended = r; });
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w.native.remove(42);
  await tick(150);
  assert.equal(ended, 'The mirror window closed. Pick it again to reconnect.');
  assert.equal(w.capture.stopped, true);
  assert.ok(w.overlay.last('stop'));
});

test('a window that is already gone is refused', () => {
  const { s } = session(() => []);
  let ended;
  s.on('ended', r => { ended = r; });
  assert.equal(s.start({ sourceId: 'window:999:0' }), false);
  assert.match(ended, /gone/);
});

test('a captured frame whose shape is not the window\'s is noted once (badges would shift)', async () => {
  const { w, s } = session(() => board(2, ['A']));
  const notes = [];
  s.on('placement', n => notes.push(n));
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  w.capture.frame('ok'); // 400x890 frame of a 400x890 window
  assert.equal(notes.length, 0);
  w.capture.frame('boxed', { frameSize: { w: 400, h: 800 }, content: { x: 0, y: 30, w: 400, h: 740 } });
  w.capture.frame('boxed2', { frameSize: { w: 400, h: 780 }, content: { x: 0, y: 30, w: 400, h: 720 } });
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0].frame, { w: 400, h: 800 });
  assert.deepEqual(notes[0].window, { w: 400, h: 890 });
  assert.ok(s.placementWarning.off > 1);
  await tick(150);
  s.stop();
});

// PC reader audit S1: reads of 3 s and more leave most boards without badges,
// so the waiting line says the PC reads slowly; it never replaces a card count.
function timedSession(readMs) {
  let clock = 0;
  const w = world();
  w.ocr = { isReady: true, ready: Promise.resolve(), reads: [],
    async read(img) { this.reads.push(img.id); clock += readMs(img); return img.id.startsWith('wait') ? [] : board(2, [img.id]); } };
  const timers = { setTimeout, clearTimeout, setInterval, clearInterval, now: () => clock };
  const s = new LiveSession({ ...w, capture: w.capture.start, timers });
  return { w, s };
}
const statuses = w => w.host.calls.filter(c => c[0] === 'overlayStatus').map(c => c[1]);

test('slow reads: the waiting line says the PC reads slowly, and stops saying it once reads are fast', async () => {
  let ms = 3200;
  const { w, s } = timedSession(() => ms);
  const slowSeen = [];
  s.on('slow', (on, median) => slowSeen.push([on, median]));
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  for (const id of ['wait1', 'wait2']) { w.capture.frame(id); await tick(120); }
  assert.ok(!statuses(w).some(t => t.includes('slowly')), 'two reads are not enough to judge');
  w.capture.frame('wait3');
  await tick(120);
  assert.deepEqual(slowSeen, [[true, 3200]]);
  assert.equal(w.host.last('overlayStatus')[1], 'Connected · This PC reads slowly · Waiting for a still screen');
  // Cards read: the usual count, never the slow wording.
  w.capture.frame('A');
  await tick(120);
  assert.equal(w.host.last('overlayStatus')[1], 'Connected · 1 rate over 18.5');
  // The next wait says it again.
  w.capture.frame('wait4');
  assert.equal(w.host.last('overlayStatus')[1], 'Connected · This PC reads slowly · Waiting for a still screen');
  await tick(120);
  // Fast again: the median of the last 7 must go under 2 s.
  ms = 800;
  for (let i = 5; i <= 9; i++) { w.capture.frame('wait' + i); await tick(120); }
  assert.deepEqual(slowSeen.at(-1)[0], false);
  assert.equal(w.host.last('overlayStatus')[1], 'Connected · Waiting for cards');
  s.stop();
});

test('reads under 2.5 s never show the slow wording', async () => {
  const { w, s } = timedSession(() => 2400);
  s.start({ hwnd: 42, sourceId: 'window:42:0' });
  for (let i = 1; i <= 8; i++) { w.capture.frame((i % 3 ? 'wait' : '') + i); await tick(120); }
  assert.ok(!statuses(w).some(t => t.includes('slowly')));
  s.stop();
});
