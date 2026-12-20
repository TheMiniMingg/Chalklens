'use strict';
// "Choose the mirror window": lists the open windows with a live thumbnail,
// phone mirror apps first, and resolves with the one the user clicks.
const path = require('node:path');

// Mirror apps friends are likely to use (process names, lower case).
const MIRRORS = ['scrcpy', 'lonelyscreen', 'airserver', '5kplayer', 'reflector', 'apowermirror', 'phoneexperiencehost',
  'vysor', 'letsview', 'airdroid', 'mirroring', 'x-mirage', 'uxplay'];

function rankSource(source, native) {
  const hwnd = native.hwndOf(source.id);
  const proc = (hwnd && native.processName(hwnd) || '').toLowerCase();
  const name = `${proc} ${source.name}`.toLowerCase();
  const mirror = MIRRORS.some(m => name.includes(m));
  return { hwnd, process: proc, mirror };
}

// sources: desktopCapturer sources; own: Set of Lens's own window source ids.
function listWindows(sources, native, own = new Set()) {
  return sources
    .filter(s => s.id.startsWith('window:') && !own.has(s.id) && s.name && s.name !== 'Chalk Lens')
    .map(s => ({ ...rankSource(s, native), id: s.id, name: s.name,
      thumbnail: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : null }))
    .filter(w => w.hwnd && native.isVisible(w.hwnd))
    .sort((a, b) => Number(b.mirror) - Number(a.mirror) || a.name.localeCompare(b.name));
}

// Opens the picker window; resolves {sourceId, hwnd, title} or null if cancelled.
function choose({ BrowserWindow, desktopCapturer, ipcMain, native, parent, own }) {
  return new Promise(resolve => {
    const win = new BrowserWindow({
      width: 720, height: 520, parent, modal: false, title: 'Choose the phone mirror window',
      autoHideMenuBar: true, backgroundColor: '#0f1b16',
      webPreferences: { preload: path.join(__dirname, 'preload-picker.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      ipcMain.removeHandler('picker:list');
      ipcMain.removeAllListeners('picker:choose');
      if (!win.isDestroyed()) win.close();
      resolve(value);
    };
    let last = [];
    ipcMain.handle('picker:list', async event => {
      if (event.sender !== win.webContents) return [];
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 320, height: 320 } });
      last = listWindows(sources, native, own());
      return last.map(({ id, name, process, mirror, thumbnail }) => ({ id, name, process, mirror, thumbnail }));
    });
    ipcMain.on('picker:choose', (event, id) => {
      if (event.sender !== win.webContents) return;
      const pick = last.find(w => w.id === id);
      finish(pick ? { sourceId: pick.id, hwnd: pick.hwnd, title: pick.name } : null);
    });
    win.on('closed', () => finish(null));
    win.loadFile(path.join(__dirname, 'picker.html'));
  });
}

module.exports = { choose, listWindows, MIRRORS };
