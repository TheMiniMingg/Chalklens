'use strict';
// The real overlay window in Electron: a stand-in mirror window shows a
// recorded board, the overlay follows it and draws the Mac model's marks and a
// cash-out tip, then hides when another window comes to the front.
//   npx electron test/overlay/smoke/main.cjs [out.png]
// On Windows it uses the real window functions (app/native.js); elsewhere the
// fake one, told where the stand-in mirror is. Exits 0 when every check passes.
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow } = require('electron');
const nativeAll = require('../../../app/native');
const overlay = require('../../../overlay');
const M = require('../../../shared/mark');

const cases = require('../mac/badge-cases.json');
const scored = require('../fixtures/badge-marks.json').cases;
const out = process.argv.find(a => a.endsWith('.png'));
const wait = ms => new Promise(r => setTimeout(r, ms));
const checks = [];
const check = (ok, what) => { checks.push({ ok: !!ok, what }); console.log((ok ? 'ok   ' : 'FAIL ') + what); };

app.whenReady().then(async () => {
  const W = 390, H = 738;
  // The stand-in mirror: the board's text boxes drawn as grey outlines.
  const mirror = new BrowserWindow({ x: 100, y: 80, width: W, height: H, useContentSize: true, frame: false, show: true, backgroundColor: '#101214' });
  const name = '604032 04822', frame = cases.find(c => c.name === name), marks = scored.find(c => c.name === name).typical;
  const boxes = frame.boxes.map(b => `<div style="position:absolute;left:${b.x * 100}%;top:${b.y * 100}%;width:${b.w * 100}%;height:${b.h * 100}%;outline:1px solid #777;color:#aaa;font:9px sans-serif;overflow:hidden">${b.t.replace(/[<&]/g, '')}</div>`).join('');
  await mirror.loadURL('data:text/html,' + encodeURIComponent(`<body style="margin:0;background:#101214">${boxes}</body>`));
  // The stand-in's own handle (the X window id off Windows), so the overlay
  // knows it is the mirror and not a Lens window to keep clear of.
  const hwnd = nativeAll.hwndOf(mirror.getMediaSourceId()) || 4242;
  let native = nativeAll;
  if (process.platform !== 'win32') {
    native = nativeAll.createFake();
    const b = mirror.getContentBounds();
    native.add(hwnd, { rect: { x: b.x, y: b.y, w: b.width, h: b.height } }).add(9001, { rect: { x: 0, y: 0, w: 800, h: 600 } }).focus(hwnd);
  }
  const own = () => BrowserWindow.getAllWindows().filter(w => w !== mirror).map(w => nativeAll.hwndOf(w.getMediaSourceId()) || w.getNativeWindowHandle());
  const o = overlay.create({ native, ownWindows: own });
  mirror.focus();
  o.follow({ hwnd, content: null, frameSize: null });
  o.marks(marks, M.best(marks.map(M.rank)));
  const spot = overlay.tipSpotOf(frame.boxes);
  o.tipSpot(spot);
  o.cashTip({ title: 'Cash out $6.25', detail: 'Best 47% · needs 61%+', round: 2, line: marks[0].line });
  o.flash(marks[0].card);
  for (let i = 0; i < 40 && !(o.status().placed && o.status().drawn >= o.status().sent); i++) await wait(100);
  const st = o.status();
  const win = BrowserWindow.getAllWindows().find(w => w.getTitle() === 'Chalk Lens overlay');
  check(win, 'the overlay window exists');
  check(st.state === 'shown' && win && win.isVisible(), `shown over the mirror (${st.state})`);
  const mb = process.platform === 'win32' ? null : mirror.getContentBounds();
  check(!mb || (st.bounds.x === mb.x && st.bounds.y === mb.y && st.bounds.width === mb.width && st.bounds.height === mb.height), `placed on the mirror ${JSON.stringify(st.bounds)}`);
  check(win && !win.isFocusable() && win.isAlwaysOnTop(), 'never takes focus, always on top');
  // Windows and macOS only (WDA_EXCLUDEFROMCAPTURE); Linux has no such flag.
  if (win && process.platform !== 'linux' && typeof win.isContentProtected === 'function') check(win.isContentProtected(), 'kept out of screen captures');
  check(st.placed && st.placed.badges === marks.length && st.placed.missing === 0, `${marks.length} badges drawn (${JSON.stringify(st.placed)})`);
  check(st.placed && st.placed.tip && st.placed.tip[0] === 'Cash out $6.25', 'cash-out tip drawn');
  check(BrowserWindow.getFocusedWindow() !== win, 'the overlay did not take focus');
  if (win) {
    const shot = await win.webContents.capturePage();
    const png = shot.toPNG();
    check(png.length > 1000, `the page paints (${shot.getSize().width}x${shot.getSize().height})`);
    if (out) fs.writeFileSync(out, png);
    // Pixels: the tip's fill colour shows inside the tip spot.
    const bmp = shot.toBitmap(), size = shot.getSize(), sx = size.width / W, sy = size.height / H;
    const cx = Math.round((spot.cover.x + spot.cover.w / 2) * W * sx), cy = Math.round((spot.cover.y + spot.cover.h * 0.9) * H * sy);
    const at = (x, y) => { const i = (y * size.width + x) * 4; return [bmp[i + 2], bmp[i + 1], bmp[i], bmp[i + 3]]; };
    const px = at(cx, cy);
    check(px[3] > 200, `opaque tip pixel at the next payout (${px})`);
    const corner = at(2, size.height - 3);
    check(corner[3] === 0, `transparent where nothing is drawn (${corner})`);
  }
  // A pinned Lens window over the right half of the phone screen: nothing is
  // drawn on it (the tip there is cut), the left half keeps its badge.
  if (win) {
    const b = o.status().bounds;
    const pinned = new BrowserWindow({ x: b.x + Math.round(W / 2), y: b.y, width: Math.round(W / 2) + 40, height: 300, frame: false, show: true, alwaysOnTop: true, backgroundColor: '#204060', title: 'pinned panel' });
    await wait(500);
    const shot = await win.webContents.capturePage(), bmp = shot.toBitmap(), size = shot.getSize(), sx = size.width / W, sy = size.height / H;
    const alpha = (x, y) => bmp[(Math.round(y * sy) * size.width + Math.round(x * sx)) * 4 + 3];
    const tipX = (spot.cover.x + spot.cover.w / 2) * W, tipY = (spot.cover.y + spot.cover.h * 0.9) * H;
    check(alpha(tipX, tipY) === 0, `no tip drawn on the pinned Lens window (alpha ${alpha(tipX, tipY)})`);
    const left = marks.find(m => m.right < 0.5);
    check(!left || alpha(left.right * W - 4, (left.top + left.bottom) / 2 * H) > 200, 'the badge beside it is still drawn');
    pinned.destroy();
    await wait(400);
    const again = (await win.webContents.capturePage()).toBitmap();
    check(again[(Math.round(tipY * sy) * size.width + Math.round(tipX * sx)) * 4 + 3] > 200, 'the tip comes back when the Lens window goes');
  }
  // Another app in front: the overlay hides; the mirror back: it shows again.
  if (process.platform === 'win32') {
    const other = new BrowserWindow({ x: 600, y: 80, width: 300, height: 300, show: true, title: 'other' });
    await wait(300); other.focus(); await wait(600);
    check(o.status().state === 'shown', 'still shown with a Lens window in front');
    other.destroy();
  } else {
    native.focus(9001);
    await wait(600);
    check(o.status().state === 'background' && win && !win.isVisible(), `hidden behind another app (${o.status().state})`);
    native.focus(hwnd);
    await wait(400);
    check(o.status().state === 'shown' && win && win.isVisible(), 'shown again with the mirror in front');
    native.update(hwnd, { rect: { x: 140, y: 100, w: W, h: H } });
    await wait(300);
    check(o.status().bounds.x === 140 && o.status().bounds.y === 100, 'follows the mirror when it moves');
  }
  o.stop();
  await wait(200);
  check(!BrowserWindow.getAllWindows().some(w => !w.isDestroyed() && w.getTitle() === 'Chalk Lens overlay'), 'stop() closes the overlay window');
  const failed = checks.filter(c => !c.ok).length;
  console.log(`${checks.length - failed}/${checks.length} checks passed`);
  app.exit(failed ? 1 : 0);
});
