'use strict';
// One live session on a phone mirror window: a port of the Mac live path
// (Overlay.changed and start/disconnect/expireIfSilent/resetBoard in
// Overlay.swift, take/publish/invalidateFrame and the cashTip/flashCard checks
// in Lens.swift, 1.14.4 a1c2ffa) without anything that records data.
// Every dependency is passed in, so the whole path runs in tests with fakes.
//
// deps: {ocr, rules, LiveBoard, engine, overlay, host, native, capture,
//        tipSpotOf, timers?, readScale?}
//   capture(source, callbacks) -> {stamp, current(boxes, token), clockOnly(boxes, token),
//                                  setClock(boxes, token), stop()}
//   (current: the read's token is the newest, or every newer frame changed
//   only inside the clock and button band that read found, or on a board only
//   outside its text; clockOnly: the first two only, so the newest frame needs
//   no new read; reader/checks.js. Without current, only the newest counts)
// events (on): 'status' (text), 'ended' (reason|null), 'slow' (bool, median ms)
const { EventEmitter } = require('node:events');
const V = require('../shared/contracts');

const MAX_GAP_MS = 15_000; // Frames.maxGap
const DEBOUNCE_MS = 75;
const HINT_ALL = 'Show names, years and all hints';
// A slow PC (Windows only). A read counts only if the board stayed still while
// it ran, and boards are rarely still for long: at 1-2 s reads every board of
// the Dec 15 recordings got badges, at 3.5 s 7 of 31 (PC reader audit S1). So
// once the median of the last reads passes 2.5 s, the waiting line says why
// badges are slow to come; it goes back under 2 s. Never while cards show.
const SLOW_MS = 2500, FAST_MS = 2000, READ_SAMPLES = 7, MIN_SAMPLES = 3;
const WAITING = 'Connected · Waiting for cards';
// Still "Waiting" (the panel pauses its list on it), not the calm grey of the
// usual wait (panel.js sessionControls).
const SLOW_WAITING = 'Connected · This PC reads slowly · Waiting for a still screen';
const fmt = n => String(Number(n)); // Swift "%g" for the lines the game prints (16.5, 20)

class LiveSession extends EventEmitter {
  constructor(deps) {
    super();
    this.d = deps;
    this.t = deps.timers || { setTimeout, clearTimeout, setInterval, clearInterval, now: () => Date.now() };
    this.stopped = false;
    this.connection = 0;
    this.revision = 0;
    this.resets = 0; // revisions that no newer frame of the same board explains
    this.latest = null;
    this.lastFrame = null;
    this.working = false;
    this.board = new deps.LiveBoard();
    this.generation = 0; // LivePresentation
    this.exposed = false;
    this.frameRound = 0;
    this.lastPixel = null;
    this.timeout = null;
    this.submitted = 0;
    this.waitingForCards = false;
    this.status = null;
    this.cap = null;
    this.hwnd = null;
    this.placed = null;
    this.placementWarning = null;
    this.hasMarks = false;
    this.readTimes = []; // ms of the last plain reads (not the larger re-read)
    this.slow = false;
    this.asked = null;   // the status before the slow-PC wording
  }

  // ---- lifecycle ----------------------------------------------------------
  start(source) {
    const { native, capture, host } = this.d;
    const hwnd = source.hwnd ?? native.hwndOf(source.sourceId);
    if (!hwnd || !native.isWindow(hwnd)) return this.exit('The mirror window is gone. Pick it again.');
    this.hwnd = hwnd;
    const current = ++this.connection;
    host.invalidate(this.generation); // a reloaded page starts at generation zero
    this.watch('The mirror window sent no readable frames. Bring it to the front and reconnect.');
    this.report('Found the mirror window. Waiting for the first frame…');
    const live = cb => (...args) => { if (!this.stopped && this.connection === current) cb(...args); };
    this.cap = capture({ sourceId: source.sourceId, hwnd }, {
      onActivity: live(at => { this.expireIfSilent(at); this.lastPixel = at; }),
      onFrame: live(frame => {
        const bad = V.frame(frame);
        if (bad) { this.invalidate(); this.submitted = frame && frame.token; return this.changed(null); }
        this.invalidate();
        this.submitted = frame.token;
        this.follow(frame);
        this.changed(frame);
      }),
      onBlank: live(token => { this.invalidate(); this.submitted = token; this.changed(null); }),
      onEnded: live(error => this.exit(error && error.message ? 'Window sharing ended: ' + error.message : 'Window sharing ended. Pick the mirror window again to reconnect.')),
    });
    this.track = this.t.setInterval(() => this.position(), 100);
    return true;
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.clearTimeout();
    if (this.track) this.t.clearInterval(this.track);
    this.connection++;
    this.revision++;
    this.resets++;
    this.latest = null;
    this.exposed = false;
    if (this.cap) { try { this.cap.stop(); } catch { /* already stopped */ } }
    this.cap = null;
    this.d.overlay.stop();
  }

