'use strict';
// Chalk Lens for Windows: Electron main. Hosts the panel page, lets the user
// pick the phone mirror window, runs the live session (live.js) and Open board.
// Nothing is recorded: no History, no ladder book, no logs, no files written
// besides Electron's own cache.
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, ipcMain, dialog, clipboard, nativeImage, screen, desktopCapturer, shell } = require('electron');
const native = require('./native');
const { PanelHost } = require('./host');
const { LiveSession } = require('./live');
const { OpenBoard, fromNativeImage } = require('./openboard');
const picker = require('./picker');
const { createDatabase } = require('./database');

const root = path.resolve(__dirname, '..');
app.setAppUserModelId('design.minime.chalklens.windows');
if (!app.requestSingleInstanceLock()) app.quit();

// Each part is built by its own thread; a missing part is reported, not hidden.
function part(name, load) {
  try { return { ok: true, value: load() }; } catch (error) { return { ok: false, error: `${name}: ${error.message}` }; }
}
const resources = app.isPackaged ? process.resourcesPath : root;
const readerPart = part('card reader', () => require(path.join(root, 'reader')));
const enginePart = part('odds engine', () => require(path.join(root, 'engine')));
const overlayPart = part('overlay', () => require(path.join(root, 'overlay')));

// Cloud end-to-end tests only (never in a packaged Windows build, so friends'
// copies write nothing; the Linux test build of the packaged layout takes
// them): LENS_E2E_SOURCE picks a window by title without the picker,
// LENS_E2E_TRACE appends every panel call and overlay call as JSON lines.
const e2e = app.isPackaged && process.platform === 'win32' ? {} : { source: process.env.LENS_E2E_SOURCE, trace: process.env.LENS_E2E_TRACE };
function traced(name, target) {
  if (!e2e.trace) return target;
  const started = Date.now();
  const note = (fn, args) => fs.appendFileSync(e2e.trace, JSON.stringify({ t: Date.now() - started, part: name, fn, args }) + '\n');
  return new Proxy(target, { get(obj, key) {
    const v = obj[key];
    if (typeof v !== 'function') return v;
    return (...args) => { if (name !== 'panel' || key === 'call') note(name === 'panel' ? args[0] : key, name === 'panel' ? args.slice(1) : args); return v.apply(obj, args); };
  } });
}

let panel = null, host = null, ocr = null, engine = null, session = null, choosing = false, pinned = false, openBoard = null, database = null;
let showingDetails = false;

function panelPage() {
  const built = path.join(root, 'panel', 'build', 'ChalkLens.html');
  return fs.existsSync(built) ? built : path.join(__dirname, 'missing-panel.html');
}

// Mac panel widths are the page's own width, with overlay scroll bars. Here
// the page is the window's content and a scroll bar takes 17 px of it, so the
// page gets the Mac width + 17 (panel thread: matches the Mac layout within a
// few px). Heights stay the Mac window heights.
const SCROLLBAR = 17;
function setDetails(visible, live = false) {
  if (!panel) return;
  const area = screen.getDisplayMatching(panel.getBounds()).workArea;
  const [outerW] = panel.getSize(), [innerW] = panel.getContentSize();
  const frame = Math.max(0, outerW - innerW); // left and right window borders
  const height = live ? Math.min(730, area.height - 28) : visible ? Math.min(558, area.height - 56) : 274;
  const width = (visible || live ? 356 : 358) + SCROLLBAR + frame;
  panel.setMinimumSize((visible || live ? 334 : 340) + SCROLLBAR + frame, visible || live ? 440 : 224);
  const b = panel.getBounds();
  const right = Math.min(area.x + area.width, b.x + b.width);
  panel.setBounds({ x: Math.max(area.x, right - width), y: Math.max(area.y, b.y), width, height });
}

