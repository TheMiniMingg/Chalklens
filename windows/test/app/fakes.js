'use strict';
// Fakes for the live pipeline tests: just enough of each module's contract.
const { createFake } = require('../../app/native');

function rules() {
  const text = b => b.map(x => x.t || '').join(' ');
  return {
    round(b) { const m = /Round (\d)/.exec(text(b)); return m ? { state: 'known', number: +m[1] } : { state: 'missing' }; },
    hint(b) { return /RESULTS/i.test(text(b)) ? 'Results · new board next' : 'Show names, years and all hints'; },
    terms(b) { const m = /Make (\d) picks?/.exec(text(b)); return m ? { picks: [+m[1]] } : {}; },
    top: () => true,
    retryEvidence: (a, b) => [...b, { t: '', priorTerms: {} }],
  };
}

class LiveBoard {
  constructor() { this.reset(); }
  reset() { this.best = null; this.warning = null; }
  accept(marks) { this.best = marks.length ? { typical: 60, h: 600 } : null; return marks; }
}

function mark(name, line = 18.5) {
  return { card: { name, pace: 'Med', defense: 'Avg', minutes: 'High', era: 2010, pid: 7, ppg: 20 },
    left: 0.1, right: 0.4, y: 0.5, height: 0.05, line, over: 30, n: 50, rate: 0.6, typical: 0.6 };
}

function engine() {
  return { calls: 0, async score(boxes) { this.calls++; return { marks: boxes.filter(b => b.card).map(b => mark(b.card)), archive: [] }; } };
}

function ocr(script) {
  return {
    isReady: true, ready: Promise.resolve(), reads: [],
    async read(image, opts) { this.reads.push({ id: image.id, opts }); const r = script(image, opts); if (r instanceof Error) throw r; return r; },
  };
}

function overlay() {
  const log = [];
  const o = {};
  for (const k of ['follow', 'marks', 'clear', 'hint', 'tipSpot', 'cashTip', 'flash', 'emphasize', 'stop']) o[k] = (...a) => log.push([k, ...a]);
  o.log = log;
  o.last = k => [...log].reverse().find(e => e[0] === k);
  return o;
}

function host() {
  const calls = [];
  return { calls, call(fn, ...args) { calls.push([fn, ...args]); return Promise.resolve(); }, invalidate(g) { calls.push(['invalidateLive', g]); return Promise.resolve(true); },
    last(fn) { return [...calls].reverse().find(c => c[0] === fn); } };
}

function capture() {
  // clockOnly: tokens of frames that changed only inside the clock (frames.History).
  // textOnly: tokens of frames that changed only outside the read's text (a tap).
  const c = { stamp: 0, clocks: [], stopped: false, clockOnly: new Set(), textOnly: new Set(), withCurrent: true };
  const clockOnly = (boxes, token) => {
    for (let t = token + 1; t <= c.stamp; t++) if (!c.clockOnly.has(t)) return false;
    return true;
  };
  const current = (boxes, token) => {
    for (let t = token + 1; t <= c.stamp; t++) if (!c.clockOnly.has(t) && !c.textOnly.has(t)) return false;
    return true;
  };
  const start = (source, cb) => {
    c.source = source; c.cb = cb;
    const cap = { get stamp() { return c.stamp; }, setClock: (b, t) => c.clocks.push(t), stop: () => { c.stopped = true; } };
    if (c.withCurrent) { cap.current = current; cap.clockOnly = clockOnly; }
    return cap;
  };
  c.start = start;
  c.frame = (id, extra = {}, { clockOnly = false, textOnly = false } = {}) => {
    c.stamp++;
    if (clockOnly) c.clockOnly.add(c.stamp);
    if (textOnly) c.textOnly.add(c.stamp);
    c.cb.onActivity(Date.now());
    c.cb.onFrame({ token: c.stamp, image: { id, width: 2, height: 2, data: new Uint8Array(16), format: 'rgba' },
      content: { x: 0, y: 30, w: 400, h: 860 }, frameSize: { w: 400, h: 890 }, at: Date.now(), ...extra });
  };
  return c;
}

function world() {
  const native = createFake().add(42, { rect: { x: 100, y: 100, w: 400, h: 890 }, title: 'Pixel 8', process: 'scrcpy.exe' });
  return { native, rules: rules(), LiveBoard, engine: engine(), overlay: overlay(), host: host(), capture: capture(), tipSpotOf: () => ({ area: { x: 0.03, y: 0.28, w: 0.3, h: 0.04 }, cover: { x: 0.03, y: 0.28, w: 0.3, h: 0.04 } }) };
}

const tick = ms => new Promise(r => setTimeout(r, ms));
module.exports = { world, ocr, mark, tick };