  exit(reason) {
    if (this.stopped) return false;
    this.stop();
    this.emit('ended', reason || null);
    return false;
  }

  // ---- position and freshness --------------------------------------------
  position() {
    if (this.stopped) return;
    this.expireIfSilent();
    if (!this.d.native.isWindow(this.hwnd)) this.exit('The mirror window closed. Pick it again to reconnect.');
  }

  expireIfSilent(now = this.t.now()) {
    if (this.lastPixel === null || now - this.lastPixel < MAX_GAP_MS) return;
    this.lastPixel = null;
    this.revision++;
    this.resets++;
    this.latest = null;
    this.board.reset();
    this.clearMarks();
    this.invalidate();
    this.take([], []);
    this.waitingForCards = false;
    this.report('Stream stale · no image for 15s · reset or rescan');
  }

  follow(frame) {
    const key = `${frame.content.x},${frame.content.y},${frame.content.w},${frame.content.h}/${frame.frameSize.w}x${frame.frameSize.h}`;
    if (key === this.placed) return;
    this.placed = key;
    this.checkAspect(frame);
    this.d.overlay.follow({ hwnd: this.hwnd, content: frame.content, frameSize: frame.frameSize });
  }

  // The overlay maps the crop onto the whole window by frameSize. A captured
  // frame whose shape is not the window's (letterboxed, or client area only)
  // would shift every badge, so it is noted once per session (overlay audit
  // L1): emitted as 'placement' and kept in this.placementWarning.
  checkAspect(frame) {
    if (this.placementWarning) return;
    const rect = this.d.native.windowRect && this.d.native.windowRect(this.hwnd);
    const f = frame.frameSize;
    if (!rect || !(rect.w > 0 && rect.h > 0 && f.w > 0 && f.h > 0)) return;
    const off = Math.abs((f.w / f.h) / (rect.w / rect.h) - 1);
    if (off <= 0.01) return;
    this.placementWarning = { frame: { w: f.w, h: f.h }, window: { w: rect.w, h: rect.h }, off: Math.round(off * 1000) / 10 };
    this.emit('placement', this.placementWarning);
  }

  // ---- frames -------------------------------------------------------------
  clearMarks() {
    this.d.overlay.clear();
    this.hasMarks = false;
  }

  // Mac invalidateFrame: one exposed set of results is cleared once.
  invalidate() {
    if (!this.exposed) return;
    this.exposed = false;
    const generation = ++this.generation;
    this.d.overlay.cashTip(null);
    const key = this.connection;
    this.d.host.invalidate(generation).then(ok => {
      if (!ok && !this.stopped && this.connection === key && this.generation === generation) {
        this.exit('Capture changed. Reconnect to rescan.');
      }
    });
  }

  changed(frame) {
    if (this.stopped) return;
    this.revision++;
    this.latest = frame;
    if (frame) this.lastFrame = frame;
    this.clearMarks();
    if (frame === null) {
      this.resets++;
      this.waitingForCards = false;
      this.report('Waiting for a readable frame from the mirror window.');
      this.board.reset();
      this.take([], []);
      if (!this.timeout) this.watch('The mirror window stopped sending readable frames. Bring it to the front and reconnect.');
      return;
    }
    if (!this.waitingForCards) {
      this.waitingForCards = true;
      this.report(WAITING);
    }
    if (!this.working) this.work();
  }

