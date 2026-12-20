'use strict';
// The overlay window's life (overlay/index.js) on the fake native layer and a
// fake window: where it goes, when it shows, when it hides, what it is sent.
// The Mac Overlay class rules (Overlay.swift 1.14.4, 03cbdc3): badges only
// while the mirror window is there and in front, a changed frame clears them,
// the tip belongs to one board, a blank frame goes up before the window hides.
const test = require('node:test');
const assert = require('node:assert/strict');
const native = require('../../app/native');
const overlay = require('../../overlay');

const MIRROR = 4242, PANEL = 777, OTHER = 9001;
const card = (pid, extra = {}) => ({ name: 'Player ' + pid, pace: 'Med', defense: 'Avg', minutes: 'Med', era: 2015, pid, ppg: null, ...extra });
const mark = (pid, over, n, extra = {}) => ({
  card: card(pid), reason: null, left: 0.06, right: 0.455, y: 0.3 + pid * 0.1, height: 0.02,
  rate: over / n, line: 15.5, over, n, typical: over / n, ...extra,
});
const tip = (extra = {}) => ({ title: 'Cash out $6.25', detail: 'Best 47% · needs 61%+', round: 3, line: 15.5, ...extra });
const spot = { area: { x: 0.6, y: 0.23, w: 0.39, h: 0.1 }, cover: { x: 0.73, y: 0.24, w: 0.21, h: 0.07 } };
const settle = () => new Promise(r => setImmediate(r));

// A window that records what it is told; presented() acks like the renderer.
function fakeHost() {
  const h = {
    log: [], sent: [], bounds: null, shown: false, destroyed: false, drawn: [], presented: [],
    send(scene, seq) { h.sent.push({ scene, seq }); h.log.push(['send', seq, scene.badges.length]); },
    setBounds(b) { h.bounds = { ...b }; h.log.push(['bounds', b.x, b.y, b.width, b.height]); },
    show() { h.shown = true; h.log.push(['show']); },
    hide() { h.shown = false; h.log.push(['hide']); },
    raise() { h.log.push(['raise']); },
    visible: () => h.shown,
    onDrawn(f) { h.drawn.push(f); },
    onPresented(f) { h.presented.push(f); },
    destroy() { h.destroyed = true; h.log.push(['destroy']); },
    last: () => h.sent[h.sent.length - 1],
    ack(seq = h.last().seq) { h.drawn.forEach(f => f(seq, null)); h.presented.forEach(f => f(seq)); },
  };
  return h;
}

// The overlay with its clock in the test's hands.
function rig({ own = [PANEL], mirror = {} } = {}) {
  const fake = native.createFake();
  fake.add(MIRROR, { rect: { x: 300, y: 120, w: 600, h: 1135 }, title: 'iPhone Mirroring', ...mirror });
  fake.add(PANEL, { rect: { x: 1000, y: 120, w: 360, h: 700 } });
  fake.add(OTHER, { rect: { x: 0, y: 0, w: 1920, h: 1040 } });
  fake.focus(MIRROR);
  const host = fakeHost();
  const timers = { every: null, later: [] };
  const statuses = [];
  const o = overlay.create({
    native: fake, host, ownWindows: () => own,
    setInterval: f => { timers.every = f; return 1; }, clearInterval: () => { timers.every = null; },
    setTimeout: (f, ms) => { timers.later.push({ f, ms }); return timers.later.length; },
    onStatus: s => statuses.push(s),
  });
  const tick = async () => { if (timers.every) timers.every(); await settle(); };
  const runLater = async () => { const due = timers.later.splice(0); due.forEach(t => t.f()); await settle(); };
  return { fake, host, timers, statuses, o, tick, runLater };
}
const FRAME = { content: { x: 0, y: 35, w: 600, h: 1100 }, frameSize: { w: 600, h: 1135 } };

