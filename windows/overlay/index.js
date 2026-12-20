'use strict';
// The badges and the cash-out tip on the phone mirror window (Electron main).
// A port of the Mac Overlay class's window side and BadgeView's state
// (overlay/Overlay.swift, 1.14.4, 03cbdc3): one transparent, frameless,
// always-on-top, click-through window that never takes focus, placed over the
// phone screen inside the mirror window and following it.
//
//   const overlay = require('./overlay').create({ native, ownWindows });
//   overlay.follow({ hwnd, content, frameSize }); // again with the same hwnd to update the crop
//   overlay.marks(marks, best);  overlay.clear();  overlay.hint(text|null)
//   overlay.tipSpot(spot|null);  overlay.cashTip(tip|null);  overlay.flash(card)
//   overlay.emphasize(on);  overlay.stop();
//   require('./overlay').tipSpotOf(boxes) -> {area, cover} | null
//
// See README.md for the rules and how this differs from the Mac.

const path = require('node:path');
const P = require('./present');
const { tipSpotOf } = require('./tipspot');
const V = require('../shared/contracts');

const fin = v => typeof v === 'number' && Number.isFinite(v);

// A window handle as a string key: numbers, bigints, '0x..' strings and
// Electron's getNativeWindowHandle() buffers all compare.
function handleKey(h) {
  if (h === null || h === undefined) return null;
  try {
    if (Buffer.isBuffer(h)) return String(h.length >= 8 ? h.readBigUInt64LE(0) : BigInt(h.readUInt32LE(0)));
    if (typeof h === 'bigint') return String(h);
    if (typeof h === 'number') return Number.isInteger(h) && h > 0 ? String(BigInt(h)) : null;
    if (typeof h === 'string' && /^(0x[0-9a-f]+|[0-9]+)$/i.test(h.trim())) return String(BigInt(h.trim()));
  } catch { /* not a handle */ }
  return null;
}