  async work() {
    this.working = true;
    try {
      while (!this.stopped && this.latest) await this.readOne();
    } finally { this.working = false; }
  }

  sleep(ms) { return new Promise(done => this.t.setTimeout(done, ms)); }

  async readOne() {
    const { ocr, rules, overlay, native } = this.d;
    // Sample the newest frame after the delay; restarting a debounce on every
    // update starved recognition on animated screens.
    await this.sleep(DEBOUNCE_MS);
    if (!ocr.isReady && !this.stopped) {
      this.watch('Text recognition did not start. Use Open board for manual entry.', 180);
      overlay.hint('Starting text recognition…');
      const original = this.connection;
      await ocr.ready.catch(() => {});
      if (this.stopped || this.connection !== original) return;
      this.clearTimeout();
    }
    const frame = this.latest;
    if (this.stopped || !frame) return;
    const key = this.revision, base = this.resets, link = this.connection, token = this.submitted;
    this.latest = null;
    const current = () => !this.stopped && link === this.connection;
    // Mac: a read counts only while its frame is the newest. A Windows read
    // can outlast the 1 s clock tick, so it also counts when every newer
    // frame changed only inside the clock it found (cap.current).
    const fresh = boxes => current() && !!this.cap && base === this.resets &&
      (typeof this.cap.current === 'function' ? this.cap.current(boxes, token)
        : key === this.revision && token === this.cap.stamp);
    try {
      this.watch('Reading the cards timed out. Try again or open a screenshot in Open board.');
      const opts = this.d.readScale ? { scale: this.d.readScale } : undefined;
      const started = this.now();
      const boxes = await ocr.read(frame.image, opts);
      this.timed(this.now() - started);
      if (!current()) return;
      if (!fresh(boxes)) return;
      this.cap.setClock(boxes, token);
      let marks = await this.score(boxes);
      let accepted = boxes;
      // A still board may never send a second frame: re-read the same pixels
      // once, larger, when the line or hints were missed.
      if (marks.length === 0 && fresh(boxes) && rules.hint(boxes) === HINT_ALL) {
        const big = await ocr.read(frame.image, { scale: 2 * (this.d.readScale || 1) }).catch(() => null);
        if (big && fresh(boxes)) {
          accepted = rules.retryEvidence(boxes, big);
          if (this.cap) this.cap.setClock(accepted, token);
          marks = await this.score(big);
        }
      }
      if (!current()) return;
      this.clearTimeout();
      if (this.latest === null && key !== this.revision) {
        this.watch('The mirror window stopped sending readable frames. Bring it to the front and reconnect.');
      }
      if (!fresh(accepted)) return;
      this.expireIfSilent();
      if (!fresh(accepted)) return;
      // Newer frames that only moved the clock show this same board: no re-read.
      // A read that counts because its text is unchanged (cap.current after a
      // tap) still re-reads the newest frame: a card may have been dealt where
      // it saw no text.
      if (this.latest && this.latest.token === this.cap.stamp &&
          (typeof this.cap.clockOnly !== 'function' || this.cap.clockOnly(accepted, token))) this.latest = null;
      if (!native.isWindow(this.hwnd)) { this.exit('The mirror window closed. Pick it again to reconnect.'); return; }
      marks = this.board.accept(marks, accepted);
      overlay.hint(null);
      overlay.marks(marks, this.board.best);
      this.hasMarks = marks.length > 0;
      if (this.board.warning && this.board.warning.startsWith('Extra card')) this.take([], []);
      else this.take(marks, accepted);
      const rates = marks.filter(m => m.rate !== undefined && m.rate !== null).length;
      if (marks.length === 0) {
        const hint = rules.hint(accepted);
        overlay.hint(this.board.warning || (hint.startsWith('Results') ? hint : 'Waiting for cards'));
      } else {
        this.waitingForCards = false;
        const state = rates === 0 ? 'Connected · Check the cards below'
          : `Connected · ${rates} ${rates === 1 ? 'rate' : 'rates'} over ${fmt(marks[0].line)}`;
        this.report(this.board.warning ? 'Connected · ' + this.board.warning : state);
      }
    } catch (error) {
      if (key === this.revision && !this.stopped) this.exit('Could not read the image. ' + (error && error.message || ''));
    }
  }

