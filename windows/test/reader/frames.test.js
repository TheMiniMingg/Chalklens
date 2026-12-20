'use strict';
// Change check (port of Mac Frames, Overlay.swift a1c2ffa), phone-screen crop
// and the shared frame pipeline, on synthetic images.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../reader/frames');
const C = require('../../reader/crop');
const { Pipeline, memoryFrame } = require('../../reader/pipeline');

const W = F.WIDTH, H = F.HEIGHT;
const thumb = (fill = 10) => new Uint8Array(W * H).fill(fill);
const set = (t, x, y, v) => { t[y * W + x] = v; return t; };

test('sameBoard: 3 bright pixels moved by 16 or more make a new board', () => {
  const a = thumb();
  assert.equal(F.sameBoard(a, a), true);
  assert.equal(F.sameBoard(a, null), false);
  const two = set(set(thumb(), 5, 5, 200), 6, 5, 200);
  assert.equal(F.sameBoard(two, a), true);
  const three = set(two.slice(), 7, 5, 200);
  assert.equal(F.sameBoard(three, a), false);
  // Dark changes (both under 90) never count; small steps never count.
  const dark = thumb(10); for (let i = 0; i < 1000; i++) dark[i] = 80;
  assert.equal(F.sameBoard(dark, a), true);
  const bright = thumb(150), nudged = thumb(150); for (let i = 0; i < 1000; i++) nudged[i] = 165;
  assert.equal(F.sameBoard(nudged, bright), true);
});

test('sameBoard: the button band (rows 320..359) and the clock are masked', () => {
  const a = thumb(), shine = thumb();
  for (let x = 0; x < W; x++) for (let y = 320; y < 360; y++) set(shine, x, y, 255);
  assert.equal(F.sameBoard(shine, a), true);
  set(shine, 0, 319, 255); set(shine, 1, 319, 255); set(shine, 2, 319, 255);
  assert.equal(F.sameBoard(shine, a), false);
  const tick = thumb(); for (let x = 170; x < 190; x++) set(tick, x, 20, 255);
  const clock = F.clockRect({ x: 170 / W, y: 20 / H, w: 20 / W, h: 1 / H });
  assert.deepEqual(clock, { x: 168, y: 18, w: 24, h: 5 });
  assert.equal(F.sameBoard(tick, a, clock), true);
  assert.equal(F.sameBoard(tick, a, null), false);
});

test('Detector: tokens, the 15 s gap, size changes, setClock only for the current token', () => {
  const d = new F.Detector();
  const size = { w: 400, h: 756 };
  assert.deepEqual(d.offer(thumb(), size, 0), { kind: 'changed', token: 1 });
  assert.deepEqual(d.offer(thumb(), size, 40), { kind: 'same' });
  assert.deepEqual(d.offer(thumb(), size, 40 + F.MAX_GAP_MS), { kind: 'changed', token: 2 }); // gap: read again
  assert.deepEqual(d.offer(thumb(), { w: 401, h: 756 }, 15100), { kind: 'changed', token: 3 });
  assert.deepEqual(d.blank(), { kind: 'blank', token: 4 });
  assert.deepEqual(d.offer(thumb(), { w: 2, h: 2 }, 15200), { kind: 'blank', token: 5 });
  d.setClock({ x: 0.8, y: 0.05, w: 0.1, h: 0.02 }, 4); // stale token: ignored
  assert.equal(d.clock, null);
  d.setClock({ x: 0.8, y: 0.05, w: 0.1, h: 0.02 }, 5);
  assert.ok(d.clock);
  d.setClock(null, 5); // a read without a clock removes the mask
  assert.equal(d.clock, null);
});

test('Detector: an older read\'s clock is taken only when just that clock changed since', () => {
  const d = new F.Detector(), size = { w: 400, h: 756 };
  const board = thumb(); for (let x = 20; x < 120; x++) set(board, x, 200, 220); // a card line
  const tick = (base, v) => { const t = base.slice(); for (let x = 170; x < 186; x++) set(t, x, 21, v); return t; };
  const clockAt = { x: 170 / W, y: 20 / H, w: 16 / W, h: 3 / H };
  assert.equal(d.offer(tick(board, 200), size, 0).token, 1);   // the read of token 1 starts
  assert.equal(d.offer(tick(board, 120), size, 1000).token, 2); // the clock ticks during it
  assert.equal(d.offer(tick(board, 240), size, 2000).token, 3); // and again
  assert.deepEqual(d.changes.get(2), { x0: 170, y0: 21, x1: 185, y1: 21 });
  assert.equal(d.setClock(clockAt, 1), true);                   // token 1's clock covers both ticks
  assert.ok(d.clock);
  assert.deepEqual(d.offer(tick(board, 100), size, 3000), { kind: 'same' }); // further ticks masked
  // A card change after the read: the older clock is not taken.
  const e = new F.Detector();
  e.offer(tick(board, 200), size, 0);
  const scrolled = tick(board, 120); for (let x = 20; x < 120; x++) set(scrolled, x, 250, 220);
  e.offer(scrolled, size, 1000);
  assert.equal(e.setClock(clockAt, 1), false);
  assert.equal(e.clock, null);
  // A blank in between, or an older read without a clock: not taken.
  const g = new F.Detector();
  g.offer(tick(board, 200), size, 0); g.blank();
  assert.equal(g.setClock(clockAt, 1), false);
  assert.equal(g.setClock(null, 1), false);
});

