'use strict';
// The main-process side of the live capture (reader/capture.js) with a fake
// Electron: what is granted, how page messages become callbacks, tokens,
// the clock mask, and how a capture ends. The page side runs for real in
// test/reader/e2e/capture-run.cjs on the cloud test desktop.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { capture, PARTITION } = require('../../reader/capture');
const native = require('../../app/native').createFake();

function fakeElectron() {
  const handlers = {};
  const ses = {
    setDisplayMediaRequestHandler: h => { handlers.display = h; },
    setPermissionRequestHandler: h => { handlers.request = h; },
    setPermissionCheckHandler: h => { handlers.check = h; },
  };
  class Port extends EventEmitter {
    constructor() { super(); this.sent = []; this.closed = false; }
    postMessage(m) { this.sent.push(m); }
    start() {}
    close() { this.closed = true; }
  }
  let frameId = 0;
  const fake = { windows: [], handlers, partitions: [] };
  fake.session = { fromPartition: (name, o) => { fake.partitions.push([name, o]); return ses; } };
  fake.MessageChannelMain = class { constructor() { this.port1 = new Port(); this.port2 = new Port(); } };
  fake.BrowserWindow = class extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this.destroyed = false;
      const wc = new EventEmitter();
      wc.mainFrame = { processId: 1, routingId: ++frameId };
      wc.isDestroyed = () => this.destroyed;
      wc.setWindowOpenHandler = h => { wc.openHandler = h; };
      wc.postMessage = (channel, message, ports) => { wc.posted = { channel, ports }; };
      wc.executeJavaScript = async (code, gesture) => { wc.executed = { code, gesture }; return fake.startResult || { mode: 'display' }; };
      this.webContents = wc;
      fake.windows.push(this);
    }
    loadFile(file) { this.file = file; setImmediate(() => this.webContents.emit('did-finish-load')); return Promise.resolve(); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.emit('closed'); }
  };
  return fake;
}

const electron = fakeElectron();
const tick = () => new Promise(done => setTimeout(done, 5));
native.add(42, { rect: { x: 100, y: 50, w: 400, h: 800 }, client: { x: 100, y: 80, w: 400, h: 770 } });

async function open(callbacks = {}, opts = {}) {
  const log = { frames: [], blanks: [], activity: 0, ended: [] };
  const cap = capture({ sourceId: 'window:42:0', hwnd: 42 }, {
    onFrame: f => log.frames.push(f), onBlank: t => log.blanks.push(t), onActivity: () => log.activity++,
    onEnded: e => log.ended.push(e), ...callbacks,
  }, { electron, native, ...opts });
  const win = electron.windows[electron.windows.length - 1];
  for (let i = 0; i < 50 && !win.webContents.executed; i++) await tick();
  return { cap, log, win };
}
// The main side keeps port1; reach it through the window's message routing.
const page = (win, message) => win.port.emit('message', { data: message });
const origChannel = electron.MessageChannelMain;
electron.MessageChannelMain = class extends origChannel {
  constructor() { super(); const w = electron.windows[electron.windows.length - 1]; w.port = this.port1; }
};

test('a hidden window in an in-memory session, started with a user gesture', async () => {
  const { cap, win } = await open();
  assert.deepEqual(electron.partitions[0], [PARTITION, { cache: false }]);
  assert.equal(PARTITION.startsWith('persist:'), false);
  assert.equal(win.opts.show, false);
  assert.equal(win.opts.webPreferences.contextIsolation, true);
  assert.equal(win.opts.webPreferences.sandbox, true);
  assert.equal(win.opts.webPreferences.nodeIntegration, false);
  assert.match(win.file, /capture\.html$/);
  assert.equal(win.webContents.posted.channel, 'lens-capture-port');
  assert.equal(win.webContents.executed.gesture, true);
  assert.match(win.webContents.executed.code, /"sourceId":"window:42:0"/);
  // The window's place goes to the page for the crop.
  assert.deepEqual(win.port.sent[0], { type: 'place', windowRect: { x: 100, y: 50, w: 400, h: 800 }, clientRect: { x: 100, y: 80, w: 400, h: 770 } });
  assert.deepEqual(win.webContents.openHandler(), { action: 'deny' });
  cap.stop();
});