  async score(boxes) {
    const round = this.d.rules.round(boxes);
    const number = round && round.state === 'known' ? round.number : 0;
    const result = await this.d.engine.score(boxes, number);
    if (result.archive && result.archive.length) this.d.host.call('lensArchive', result.archive);
    const bad = V.marks(result.marks);
    if (bad) throw new Error('odds engine returned a bad mark: ' + bad);
    return result.marks;
  }

  take(marks, boxes) {
    this.publish(marks, boxes);
    if (marks.length) {
      const spot = this.d.tipSpotOf(boxes);
      if (spot) this.d.overlay.tipSpot(spot); // a frame without one keeps the last (the header is pinned)
    }
  }

  publish(marks, boxes) {
    const { rules, host } = this.d;
    const round = rules.round(boxes);
    const number = round && round.state === 'known' ? round.number : 0;
    const reset = rules.hint(boxes).startsWith('Results');
    if (marks.length) this.exposed = true;
    this.frameRound = reset ? 0 : number;
    const rows = JSON.parse(JSON.stringify(marks)); // no raw OCR text or pixels go to the panel
    host.call('liveFrame', rows, number, reset, rules.terms(boxes), this.generation, rules.top(boxes));
  }

  // ---- panel actions --------------------------------------------------------
  // Mac 'cashTip': this frame's generation, round and line, or no title to take it down.
  cashTip(body) {
    const { overlay } = this.d;
    const title = body && body.title;
    if (typeof title !== 'string' || !title) return overlay.cashTip(null);
    const tip = { title, detail: body.detail, round: body.round, line: body.line, quiet: body.quiet === true };
    if (this.stopped || !this.status || !this.exposed || body.generation !== this.generation ||
        tip.round !== this.frameRound || V.cashTip(tip)) return overlay.cashTip(null);
    overlay.cashTip(tip);
  }

  flashCard(body) {
    if (this.stopped || !this.status || !this.exposed || !body || V.card(body.card)) return;
    this.d.overlay.flash(body.card);
  }

  emphasize(on) { if (!this.stopped) this.d.overlay.emphasize(!!on); }

  resetBoard() {
    if (this.stopped || !this.status) return;
    this.board.reset();
    this.revision++;
    this.resets++;
    this.latest = null;
    this.clearMarks();
    this.d.overlay.cashTip(null);
    this.d.overlay.hint('Scroll to read the board');
    const first = this.revision, frame = this.lastFrame;
    this.t.setTimeout(() => {
      if (!this.stopped && this.revision === first && frame) this.changed(frame);
    }, 100);
  }

  // ---- status ---------------------------------------------------------------
  report(text) {
    this.asked = text;
    const shown = this.slow && text === WAITING ? SLOW_WAITING : text;
    if (shown === this.status) return;
    this.status = shown;
    this.d.host.call('overlayStatus', shown);
    this.emit('status', shown);
  }

  now() { return this.t.now ? this.t.now() : Date.now(); }

  // Median of the last plain reads; says so on the waiting line when slow.
  timed(ms) {
    if (!(ms >= 0)) return;
    this.readTimes.push(ms);
    if (this.readTimes.length > READ_SAMPLES) this.readTimes.shift();
    if (this.readTimes.length < MIN_SAMPLES) return;
    const sorted = [...this.readTimes].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const slow = this.slow ? median >= FAST_MS : median > SLOW_MS;
    if (slow === this.slow) return;
    this.slow = slow;
    this.emit('slow', slow, median);
    if (this.asked === WAITING && !this.stopped) this.report(WAITING);
  }

  watch(reason, seconds = 15) {
    this.clearTimeout();
    this.timeout = this.t.setTimeout(() => { this.timeout = null; if (!this.stopped) this.exit(reason); }, seconds * 1000);
  }

  clearTimeout() {
    if (this.timeout) this.t.clearTimeout(this.timeout);
    this.timeout = null;
  }
}

module.exports = { LiveSession, MAX_GAP_MS, HINT_ALL };