function createPanel() {
  panel = new BrowserWindow({
    // useContentSize: the widths are the page's (see setDetails).
    width: 358 + SCROLLBAR, height: 274, minWidth: 340 + SCROLLBAR, minHeight: 224, useContentSize: true, title: 'Chalk Lens', show: false,
    backgroundColor: '#0f1b16', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload-panel.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  host = traced('panel', new PanelHost(panel.webContents));
  panel.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  panel.webContents.on('will-navigate', event => event.preventDefault());
  shortcuts(panel.webContents);
  panel.on('focus', () => { if (pinned && !choosing) panel.setAlwaysOnTop(true); });
  panel.once('ready-to-show', () => panel.show());
  panel.webContents.on('did-finish-load', async () => {
    const missing = [readerPart, enginePart, overlayPart].filter(p => !p.ok).map(p => p.error);
    await host.call('configureLens', app.getVersion(), true, true);
    showingDetails = false; // a loaded page starts with its details hidden
    await host.call('restorePanel', null, pinned);
    host.ready = true;
    if (missing.length) return host.call('overlayEnded', 'This build is missing a part: ' + missing.join('; '), false, false);
    if (ocr) ocr.ready.then(() => host.call('readerReady', true), () => host.call('readerReady', false));
    if (e2e.source) {
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } });
      const pick = sources.find(src => src.name === e2e.source);
      if (pick) startSession({ sourceId: pick.id, hwnd: native.hwndOf(pick.id), title: pick.name });
      else host.call('overlayEnded', 'E2E: no window named ' + e2e.source, false, false);
    }
  });
  // The panel is Lens's main window: closing it quits, even while the
  // overlay or capture helper windows still exist.
  panel.on('closed', () => { panel = null; host = null; stopSession(); app.quit(); });
  panel.loadFile(panelPage());
  routeActions();
}

// Mac Lens.browseDatabase (menu Browse Database, Cmd+D): any time but while the
// window picker is open. The pinned panel stops floating while the Database
// window is up, and floats again when it is focused (windowDidBecomeKey).
function browseDatabase() {
  if (choosing) return;
  if (!database) database = createDatabase({ electron: require('electron'), file: path.join(root, 'panel', 'build', 'Chalkboard.html'), parent: () => panel });
  if (database.open() && panel && !panel.isDestroyed()) panel.setAlwaysOnTop(false);
}

// Mac Lens.openScreenshots (Cmd+O): only with the panel ready, no live
// overlay, no picker and no read in progress; shows the details first.
function openScreenshots() {
  if (!host || !host.ready || session || choosing || (openBoard && openBoard.pending)) return;
  if (!showingDetails) host.call('details', true);
  host.call('request', 'open');
}

// The Mac menu's shortcuts (main.js has no menu): Ctrl+D and Ctrl+O. Text
// size keys (Ctrl+plus, minus, 0) are the page's own.
function shortcuts(wc) {
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.control || input.alt || input.shift || input.meta) return;
    const key = String(input.key || '').toLowerCase();
    if (key === 'd') { event.preventDefault(); browseDatabase(); }
    else if (key === 'o') { event.preventDefault(); openScreenshots(); }
  });
}

function ownSources() {
  return new Set(BrowserWindow.getAllWindows().map(w => w.getMediaSourceId()));
}

async function chooseWindow() {
  if (session || choosing || !readerPart.ok || !enginePart.ok || !overlayPart.ok) return;
  choosing = true;
  host.call('choosingWindow');
  const pick = await picker.choose({ BrowserWindow, desktopCapturer, ipcMain, native, parent: panel, own: ownSources });
  choosing = false;
  if (!pick) return host.call('overlayEnded', 'No window chosen. Pick the phone mirror window to start.', false, true);
  startSession(pick);
}

