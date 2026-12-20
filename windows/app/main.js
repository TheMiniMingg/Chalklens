'use strict';
// Chalk Lens for Windows: Electron main. Hosts the panel page, lets the user
// pick the phone mirror window, runs the live session (live.js) and Open board.
// Nothing is recorded: no History, no ladder book, no logs, no files written
// besides Electron's own cache.
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, ipcMain, dialog, clipboard, nativeImage, screen, desktopCapturer, shell } = require('electron');
const native = require('./native');
const { PanelHost } = require('./host');
const { LiveSession } = require('./live');
const { OpenBoard, fromNativeImage } = require('./openboard');
const picker = require('./picker');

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

let panel = null, host = null, ocr = null, engine = null, session = null, choosing = false, pinned = false, openBoard = null;

function panelPage() {
  const built = path.join(root, 'panel', 'build', 'ChalkLens.html');
  return fs.existsSync(built) ? built : path.join(__dirname, 'missing-panel.html');
}

function setDetails(visible, live = false) {
  if (!panel) return;
  const area = screen.getDisplayMatching(panel.getBounds()).workArea;
  const height = live ? Math.min(730, area.height - 28) : visible ? Math.min(558, area.height - 56) : 274;
  const width = visible || live ? 356 : 358;
  panel.setMinimumSize(visible || live ? 334 : 340, visible || live ? 440 : 224);
  const b = panel.getBounds();
  const right = Math.min(area.x + area.width, b.x + b.width);
  panel.setBounds({ x: Math.max(area.x, right - width), y: Math.max(area.y, b.y), width, height });
}

function createPanel() {
  panel = new BrowserWindow({
    width: 358, height: 274, minWidth: 340, minHeight: 224, title: 'Chalk Lens', show: false,
    backgroundColor: '#0f1b16', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload-panel.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  host = new PanelHost(panel.webContents);
  panel.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  panel.webContents.on('will-navigate', event => event.preventDefault());
  panel.once('ready-to-show', () => panel.show());
  panel.webContents.on('did-finish-load', async () => {
    const missing = [readerPart, enginePart, overlayPart].filter(p => !p.ok).map(p => p.error);
    await host.call('configureLens', app.getVersion(), true, true);
    await host.call('restorePanel', null, pinned);
    host.ready = true;
    if (missing.length) return host.call('overlayEnded', 'This build is missing a part: ' + missing.join('; '), false, false);
    if (ocr) ocr.ready.then(() => host.call('readerReady', true), () => host.call('readerReady', false));
  });
  panel.on('closed', () => { panel = null; host = null; stopSession(); });
  panel.loadFile(panelPage());
  routeActions();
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
  const overlay = overlayPart.value.create({ native, ownWindows: () => BrowserWindow.getAllWindows().map(w => native.hwndOf(w.getMediaSourceId())) });
  const reader = readerPart.value;
  session = new LiveSession({
    ocr, rules: reader.rules, LiveBoard: reader.LiveBoard, engine, overlay, host, native,
    capture: (source, callbacks) => reader.capture(source, callbacks),
    tipSpotOf: overlayPart.value.tipSpotOf,
  });
  session.on('ended', reason => finishSession(reason));
  setDetails(true, true);
  panel.setAlwaysOnTop(pinned);
  session.start(pick);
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
    .on('details', body => setDetails(body.value === true, !!session))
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

app.whenReady().then(async () => {
  if (readerPart.ok) {
    ocr = readerPart.value.createOcr({ modelsDir: path.join(resources, app.isPackaged ? 'models' : 'reader/models') });
    ocr.ready.catch(() => {});
  }
  if (enginePart.ok) {
    try { engine = enginePart.value.create({ dataDir: path.join(resources, app.isPackaged ? 'data' : 'engine/data') }); } catch (error) {
      enginePart.ok = false; enginePart.error = 'odds engine: ' + error.message;
    }
  }
  createPanel();
  openBoard = ocr ? new OpenBoard({ ocr, host }) : null;
});

app.on('second-instance', () => { if (panel) { if (panel.isMinimized()) panel.restore(); panel.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { stopSession(); if (ocr) ocr.close(); });