test('placed on the phone screen inside the mirror window, in DIPs, and moved with it', async () => {
  const r = rig();
  r.o.follow({ hwnd: MIRROR, ...FRAME });
  await settle();
  assert.deepEqual(r.host.bounds, { x: 300, y: 155, width: 600, height: 1100 });
  assert.equal(r.host.shown, true);
  // 150% scaling: the same physical window is 2/3 the DIPs.
  r.fake.update(MIRROR, { scale: 1.5 });
  await r.tick();
  assert.deepEqual(r.host.bounds, overlay.contentBounds({ x: 200, y: 80, w: 400, h: 1135 / 1.5 }, FRAME.content, FRAME.frameSize));
  assert.deepEqual(r.host.bounds, { x: 200, y: 103, width: 400, height: 734 });
  // Moved and resized.
  r.fake.update(MIRROR, { scale: 1, rect: { x: 40, y: 60, w: 300, h: 567.5 } });
  await r.tick();
  assert.deepEqual(r.host.bounds, { x: 40, y: 78, width: 300, height: 550 });
  // Nothing moved: no new bounds.
  const n = r.host.log.filter(l => l[0] === 'bounds').length;
  await r.tick(); await r.tick();
  assert.equal(r.host.log.filter(l => l[0] === 'bounds').length, n);
  // A new crop of the same window (the mirror changed its border).
  r.o.follow({ hwnd: MIRROR, content: { x: 10, y: 35, w: 280, h: 532 }, frameSize: { w: 300, h: 567.5 } });
  await settle();
  assert.deepEqual(r.host.bounds, { x: 50, y: 95, width: 280, height: 532 });
});

test('no crop: the whole window; bad crops are ignored', () => {
  assert.deepEqual(overlay.contentBounds({ x: 10.4, y: 20.6, w: 100, h: 200 }, null, null), { x: 10, y: 21, width: 100, height: 200 });
  assert.equal(overlay.contentBounds(null, null, null), null);
  assert.equal(overlay.contentBounds({ x: 0, y: 0, w: 0, h: 10 }, null, null), null);
  assert.equal(overlay.contentBounds({ x: 0, y: 0, w: 100, h: 100 }, { x: 0, y: 0, w: 0, h: 50 }, { w: 100, h: 100 }), null);
  const r = rig();
  r.o.follow({ hwnd: MIRROR, content: { x: 'a', y: 0, w: 1, h: 1 }, frameSize: { w: 600, h: 1135 } });
  assert.deepEqual(r.host.bounds, { x: 300, y: 120, width: 600, height: 1135 });
});

test('shown only while the mirror is up and in front, or Lens itself is', async () => {
  const r = rig();
  r.o.follow({ hwnd: MIRROR, ...FRAME });
  r.o.marks([mark(1, 9, 12), mark(2, 5, 12)], null);
  await settle();
  assert.equal(r.host.shown, true);
  const states = [];
  const step = async (change, want) => {
    change();
    await r.tick();
    await r.runLater(); // a slow renderer: hidden after hideDelay anyway
    states.push(r.o.status().state);
    assert.equal(r.host.shown, want, `${r.o.status().state}`);
  };
  await step(() => r.fake.focus(PANEL), true);        // the panel was clicked
  await step(() => r.fake.focus(OTHER), false);       // another app in front
  await step(() => r.fake.focus(MIRROR), true);
  await step(() => r.fake.update(MIRROR, { minimized: true }), false);
  await step(() => r.fake.update(MIRROR, { minimized: false }), true);
  await step(() => r.fake.update(MIRROR, { visible: false }), false); // cloaked, other desktop
  await step(() => r.fake.update(MIRROR, { visible: true }), true);
  await step(() => r.fake.focus(null), false);        // nothing in front (the desktop)
  await step(() => r.fake.focus(MIRROR), true);
  await step(() => r.fake.remove(MIRROR), false);     // the mirror app quit
  assert.deepEqual(states, ['shown', 'background', 'shown', 'minimized', 'shown', 'hidden', 'shown', 'background', 'shown', 'gone']);
  assert.deepEqual(r.statuses.map(s => s.state), ['shown', 'background', 'shown', 'minimized', 'shown', 'hidden', 'shown', 'background', 'shown', 'gone']);
  // The marks survived the hiding: Lens clears them on the next frame, not the window.
  r.fake.add(MIRROR, { rect: { x: 300, y: 120, w: 600, h: 1135 } }).focus(MIRROR);
  await r.tick();
  assert.equal(r.host.shown, true);
  assert.equal(r.host.last().scene.badges.length, 2);
});