function startSession(pick) {
  const overlay = traced('overlay', overlayPart.value.create({ native, ownWindows: () => BrowserWindow.getAllWindows().map(w => native.hwndOf(w.getMediaSourceId())) }));
  const reader = readerPart.value;
  session = new LiveSession({
    ocr, rules: reader.rules, LiveBoard: reader.LiveBoard, engine, overlay, host, native,
    capture: (source, callbacks) => reader.capture(source, callbacks),
    tipSpotOf: overlayPart.value.tipSpotOf,
  });
  session.on('ended', reason => finishSession(reason));
  // Badges would be shifted (frame shape is not the window's): for the test trace and logs.
  session.on('placement', note => {
    console.warn('Chalk Lens: the captured frame is not the shape of the mirror window', JSON.stringify(note));
    if (e2e.trace) fs.appendFileSync(e2e.trace, JSON.stringify({ part: 'live', fn: 'placement', args: [note] }) + '\n');
  });
  // Reads slower than about 2.5 s: the waiting line says so (PC reader audit S1).
  session.on('slow', (slow, median) => {
    console.warn(`Chalk Lens: reads ${slow ? 'slow' : 'back to normal'}, median ${Math.round(median)} ms`);
    if (e2e.trace) fs.appendFileSync(e2e.trace, JSON.stringify({ part: 'live', fn: 'slow', args: [slow, Math.round(median)] }) + '\n');
  });
  setDetails(true, true);
  besideMirror(pick);
  panel.setAlwaysOnTop(pinned);
  session.start(pick);
}

// A panel over the phone screen hides the badges under it (the overlay cuts
// them out), so when a session starts with the panel over the mirror window,
// the panel moves beside it: right if it fits on that screen, else left.
function besideMirror(pick) {
  if (!panel) return;
  const hwnd = pick.hwnd ?? native.hwndOf(pick.sourceId);
  const m = hwnd ? native.dipRect(hwnd) : null;
  if (!m) return;
  const b = panel.getBounds();
  const overlaps = b.x < m.x + m.w && m.x < b.x + b.width && b.y < m.y + m.h && m.y < b.y + b.height;
  if (!overlaps) return;
  const area = screen.getDisplayMatching({ x: Math.round(m.x), y: Math.round(m.y), width: Math.round(m.w), height: Math.round(m.h) }).workArea;
  const gap = 12;
  const right = Math.round(m.x + m.w + gap), left = Math.round(m.x - gap - b.width);
  const x = right + b.width <= area.x + area.width ? right : left >= area.x ? left : null;
  if (x === null) return; // no room on either side: leave it where the user put it
  const y = Math.min(Math.max(area.y, Math.round(m.y)), area.y + area.height - b.height);
  panel.setBounds({ x, y: Math.max(area.y, y), width: b.width, height: b.height });
}

function stopSession() {
  const s = session;
  session = null;
  if (s) { s.removeAllListeners('ended'); s.stop(); }
}

function finishSession(reason) {
  stopSession();
  if (!host) return;
  host.call('overlayEnded', reason || '', false, false);
  if (panel) { panel.show(); panel.focus(); }
}

function images(paths) {
  return paths.map(p => { try { return fromNativeImage(nativeImage.createFromPath(p)); } catch (error) { return error; } });
}