test('grants only the picked window, only video, only to this capture page', async () => {
  const { cap, win } = await open();
  const ask = req => new Promise(done => electron.handlers.display(req, done));
  const frame = win.webContents.mainFrame;
  assert.deepEqual(await ask({ frame, videoRequested: true, audioRequested: false }), { video: { id: 'window:42:0', name: 'Phone mirror' } });
  assert.equal(await ask({ frame, videoRequested: true, audioRequested: true }), null);
  assert.equal(await ask({ frame: { processId: 9, routingId: 9 }, videoRequested: true, audioRequested: false }), null);
  assert.equal(electron.handlers.check(win.webContents, 'media'), true);
  assert.equal(electron.handlers.check(win.webContents, 'geolocation'), false);
  assert.equal(electron.handlers.check({}, 'media'), false);
  cap.stop();
  assert.equal(await ask({ frame, videoRequested: true, audioRequested: false }), null); // stopped: nothing granted
  assert.equal(win.isDestroyed(), true);
});

test('page messages become callbacks; stamp follows the newest token', async () => {
  const { cap, log, win } = await open();
  page(win, { type: 'activity' });
  const data = new Uint8ClampedArray(4 * 6 * 4).fill(7);
  page(win, { type: 'frame', token: 1, image: { width: 4, height: 6, data }, content: { x: 0, y: 30, w: 4, h: 6 }, frameSize: { w: 4, h: 36 } });
  assert.equal(log.activity, 1);
  assert.equal(log.frames.length, 1);
  const f = log.frames[0];
  assert.equal(f.token, 1);
  assert.equal(f.image.format, 'rgba');
  assert.ok(f.image.data instanceof Uint8Array);
  assert.equal(f.image.data.length, 96);
  assert.deepEqual(f.content, { x: 0, y: 30, w: 4, h: 6 });
  assert.equal(require('../../shared/contracts').frame(f), null);
  assert.equal(cap.stamp, 1);
  page(win, { type: 'blank', token: 2 });
  assert.deepEqual(log.blanks, [2]);
  assert.equal(cap.stamp, 2);
  page(win, { type: 'frame', token: 'x', image: { width: 1, height: 1, data } }); // malformed: dropped
  assert.equal(log.frames.length, 1);
  cap.stop();
});

test('setClock: the current frame\'s clock or none; an older read only with a clock', async () => {
  const { cap, win } = await open();
  page(win, { type: 'blank', token: 5 });
  const boxes = [{ t: '0:23', x: 0.8, y: 0.05, w: 0.08, h: 0.025 }];
  const none = [{ t: 'Round 2', x: 0.1, y: 0.1, w: 0.1, h: 0.02 }];
  const last = () => win.port.sent[win.port.sent.length - 1];
  cap.setClock(boxes, 5);
  assert.deepEqual(last(), { type: 'clock', rect: { x: 0.8, y: 0.05, w: 0.08, h: 0.025 }, token: 5 });
  cap.setClock(none, 5);
  assert.deepEqual(last(), { type: 'clock', rect: null, token: 5 });
  // An older read goes to the page, which takes it only if just the clock changed since.
  cap.setClock(boxes, 4);
  assert.deepEqual(last(), { type: 'clock', rect: { x: 0.8, y: 0.05, w: 0.08, h: 0.025 }, token: 4 });
  const before = win.port.sent.length;
  cap.setClock(none, 4);   // an older read without a clock: nothing to mask
  cap.setClock(boxes, 6);  // a token from the future: ignored
  assert.equal(win.port.sent.length, before);
  cap.stop();
});

test('ends on a page error, a failed start, or a closed mirror window; stop() ends quietly', async () => {
  let r = await open();
  page(r.win, { type: 'ended', error: 'the window stopped sharing' });
  assert.equal(r.log.ended.length, 1);
  assert.match(r.log.ended[0].message, /stopped sharing/);
  assert.equal(r.win.isDestroyed(), true);

  electron.startResult = Promise.reject(new Error('NotAllowedError'));
  electron.startResult.catch(() => {});
  r = await open();
  await tick();
  assert.match(r.log.ended[0].message, /could not share the window: NotAllowedError/);
  electron.startResult = null;

  native.add(43, { rect: { x: 0, y: 0, w: 400, h: 800 } });
  const log = { ended: [] };
  const cap = capture({ sourceId: 'window:43:0', hwnd: 43 }, { onEnded: e => log.ended.push(e) }, { electron, native, placeMs: 5, goneMs: 20 });
  await tick();
  native.remove(43);
  await new Promise(done => setTimeout(done, 60));
  assert.match(log.ended[0].message, /mirror window closed/);
  cap.stop();

  r = await open();
  r.cap.stop();
  page(r.win, { type: 'frame', token: 9, image: { width: 1, height: 1, data: new Uint8Array(4) }, content: { x: 0, y: 0, w: 1, h: 1 }, frameSize: { w: 1, h: 1 } });
  assert.deepEqual(r.log.ended, []);
  assert.deepEqual(r.log.frames, []);
});