// The phone screen on the desktop, in DIPs: the crop of the captured frame,
// scaled onto the mirror window's DIP rect. Whole DIPs, edges rounded.
function contentBounds(dip, content, frameSize) {
  if (!dip || !(dip.w > 0) || !(dip.h > 0)) return null;
  let fx = 0, fy = 0, fw = 1, fh = 1;
  if (content && frameSize && frameSize.w > 0 && frameSize.h > 0) {
    fx = content.x / frameSize.w; fy = content.y / frameSize.h;
    fw = content.w / frameSize.w; fh = content.h / frameSize.h;
  }
  if (![fx, fy, fw, fh].every(fin) || !(fw > 0) || !(fh > 0)) return null;
  const x0 = Math.round(dip.x + fx * dip.w), y0 = Math.round(dip.y + fy * dip.h);
  const x1 = Math.round(dip.x + (fx + fw) * dip.w), y1 = Math.round(dip.y + (fy + fh) * dip.h);
  return x1 - x0 >= 1 && y1 - y0 >= 1 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

// The real window. Tests pass their own host with the same methods.
function electronHost() {
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({
    show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, thickFrame: false,
    title: 'Chalk Lens overlay', paintWhenInitiallyHidden: true,
    webPreferences: {
      preload: path.join(__dirname, 'renderer', 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      backgroundThrottling: false, spellcheck: false,
    },
  });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, 'screen-saver');
  // Lens must never read its own badges, whatever captures the screen.
  win.setContentProtection(true);
  win.setMenu(null);
  const listeners = { drawn: [], presented: [] };
  win.webContents.ipc.on('chalk-overlay:drawn', (_e, seq, placed) => listeners.drawn.forEach(f => f(seq, placed)));
  win.webContents.ipc.on('chalk-overlay:presented', (_e, seq) => listeners.presented.forEach(f => f(seq)));
  let ready = false, queued = null;
  win.webContents.on('did-finish-load', () => { ready = true; if (queued) win.webContents.send('chalk-overlay:scene', ...queued); queued = null; });
  win.webContents.on('render-process-gone', () => { ready = false; if (!win.isDestroyed()) win.webContents.reload(); });
  // A page may never open anything or navigate away.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  const alive = () => !win.isDestroyed();
  return {
    send(scene, seq) {
      if (!alive()) return;
      if (ready) win.webContents.send('chalk-overlay:scene', scene, seq); else queued = [scene, seq];
    },
    setBounds(b) { if (alive()) win.setBounds(b, false); },
    show() { if (alive()) { win.showInactive(); win.moveTop(); } },
    hide() { if (alive()) win.hide(); },
    raise() { if (alive() && win.isVisible()) win.moveTop(); },
    visible: () => alive() && win.isVisible(),
    onDrawn(f) { listeners.drawn.push(f); },
    onPresented(f) { listeners.presented.push(f); },
    // Lens's own windows: the panel may be in front without hiding the badges.
    ownWindows: () => BrowserWindow.getAllWindows().filter(w => !w.isDestroyed()).map(w => w.getNativeWindowHandle()),
    isOwn: key => alive() && handleKey(win.getNativeWindowHandle()) === key,
    destroy() { if (alive()) win.destroy(); },
  };
}

// native      windows/app/native.js (or its createFake()).
// ownWindows  () => Lens's own window handles: with one of them in front (the
//             panel, the window picker) the badges stay up.
// drawHints   draw hint() text on the game while there are no marks. Off, as
//             on the Mac in live mode; the hint is kept for status().
function create({ native, ownWindows = null, host, drawHints = false, interval = 50, hideDelay = 150, onStatus = null, setInterval: every = setInterval, clearInterval: stopEvery = clearInterval, setTimeout: later = setTimeout } = {}) {
  if (!native) throw new Error('overlay.create needs native (windows/app/native.js)');
  let win = host || null;
  const getHost = () => {
    if (!win) {
      win = electronHost();
      wire(win);
    }
    return win;
  };
  let target = null;               // {hwnd, key, content, frameSize}
  let state = { marks: [], best: null, emphasize: true, hint: null, tip: null, spot: null, flash: null };
  let seq = 0, sentSeq = 0, drawnSeq = 0, presentedSeq = 0, blankSeq = 0;
  let flashes = 0, timer = null, hiding = null, pushQueued = false, stopped = false;
  let status = { state: 'idle', visible: false }, bounds = null, lastForeground = null, lastPlaced = null;

  function wire(h) {
    h.onDrawn((n, placed) => { if (n > drawnSeq) { drawnSeq = n; lastPlaced = placed || null; } });
    h.onPresented(n => {
      if (n > presentedSeq) presentedSeq = n;
      if (hiding && presentedSeq >= hiding.seq) finishHide();
    });
  }
  if (host) wire(host);

  const report = next => {
    if (next.state === status.state && next.visible === status.visible && next.error === status.error) return;
    status = next;
    if (onStatus) try { onStatus({ ...status }); } catch { /* the caller's problem */ }
  };

  // One scene message per turn of the event loop, whatever changed.
  function push() {
    if (pushQueued || stopped) return;
    pushQueued = true;
    queueMicrotask(() => {
      pushQueued = false;
      if (stopped || !win) return;
      const scene = hiding ? P.empty() : P.scene(state, { drawHints });
      sentSeq = ++seq;
      win.send(scene, sentSeq);
    });
  }

  // Hide only after a blank frame is on screen, so showing again never brings
  // back old badges for a frame. A slow renderer is hidden after hideDelay.
  function startHide() {
    if (hiding || !win || !win.visible()) return;
    hiding = { seq: seq + 1 };
    push();
    const mine = hiding;
    later(() => { if (hiding === mine) finishHide(); }, hideDelay);
  }
  function finishHide() {
    hiding = null;
    if (win) win.hide();
    if (!wantShown()) return;
    show(); // the window came back while the blank frame was drawn
  }
  function show() {
    if (!win || !bounds) return;
    const wasHiding = !!hiding, wasHidden = !win.visible();
    hiding = null;
    if (wasHiding || wasHidden) push();
    if (wasHidden) win.show();
  }

  let tracked = 'idle';
  const wantShown = () => !stopped && !!target && tracked === 'shown';

  function foregroundOk(fg) {
    const key = handleKey(fg);
    if (!key) return false;
    if (key === target.key) return true;
    if (win && win.isOwn && win.isOwn(key)) return true; // the overlay itself
    try {
      const own = typeof ownWindows === 'function' ? ownWindows() : (win && win.ownWindows ? win.ownWindows() : []);
      return (Array.isArray(own) ? own : []).some(h => handleKey(h) === key);
    } catch { return false; }
  }

  // The 10+ Hz check (Overlay.position): place the window on the phone screen,
  // and show it only while the mirror window is there and in front.
  function tick() {
    if (stopped || !target) return;
    let next = 'shown';
    let dip = null, fg = null;
    try {
      dip = native.dipRect(target.hwnd);
      if (!dip) next = 'gone';
      else if (native.isMinimized(target.hwnd)) next = 'minimized';
      else if (!native.isVisible(target.hwnd)) next = 'hidden';
      else {
        fg = native.foreground();
        if (!foregroundOk(fg)) next = 'background';
      }
    } catch (e) {
      next = 'gone';
    }
    const b = next === 'gone' ? null : contentBounds(dip, target.content, target.frameSize);
    if (next === 'shown' && !b) next = 'hidden';
    const h = getHost();
    if (b && (!bounds || b.x !== bounds.x || b.y !== bounds.y || b.width !== bounds.width || b.height !== bounds.height)) {
      bounds = b;
      h.setBounds(b);
    }
    // A mirror window that is itself always on top would cover the badges
    // when clicked: lift the overlay each time the mirror comes to the front.
    const fgKey = handleKey(fg);
    if (next === 'shown' && fgKey && fgKey !== lastForeground && h.raise) h.raise();
    lastForeground = fgKey;
    tracked = next;
    if (wantShown()) show(); else startHide();
    report({ state: next, visible: next === 'shown' });
  }

  function startTracking() {
    if (timer) return;
    timer = every(tick, interval);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  const api = {
    follow({ hwnd, content = null, frameSize = null } = {}) {
      if (stopped) return;
      const key = handleKey(hwnd);
      if (!key) throw new Error('overlay.follow needs the mirror window handle');
      if (content && V.rect(content)) content = null;
      if (frameSize && !(fin(frameSize.w) && fin(frameSize.h) && frameSize.w > 0 && frameSize.h > 0)) frameSize = null;
      if (!target || target.key !== key) {
        // Another window: nothing from the last one carries over.
        state = { ...state, marks: [], best: null, hint: null, tip: null, spot: null, flash: null };
        bounds = null;
        lastForeground = null;
      }
      target = { hwnd, key, content, frameSize };
      getHost();
      startTracking();
      tick();
      push();
    },
    // A new set of marks replaces the last (BadgeView.marks). The tip belongs
    // to one board: no marks or another line takes it down.
    marks(marks, best = null) {
      if (stopped) return;
      const bad = V.marks(marks);
      if (bad) {
        state = { ...state, marks: [], best: null, tip: null };
        report({ ...status, error: 'Dropped a frame: ' + bad });
        push();
        return;
      }
      const tip = state.tip && marks.length && marks.every(m => m.line === state.tip.line) ? state.tip : null;
      const okBest = best && (best.typical === null || Number.isInteger(best.typical)) && Number.isInteger(best.h) ? best : null;
      state = { ...state, marks: marks.slice(), best: okBest, tip, hint: null };
      if (status.error) report({ state: status.state, visible: status.visible });
      push();
    },
    // A changed or blank frame: the badges go at once (Overlay.changed).
    clear() {
      if (stopped) return;
      state = { ...state, marks: [], hint: null, tip: null };
      push();
    },
    hint(text) {
      if (stopped) return;
      state = { ...state, hint: typeof text === 'string' && text ? text : null };
      push();
    },
    // A frame without a spot keeps the last: the header is pinned (Overlay.placeTip).
    tipSpot(spot) {
      if (stopped || !spot) return;
      if (V.rect(spot.area) || V.rect(spot.cover)) return;
      state = { ...state, spot: { area: { ...spot.area }, cover: { ...spot.cover } } };
      push();
    },
    cashTip(tip) {
      if (stopped) return;
      state = { ...state, tip: tip && !V.cashTip(tip) ? { title: tip.title, detail: tip.detail, round: tip.round, line: tip.line } : null };
      push();
    },
    // The panel's click: this card's badge blinks (BadgeView.flash).
    flash(card) {
      if (stopped || V.card(card)) return;
      state = { ...state, flash: { key: P.flashKey(card), id: ++flashes } };
      push();
    },
    emphasize(on) {
      if (stopped) return;
      state = { ...state, emphasize: on !== false };
      push();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (timer) stopEvery(timer);
      timer = null;
      target = null;
      state = { marks: [], best: null, emphasize: true, hint: null, tip: null, spot: null, flash: null };
      if (win) { win.hide(); win.destroy(); }
      report({ state: 'stopped', visible: false });
    },
    // For the pipeline's status line and for tests.
    status: () => ({ ...status, bounds: bounds && { ...bounds }, hint: state.hint, drawn: drawnSeq, sent: sentSeq, placed: lastPlaced }),
    scene: () => P.scene(state, { drawHints }),
  };
  return api;
}

module.exports = { create, tipSpotOf, contentBounds, handleKey };
