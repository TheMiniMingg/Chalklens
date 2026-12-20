'use strict';
// Live capture of the chosen phone mirror window (Electron main side).
//
// The Mac reads the Chalkboard window with ScreenCaptureKit (Frames in
// overlay/Overlay.swift, 1.14.4 a1c2ffa). Here a hidden window in its own
// in-memory session asks for the window with getDisplayMedia; this module's
// display-media handler grants exactly the source the user picked and
// nothing else. The page (capture-page.js) crops each frame to the phone
// screen, runs the Mac change check (frames.js) and sends only changed
// frames back over a MessagePort.
//
//   const cap = capture({ sourceId, hwnd }, { onFrame, onBlank, onActivity, onEnded });
//   cap.stamp                 newest token
//   cap.current(boxes, token)  does a read of frame `token` still count: its
//                              token is the newest, or every later frame changed
//                              only inside the clock and button band this read
//                              found, or (on a board) only outside its text
//                              (checks.js)
//   cap.clockOnly(boxes, token) the first two only: the newest frame shows the
//                              same board and needs no new read
//   cap.setClock(boxes, token) mask the OCR-confirmed clock, and move the
//                              button band to the buttons this read found, in
//                              the change check (for a current read; returns
//                              whether it was sent)
//   cap.stop()
//
// Nothing is written to disk: the session is in memory and frames stay in
// memory until the read that asked for them is done.
const path = require('node:path');
const frames = require('./frames');
const { checks } = require('./checks');

const PARTITION = 'lens-capture'; // no "persist:" prefix: in memory only
const PLACE_MS = 250;             // how often the window's place is checked
const GONE_MS = 1500;             // window rect missing this long: it closed
const START_MS = 15000;           // sharing must start within this

let grant = null;    // {wc, source:{id, name}} the handler may grant, or null
let prepared = null; // the capture session, once its handlers are set

const sameFrame = (a, b) => !!a && !!b && a.processId === b.processId && a.routingId === b.routingId;

function prepare(electron) {
  if (prepared) return prepared;
  const ses = electron.session.fromPartition(PARTITION, { cache: false });
  // Only the capture page of the current session, only video, only the
  // window the user picked. Anything else is denied (callback(null) hangs
  // nothing: getDisplayMedia rejects with NotAllowedError).
  ses.setDisplayMediaRequestHandler((request, callback) => {
    const g = grant;
    const ok = g && !g.wc.isDestroyed() && request.videoRequested && !request.audioRequested &&
      sameFrame(request.frame, g.wc.mainFrame);
    if (ok) callback({ video: { id: g.source.id, name: g.source.name } });
    else callback(null);
  });
  const allowed = new Set(['media', 'display-capture']);
  ses.setPermissionRequestHandler((wc, permission, done) => done(!!grant && wc === grant.wc && allowed.has(permission)));
  ses.setPermissionCheckHandler((wc, permission) => !!grant && wc === grant.wc && allowed.has(permission));
  prepared = ses;
  return ses;
}