test('thumbnail: bilinear at pixel centres of the rect, RGBA and BGRA alike', () => {
  const w = 432, h = 720, data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = 4 * (y * w + x);
    data[p] = x < w / 2 ? 255 : 0; data[p + 1] = 0; data[p + 2] = 0; data[p + 3] = 255;
  }
  const t = F.thumbnail({ width: w, height: h, data, format: 'rgba' });
  assert.equal(t[0], F.gray(255, 0, 0));
  assert.equal(t[W - 1], 0);
  const b = F.thumbnail({ width: w, height: h, data, format: 'bgra' });
  assert.equal(b[0], F.gray(0, 0, 255));
});

// A phone screen (dark grey 12) inside a mirror window: a grey title bar of
// `title` rows and black bars `side` columns wide on both sides.
function mirror({ w = 600, h = 800, title = 30, side = 0, top = 0, bottom = 0 } = {}) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = 4 * (y * w + x);
    let v = 12;
    if (y < title) v = 60;
    else if (x < side || x >= w - side || y < title + top || y >= h - bottom) v = 0;
    data[p] = data[p + 1] = data[p + 2] = v; data[p + 3] = 255;
  }
  return { width: w, height: h, data, format: 'rgba' };
}

test('crop: client area from the window rects, then black bars in pairs', () => {
  const frame = { w: 600, h: 800 };
  const client = C.clientInFrame(frame, { x: 100, y: 50, w: 600, h: 800 }, { x: 100, y: 80, w: 600, h: 770 });
  assert.deepEqual(client, { x: 0, y: 30, w: 600, h: 770 });
  // A stream scaled to half size maps the same way.
  assert.deepEqual(C.clientInFrame({ w: 300, h: 400 }, { x: 0, y: 0, w: 600, h: 800 }, { x: 0, y: 30, w: 600, h: 770 }), { x: 0, y: 15, w: 300, h: 385 });
  const image = mirror({ side: 120 });
  assert.deepEqual(C.findContent(image, client), { x: 120, y: 30, w: 360, h: 770 });
  // A black bar on one side only is the phone's own (navigation bar): kept.
  const nav = mirror({ w: 400, side: 0, bottom: 40 });
  assert.deepEqual(C.findContent(nav, { x: 0, y: 30, w: 400, h: 770 }), { x: 0, y: 30, w: 400, h: 770 });
  // Not phone-shaped after trimming: keep the client area.
  const wide = mirror({ w: 1000, side: 10 });
  assert.deepEqual(C.findContent(wide, { x: 0, y: 30, w: 1000, h: 770 }), { x: 0, y: 30, w: 1000, h: 770 });
  assert.deepEqual(C.clientInFrame(frame, null, null), { x: 0, y: 0, w: 600, h: 800 });
});

test('crop Tracker: a new size is taken at once, a new crop after 3 checks agree', () => {
  const t = new C.Tracker(), s = { w: 600, h: 800 };
  const a = { x: 0, y: 30, w: 600, h: 770 }, b = { x: 120, y: 30, w: 360, h: 770 };
  assert.deepEqual(t.update(a, s), { rect: a, changed: true });
  assert.deepEqual(t.update(b, s), { rect: a, changed: false });
  assert.deepEqual(t.update(b, s), { rect: a, changed: false });
  assert.deepEqual(t.update(b, s), { rect: b, changed: true });
  assert.deepEqual(t.update({ ...b, x: 121 }, s), { rect: b, changed: false }); // 1-2 px jitter ignored
  assert.deepEqual(t.update(a, { w: 601, h: 800 }), { rect: a, changed: true });
});

test('Pipeline: activity, crop, changed frames with the crop copied, blanks', () => {
  const p = new Pipeline();
  p.setPlace({ x: 0, y: 0, w: 600, h: 800 }, { x: 0, y: 30, w: 600, h: 770 });
  const image = mirror({ side: 120 });
  let events = p.handle(memoryFrame(image), 0);
  assert.deepEqual(events.map(e => e.type), ['activity', 'frame']);
  const f = events[1];
  assert.equal(f.token, 1);
  assert.deepEqual(f.content, { x: 120, y: 30, w: 360, h: 770 });
  assert.deepEqual(f.frameSize, { w: 600, h: 800 });
  assert.equal(f.image.data.length, 360 * 770 * 4);
  assert.equal(f.image.data[0], 12);
  events = p.handle(memoryFrame(image), 100);
  assert.deepEqual(events, []); // same board, activity throttled
  // Text appears on the phone screen: a new frame.
  const next = mirror({ side: 120 });
  for (let y = 300; y < 340; y++) for (let x = 150; x < 400; x++) next.data.fill(230, 4 * (y * 600 + x), 4 * (y * 600 + x) + 3);
  events = p.handle(memoryFrame(next), 300);
  assert.deepEqual(events.map(e => e.type), ['activity', 'frame']);
  assert.equal(events[1].token, 2);
  assert.equal(p.stamp, 2);
  events = p.handle(memoryFrame({ width: 2, height: 2, data: new Uint8Array(16), format: 'rgba' }), 400);
  assert.deepEqual(events.map(e => e.type), ['blank']);
  assert.equal(events[0].token, 3);
});

test('Pipeline: BGRA frames are handed to the reader as RGBA', () => {
  const p = new Pipeline();
  p.fix({ x: 0, y: 0, w: 4, h: 8 });
  const data = new Uint8Array(4 * 8 * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = 1; data[i + 1] = 2; data[i + 2] = 3; data[i + 3] = 255; }
  const [, frame] = p.handle(memoryFrame({ width: 4, height: 8, data, format: 'bgra' }), 0);
  assert.deepEqual([...frame.image.data.slice(0, 4)], [3, 2, 1, 255]);
});