function routeActions() {
  ipcMain.removeAllListeners('lens');
  ipcMain.on('lens', (event, body) => {
    if (!panel || event.sender !== panel.webContents || !event.senderFrame || event.senderFrame !== panel.webContents.mainFrame) return;
    host.dispatch(body);
  });
  host
    .on('attach', () => chooseWindow())
    .on('choose', () => chooseWindow())
    .on('stopOverlay', () => { if (session || choosing) finishSession(null); })
    .on('hideControls', () => { if (session && panel) panel.minimize(); })
    .on('resetBoard', () => session && session.resetBoard())
    .on('cashTip', body => session && session.cashTip(body))
    .on('flashCard', body => session && session.flashCard(body))
    .on('badgeEmphasis', body => session && session.emphasize(body.value === true))
    .on('pin', body => { pinned = body.value === true; if (panel) panel.setAlwaysOnTop(pinned); })
    .on('details', body => { showingDetails = body.value === true; setDetails(showingDetails, !!session); })
    .on('database', () => browseDatabase())
    .on('cancelRead', () => openBoard && openBoard.cancel())
    .on('paste', () => {
      if (!openBoard) return;
      const img = clipboard.readImage();
      if (!img.isEmpty()) return openBoard.readAll([fromNativeImage(img)]);
      const text = clipboard.readText();
      if (text) return host.call('lensResult', { text: text.slice(0, 12000) });
      host.call('lensResult', { error: 'Copy a screenshot or card text first.' });
    })
    .on('image', body => {
      if (!openBoard) return;
      let img = null;
      try { img = nativeImage.createFromBuffer(Buffer.from(String(body.value || ''), 'base64')); } catch { img = null; }
      if (!img || img.isEmpty()) return host.call('lensResult', { error: 'Could not open this screenshot.' });
      openBoard.readAll([fromNativeImage(img)]);
    })
    .on('open', async () => {
      if (!openBoard || !panel) return;
      const result = await dialog.showOpenDialog(panel, {
        title: 'Choose up to 10 screenshots of the same board, in board order.',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp'] }],
      });
      if (result.canceled) return host.call('lensResult', { cancelled: true });
      openBoard.readAll(images(result.filePaths));
    })
    .on('history', async body => {
      const keys = Array.isArray(body.value) ? body.value : [];
      const valid = keys.length >= 1 && keys.length <= 10 && keys.every(k => Array.isArray(k) && k.length === 2 && k.every(Number.isInteger));
      const entries = valid && engine && engine.lookup ? await engine.lookup(keys).catch(() => []) : [];
      host.call('lensResult', { history: entries });
    });
}

// No spell checker, so no dictionary download: Electron on Windows and Linux
// fetches a Hunspell dictionary from Google's CDN at start even with
// spellcheck:false in every window (whole-app audit 2, S1). An empty language
// list stops it, for every session: default, the capture page's, the Database's.
function noSpellChecker(ses) {
  try { ses.setSpellCheckerLanguages([]); } catch (e) { console.warn('Chalk Lens: spell checker:', e && e.message); }
}
app.on('session-created', noSpellChecker);

app.whenReady().then(async () => {
  noSpellChecker(require('electron').session.defaultSession);
  // No default menu: its Ctrl+R would reload the panel (live state lost) and
  // Ctrl+plus/minus/0 would zoom it on top of the panel's own text size.
  Menu.setApplicationMenu(null);
  if (readerPart.ok) {
    ocr = readerPart.value.createOcr({ modelsDir: path.join(resources, app.isPackaged ? 'models' : 'reader/models') });
    ocr.ready.catch(() => {});
  }
  if (enginePart.ok) {
    try { engine = enginePart.value.create({ dataDir: path.join(resources, app.isPackaged ? 'data' : 'engine/data') }); } catch (error) {
      enginePart.ok = false; enginePart.error = 'odds engine: ' + error.message;
    }
    // Test trace: whether the odds engine runs in its worker (packaged-layout check).
    if (engine && e2e.trace && engine.ready) {
      engine.ready.then(() => fs.appendFileSync(e2e.trace, JSON.stringify({ part: 'engine', fn: 'mode', args: [engine.mode] }) + '\n'), () => {});
    }
  }
  createPanel();
  openBoard = ocr ? new OpenBoard({ ocr, host }) : null;
});

app.on('second-instance', () => { if (panel) { if (panel.isMinimized()) panel.restore(); panel.focus(); } });
app.on('window-all-closed', () => app.quit());
// The text reader's thread must not end inside a read (onnxruntime aborts
// the whole process), so quitting waits for the reader to close (a read takes
// a second or two; ocr.close gives up after 15 s) with the windows hidden.
let readerClosed = false;
app.on('before-quit', event => {
  stopSession();
  if (!ocr || readerClosed) return;
  event.preventDefault();
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.hide();
  Promise.resolve(ocr.close()).catch(() => {}).then(() => { readerClosed = true; app.quit(); });
});