function capture(source, callbacks = {}, opts = {}) {
  const electron = opts.electron || require('electron');
  const native = opts.native || require('../app/native');
  const { BrowserWindow, MessageChannelMain } = electron;
  const ses = prepare(electron);
  const hwnd = source.hwnd;
  let stamp = 0, stopped = false, started = false, port = null, placeTimer = null, startTimer = null;
  let lastPlace = '', goneSince = null;
  const placeMs = opts.placeMs || PLACE_MS, goneMs = opts.goneMs || GONE_MS;
  const history = new frames.History(); // copy of the page's, from the frames it sends
  // The button band the page uses (frames.buttonBand of the last read sent
  // with one), for the crop it was found on; the page drops it on a new crop.
  let band = null, bandEpoch = null, epoch = null;
  const bandInUse = () => (band && bandEpoch === epoch ? band : null);
  const read = checks({
    history,
    stamp: () => stamp,
    band: bandInUse,
    stopped: () => stopped,
    take(rect, own, token) {
      // The page checks again against its own newest frame.
      post({ type: 'clock', rect, band: own, token });
      if (own) { band = own; bandEpoch = epoch; }
    },
  });

  const win = new BrowserWindow({
    show: false, width: 320, height: 240, skipTaskbar: true, focusable: false, title: 'Chalk Lens capture',
    webPreferences: {
      session: ses, preload: path.join(__dirname, 'capture-preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false,
    },
  });
  const wc = win.webContents;
  grant = { wc, source: { id: String(source.sourceId), name: 'Phone mirror' } };

  function cleanup() {
    stopped = true;
    if (placeTimer) clearInterval(placeTimer);
    if (startTimer) clearTimeout(startTimer);
    placeTimer = startTimer = null;
    if (grant && grant.wc === wc) grant = null;
    if (port) { try { port.postMessage({ type: 'stop' }); port.close(); } catch { /* closed */ } }
    port = null;
    if (!win.isDestroyed()) win.destroy();
  }
  function end(error) {
    if (stopped) return;
    cleanup();
    if (callbacks.onEnded) callbacks.onEnded(error ? (error instanceof Error ? error : new Error(String(error))) : null);
  }
  const post = message => { if (port && !stopped) port.postMessage(message); };

  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', event => event.preventDefault());
  wc.on('render-process-gone', (event, details) => end(new Error('the capture page stopped (' + (details && details.reason) + ')')));
  win.on('closed', () => end(stopped ? null : new Error('the capture window closed')));

  function place() {
    if (stopped) return;
    const windowRect = native.windowRect(hwnd), clientRect = native.clientRect ? native.clientRect(hwnd) : null;
    if (!windowRect) {
      goneSince = goneSince || Date.now();
      if (Date.now() - goneSince >= goneMs) end(new Error('the mirror window closed'));
      return;
    }
    goneSince = null;
    const key = JSON.stringify([windowRect, clientRect]);
    if (key === lastPlace) return;
    lastPlace = key;
    post({ type: 'place', windowRect, clientRect });
  }

  function receive(event) {
    if (stopped) return;
    const m = event.data || {};
    const at = Date.now();
    switch (m.type) {
      case 'activity':
        if (callbacks.onActivity) callbacks.onActivity(at);
        break;
      case 'blank':
        if (!Number.isInteger(m.token)) return;
        stamp = m.token;
        history.add(m.token, null);
        if (callbacks.onBlank) callbacks.onBlank(m.token);
        break;
      case 'frame': {
        if (!Number.isInteger(m.token) || !m.image || !m.image.data) return;
        stamp = m.token;
        const d = m.image.data;
        const data = d instanceof Uint8Array ? d : new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
        const t = m.thumb;
        const thumb = !t ? null : t instanceof Uint8Array ? t : new Uint8Array(t.buffer, t.byteOffset, t.byteLength);
        history.add(m.token, thumb && thumb.length === frames.WIDTH * frames.HEIGHT ? thumb : null,
          m.content ? { w: m.content.w, h: m.content.h } : null, m.epoch);
        epoch = m.epoch;
        if (callbacks.onFrame) {
          callbacks.onFrame({
            token: m.token, at,
            image: { width: m.image.width, height: m.image.height, data, format: 'rgba' },
            content: m.content, frameSize: m.frameSize, thumb,
          });
        }
        break;
      }
      case 'first':
        if (opts.onFirstFrame) opts.onFirstFrame({ w: m.w, h: m.h });
        break;
      case 'ended':
        end(new Error(m.error || 'window sharing ended'));
        break;
      default:
    }
  }

  wc.once('did-finish-load', async () => {
    if (stopped) return;
    const channel = new MessageChannelMain();
    port = channel.port1;
    port.on('message', receive);
    port.start();
    wc.postMessage('lens-capture-port', null, [channel.port2]);
    place();
    placeTimer = setInterval(place, placeMs);
    startTimer = setTimeout(() => { if (!started) end(new Error('the mirror window did not start sharing')); }, START_MS);
    try {
      // userGesture: getDisplayMedia needs a user activation in Chromium; this
      // hidden page has none of its own.
      const info = await wc.executeJavaScript(`window.lensCapture.start(${JSON.stringify({ sourceId: String(source.sourceId) })})`, true);
      if (stopped) return;
      started = true;
      if (startTimer) clearTimeout(startTimer);
      startTimer = null;
      if (opts.onStarted) opts.onStarted(info);
    } catch (error) {
      end(new Error('could not share the window: ' + (error && error.message || error)));
    }
  });
  win.loadFile(path.join(__dirname, 'capture.html')).catch(error => end(error));

  return {
    get stamp() { return stamp; },
    ...read,

    stop() { if (!stopped) cleanup(); },
  };
}

module.exports = { capture, PARTITION, PLACE_MS };
