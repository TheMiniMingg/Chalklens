'use strict';
// The Database window: port of Mac overlay/DatabaseWindow.swift (1.14.4). It
// shows the friends' copy of the local research page (panel/build/
// Chalkboard.html, made by build-data through the Mac share recipe: no saved
// rounds). No Lens bridge, no screen access, its own in-memory session (no
// cache, no local storage), only the page itself may load. The page's CSV
// download (a blob link) asks where to save; help links to
// helps.chalkboard.io open in the system browser; everything else is refused.
//
//   const db = createDatabase({ electron, file, parent? });   parent: () => the panel window or null
//   db.open()   show it (reloads when the file changed or the last load failed)
//   db.close()
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const PARTITION = 'lens-database'; // no "persist:" prefix: in memory only
const LOAD_MS = 20000;             // Mac: a load not finished in 20 s failed
const HELP_HOST = 'helps.chalkboard.io';
const TITLE = 'Chalkboard · Database';

// Mac: min(1250, 92% of the screen) x min(900, 89%), at least 420 x 360, centered.
function bounds(area) {
  const width = Math.round(Math.min(1250, area.width * 0.92));
  const height = Math.round(Math.min(900, area.height * 0.89));
  return { x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height };
}

const helpLink = url => {
  try { const u = new URL(url); return u.protocol === 'https:' && u.hostname === HELP_HOST; } catch { return false; }
};
const samePage = (url, page) => {
  try { const u = new URL(url); u.hash = ''; return u.href === page; } catch { return false; }
};
const csvName = name => (String(name || '').split(/[\\/]/).pop().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'chalkboard.csv');

function createDatabase({ electron, file, parent = () => null }) {
  const { BrowserWindow, session, screen, shell, dialog, app } = electron;
  const live = w => (w && !w.isDestroyed() ? w : null);
  const tell = (box, preferred) => {
    const owner = live(preferred) && preferred.isVisible() ? preferred : live(parent());
    return owner ? dialog.showMessageBox(owner, box) : dialog.showMessageBox(box);
  };
  const page = pathToFileURL(file).href;
  let win = null, modified = null, loaded = false, watchdog = null, prepared = null;

  function prepare() {
    if (prepared) return prepared;
    const ses = session.fromPartition(PARTITION, { cache: false });
    ses.setPermissionRequestHandler((wc, permission, done) => done(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', (event, item) => {
      // Only the page's own blob: CSV (Mac: shouldPerformDownload && blob).
      if (!/^blob:/i.test(item.getURL())) { event.preventDefault(); return; }
      item.setSaveDialogOptions({
        title: 'Save the table', defaultPath: path.join(app.getPath('downloads'), csvName(item.getFilename())),
        filters: [{ name: 'CSV', extensions: ['csv'] }],
      });
      item.once('done', (e, state) => {
        if (state === 'interrupted') tell({ type: 'warning', title: TITLE, message: 'The table could not be saved.', detail: 'Try again, or pick another folder.' }, win);
      });
    });
    prepared = ses;
    return ses;
  }

  function unavailable(text) {
    clearTimeout(watchdog);
    watchdog = null;
    loaded = false;
    modified = null;
    if (live(win)) win.webContents.stop();
    tell({ type: 'warning', title: TITLE, message: text || 'Database unavailable. Reopen Database to retry.' }, win);
  }

  function create() {
    const near = live(parent());
    const area = screen.getDisplayMatching(near ? near.getBounds() : screen.getPrimaryDisplay().workArea).workArea;
    win = new BrowserWindow({
      ...bounds(area), minWidth: 420, minHeight: 360, title: TITLE, show: false, autoHideMenuBar: true,
      webPreferences: { session: prepare(), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    win.setMenu(null);
    const wc = win.webContents;
    win.on('page-title-updated', event => event.preventDefault()); // keep the Mac title
    wc.setWindowOpenHandler(({ url }) => {
      if (helpLink(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    wc.on('will-navigate', (event, url) => {
      if (samePage(url, page)) return;
      event.preventDefault();
      if (helpLink(url)) shell.openExternal(url);
    });
    wc.on('will-redirect', (event, url) => { if (!samePage(url, page)) event.preventDefault(); });
    wc.on('did-finish-load', () => {
      clearTimeout(watchdog);
      watchdog = null;
      loaded = true;
      if (!win.isVisible()) win.show();
    });
    wc.on('did-fail-load', (event, code, description, url, isMainFrame) => { if (isMainFrame && code !== -3) unavailable(); });
    wc.on('render-process-gone', () => unavailable());
    win.on('closed', () => { clearTimeout(watchdog); watchdog = null; win = null; loaded = false; modified = null; });
  }

  return {
    get window() { return win; },
    open() {
      let stamp;
      try { stamp = fs.statSync(file).mtimeMs; } catch {
        tell({ type: 'warning', title: TITLE, message: 'Database page missing', detail: 'This copy of Chalk Lens is incomplete. Download it again.' });
        return false;
      }
      if (!win || win.isDestroyed()) create();
      // Reload when the page changed, nothing loaded yet, or the last load failed.
      if (stamp !== modified || !loaded) {
        modified = stamp;
        loaded = false;
        clearTimeout(watchdog);
        watchdog = setTimeout(() => { if (!loaded) unavailable(); }, LOAD_MS);
        win.loadURL(page).catch(() => {});
      } else {
        if (win.isMinimized()) win.restore();
        win.show();
      }
      win.focus();
      return true;
    },
    close() { if (win && !win.isDestroyed()) win.destroy(); },
  };
}

module.exports = { createDatabase, bounds, helpLink, samePage, csvName, PARTITION, TITLE };