test('a foreground handle in any form is recognised; a broken ownWindows hides', async () => {
  for (const form of [PANEL, BigInt(PANEL), String(PANEL), '0x' + PANEL.toString(16)]) {
    const r = rig({ own: [form] });
    r.o.follow({ hwnd: MIRROR, ...FRAME });
    r.fake.focus(PANEL);
    await r.tick();
    assert.equal(r.o.status().state, 'shown', String(form));
  }
  const buf = Buffer.alloc(8); buf.writeBigUInt64LE(BigInt(PANEL));
  assert.equal(overlay.handleKey(buf), String(PANEL));
  assert.equal(overlay.handleKey(0), null);
  assert.equal(overlay.handleKey('window:1:0'), null);
  const fake = native.createFake().add(MIRROR, { rect: { x: 0, y: 0, w: 100, h: 200 } }).add(PANEL, { rect: { x: 0, y: 0, w: 10, h: 10 } }).focus(PANEL);
  let every = null;
  const o = overlay.create({ native: fake, host: fakeHost(), ownWindows: () => { throw new Error('gone'); }, setInterval: f => (every = f), clearInterval() {}, setTimeout() {} });
  o.follow({ hwnd: MIRROR });
  assert.equal(o.status().state, 'background');
  assert.throws(() => o.follow({ hwnd: 0 }), /mirror window handle/);
  assert.ok(every);
});

test('a blank frame is on screen before the window hides, and showing again sends the board', async () => {
  const r = rig();
  r.o.follow({ hwnd: MIRROR, ...FRAME });
  r.o.marks([mark(1, 9, 12), mark(2, 5, 12)], null);
  await settle();
  r.host.ack();
  r.host.log.length = 0;
  r.fake.focus(OTHER);
  await r.tick();
  // A blank scene was sent; the window is still up until the renderer says it is shown.
  assert.equal(r.host.last().scene.badges.length, 0);
  assert.equal(r.host.shown, true);
  r.host.ack();
  assert.equal(r.host.shown, false);
  assert.deepEqual(r.host.log.map(l => l[0]), ['send', 'hide']);
  // The hideDelay timer fires later and changes nothing.
  await r.runLater();
  assert.equal(r.host.shown, false);
  // Back in front: the board is sent again with the window shown.
  r.host.log.length = 0;
  r.fake.focus(MIRROR);
  await r.tick();
  assert.equal(r.host.shown, true);
  assert.equal(r.host.last().scene.badges.length, 2);
  assert.deepEqual(r.host.log.map(l => l[0]), ['raise', 'show', 'send']);
});

test('in front again while the blank frame was drawn: stays up with the board', async () => {
  const r = rig();
  r.o.follow({ hwnd: MIRROR, ...FRAME });
  r.o.marks([mark(1, 9, 12)], null);
  await settle();
  r.fake.focus(OTHER);
  await r.tick();
  r.fake.focus(MIRROR);
  await r.tick();
  assert.equal(r.host.shown, true);
  assert.equal(r.host.last().scene.badges.length, 1);
  r.host.ack(r.host.sent[r.host.sent.length - 2].seq); // the late blank ack
  await r.runLater();
  assert.equal(r.host.shown, true);
});

test('the overlay is lifted when the mirror comes to the front (a mirror that is itself on top)', async () => {
  const r = rig();
  r.o.follow({ hwnd: MIRROR, ...FRAME });
  await settle();
  const raises = () => r.host.log.filter(l => l[0] === 'raise').length;
  const first = raises();
  assert.equal(first, 1);
  await r.tick(); await r.tick();
  assert.equal(raises(), first); // no lifting every tick
  r.fake.focus(PANEL); await r.tick();
  r.fake.focus(MIRROR); await r.tick();
  assert.equal(raises(), first + 2);
});

test('a changed frame clears; the tip needs marks on its line and keeps the pinned spot', async () => {
  const r = rig();
  r.o.follow({ hwnd: MIRROR, ...FRAME });
  const marks = [mark(1, 9, 12), mark(2, 5, 12)];
  r.o.marks(marks, null);
  r.o.tipSpot(spot);
  r.o.cashTip(tip());
  await settle();
  let s = r.host.last().scene;
  assert.deepEqual(s.tip, { title: 'Cash out $6.25', detail: 'Best 47% · needs 61%+' });
  assert.deepEqual(s.spot, spot);
  // A frame without a spot keeps the last one.
  r.o.tipSpot(null);
  r.o.tipSpot({ area: { x: 0, y: 0, w: -1, h: 1 }, cover: spot.cover });
  await settle();
  assert.deepEqual(r.host.last().scene.spot, spot);
  // The same board again: the tip stays.
  r.o.marks(marks, null);
  await settle();
  assert.ok(r.host.last().scene.tip);
  // The next round's line: the tip goes and does not come back on its own.
  r.o.marks(marks.map(m => ({ ...m, line: 18.5 })), null);
  await settle();
  assert.equal(r.host.last().scene.tip, null);
  r.o.marks(marks, null);
  await settle();
  assert.equal(r.host.last().scene.tip, null);
  // Changed frame: badges and tip go at once.
  r.o.cashTip(tip());
  r.o.clear();
  await settle();
  s = r.host.last().scene;
  assert.equal(s.badges.length, 0);
  assert.equal(s.tip, null);
  // A bad tip is no tip; null takes it down.
  r.o.marks(marks, null);
  r.o.cashTip(tip({ round: 1 }));
  await settle();
  assert.equal(r.host.last().scene.tip, null);
  r.o.cashTip(tip());
  r.o.cashTip(null);
  await settle();
  assert.equal(r.host.last().scene.tip, null);
});

test('bad marks are dropped with a status note; many calls in one turn send one scene', async () => {
  const r = rig();
  r.o.follow({ hwnd: MIRROR, ...FRAME });
  await settle();
  const before = r.host.sent.length;
  r.o.marks([mark(1, 9, 12)], null);
  r.o.emphasize(false);
  r.o.flash(card(1));
  r.o.marks([mark(1, 9, 12), mark(2, 4, 12)], null);
  await settle();
  assert.equal(r.host.sent.length, before + 1);
  const s = r.host.last().scene;
  assert.equal(s.badges.length, 2);
  assert.deepEqual(s.flash, { key: '1/2015', id: 1 });
  r.o.marks([{ ...mark(1, 9, 12), over: 1.5 }], null);
  await settle();
  assert.equal(r.host.last().scene.badges.length, 0);
  assert.match(r.o.status().error, /Dropped a frame: mark.over/);
  r.o.marks([mark(1, 9, 12)], { typical: 75, h: 750 });
  await settle();
  assert.equal(r.o.status().error, undefined);
  // A flash of a bad card is ignored; each good one blinks anew.
  r.o.flash({ name: 3 });
  r.o.flash(card(1));
  await settle();
  assert.equal(r.host.last().scene.flash.id, 2);
});

test('hints are kept for the status line but not drawn on the game (Mac live mode)', async () => {
  const r = rig();
  r.o.follow({ hwnd: MIRROR, ...FRAME });
  r.o.hint('Waiting for cards');
  await settle();
  assert.equal(r.host.last().scene.hint, null);
  assert.equal(r.o.status().hint, 'Waiting for cards');
  r.o.marks([mark(1, 9, 12)], null);
  assert.equal(r.o.status().hint, null);
  const fake = native.createFake().add(MIRROR, { rect: { x: 0, y: 0, w: 300, h: 600 } }).focus(MIRROR);
  const host = fakeHost();
  const o = overlay.create({ native: fake, host, drawHints: true, setInterval: () => 1, clearInterval() {}, setTimeout() {} });
  o.follow({ hwnd: MIRROR });
  o.hint('Scroll to read the board');
  await settle();
  assert.equal(host.last().scene.hint, 'Scroll to read the board');
});

test('another mirror window starts clean; stop takes the window down for good', async () => {
  const r = rig();
  r.fake.add(5151, { rect: { x: 0, y: 0, w: 400, h: 800 } });
  r.o.follow({ hwnd: MIRROR, ...FRAME });
  r.o.marks([mark(1, 9, 12)], null);
  r.o.tipSpot(spot);
  r.o.cashTip(tip());
  await settle();
  r.fake.focus(5151);
  r.o.follow({ hwnd: 5151 });
  await settle();
  const s = r.host.last().scene;
  assert.equal(s.badges.length, 0);
  assert.equal(s.tip, null);
  assert.deepEqual(r.host.bounds, { x: 0, y: 0, width: 400, height: 800 });
  r.o.stop();
  assert.equal(r.host.destroyed, true);
  assert.equal(r.host.shown, false);
  assert.equal(r.timers.every, null);
  assert.equal(r.o.status().state, 'stopped');
  const sent = r.host.sent.length;
  r.o.marks([mark(1, 9, 12)], null);
  r.o.follow({ hwnd: MIRROR });
  r.o.stop();
  await settle();
  assert.equal(r.host.sent.length, sent);
});
