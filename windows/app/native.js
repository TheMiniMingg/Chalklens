'use strict';
// The few Win32 calls Lens needs about another app's window (the phone mirror).
// On Windows it uses koffi; anywhere else (tests, the cloud) it is a fake that
// tests drive with fake.add/update/remove. Same functions either way:
//   windowRect(hwnd)  physical px {x,y,w,h} of the visible frame (DWM extended
//                     frame bounds, no drop shadow), or null if gone
//   dipRect(hwnd)     the same in Electron DIP (per-monitor DPI), or null
//   clientRect(hwnd)  physical px {x,y,w,h} of the client area in screen
//                     coordinates (no title bar or borders), or null
//   isWindow, isMinimized, isVisible (shown, not cloaked, not minimized)
//   foreground()      hwnd of the foreground window
//   title(hwnd), processName(hwnd)  ('scrcpy.exe'), dpi(hwnd) (96 = 100%)
//   hwndOf(sourceId)  'window:1324:0' -> 1324

function hwndOf(sourceId) {
  const m = /^window:(\d+):/.exec(String(sourceId || ''));
  return m ? Number(m[1]) : null;
}

function windows() {
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const dwmapi = koffi.load('dwmapi.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const RECT = koffi.struct('LENS_RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
  koffi.struct('LENS_POINT', { x: 'long', y: 'long' });
  const IsWindow = user32.func('bool __stdcall IsWindow(intptr_t hWnd)');
  const IsIconic = user32.func('bool __stdcall IsIconic(intptr_t hWnd)');
  const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(intptr_t hWnd)');
  const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr_t hWnd, _Out_ LENS_RECT *rect)');
  const GetClientRect = user32.func('bool __stdcall GetClientRect(intptr_t hWnd, _Out_ LENS_RECT *rect)');
  const ClientToScreen = user32.func('bool __stdcall ClientToScreen(intptr_t hWnd, _Inout_ LENS_POINT *point)');
  const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
  const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(intptr_t hWnd, _Out_ void *text, int count)');
  const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32_t *pid)');
  const GetDpiForWindow = user32.func('uint32_t __stdcall GetDpiForWindow(intptr_t hWnd)');
  const DwmRect = dwmapi.func('long __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32_t attr, _Out_ LENS_RECT *value, uint32_t size)');
  const DwmInt = dwmapi.func('long __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32_t attr, _Out_ int32_t *value, uint32_t size)');
  const OpenProcess = kernel32.func('intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)');
  const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr_t handle)');
  const QueryName = kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr_t process, uint32_t flags, _Out_ void *name, _Inout_ uint32_t *size)');
  const DWMWA_EXTENDED_FRAME_BOUNDS = 9, DWMWA_CLOAKED = 14, PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
  const wide = buf => { const s = buf.toString('utf16le'); const end = s.indexOf('\0'); return end < 0 ? s : s.slice(0, end); };

  const isWindow = h => !!h && IsWindow(h);
  function windowRect(h) {
    if (!isWindow(h)) return null;
    const r = {};
    if (DwmRect(h, DWMWA_EXTENDED_FRAME_BOUNDS, r, koffi.sizeof(RECT)) !== 0 && !GetWindowRect(h, r)) return null;
    const w = r.right - r.left, hh = r.bottom - r.top;
    return w > 0 && hh > 0 ? { x: r.left, y: r.top, w, h: hh } : null;
  }
  function clientRect(h) {
    if (!isWindow(h)) return null;
    const r = {}, p = { x: 0, y: 0 };
    if (!GetClientRect(h, r) || !ClientToScreen(h, p)) return null;
    const w = r.right - r.left, hh = r.bottom - r.top;
    return w > 0 && hh > 0 ? { x: p.x, y: p.y, w, h: hh } : null;
  }
  function cloaked(h) {
    const v = [0];
    return DwmInt(h, DWMWA_CLOAKED, v, 4) === 0 && v[0] !== 0;
  }
  function title(h) {
    if (!isWindow(h)) return '';
    const buf = Buffer.alloc(1024);
    GetWindowTextW(h, buf, 511);
    return wide(buf);
  }
  function processName(h) {
    if (!isWindow(h)) return '';
    const pid = [0];
    GetWindowThreadProcessId(h, pid);
    const proc = pid[0] ? OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid[0]) : 0;
    if (!proc) return '';
    try {
      const buf = Buffer.alloc(2048), size = [1023];
      if (!QueryName(proc, 0, buf, size)) return '';
      return wide(buf).split('\\').pop();
    } finally { CloseHandle(proc); }
  }
  return {
    platform: 'win32', hwndOf, isWindow, windowRect, clientRect, title, processName,
    isMinimized: h => isWindow(h) && IsIconic(h),
    isVisible: h => isWindow(h) && IsWindowVisible(h) && !IsIconic(h) && !cloaked(h),
    foreground: () => Number(GetForegroundWindow()) || null,
    dpi: h => (isWindow(h) ? GetDpiForWindow(h) || 96 : 96),
    dipRect(h) {
      const r = windowRect(h);
      if (!r) return null;
      const { screen } = require('electron');
      const d = screen.screenToDipRect(null, { x: r.x, y: r.y, width: r.w, height: r.h });
      return { x: d.x, y: d.y, w: d.width, h: d.height };
    },
  };
}

// Linux X11 (cloud end-to-end tests under Xvfb only, LENS_NATIVE=x11): the
// same calls through xwininfo/xdotool. Never used on friends' PCs.
function x11() {
  const { execFileSync } = require('node:child_process');
  const fs = require('node:fs');
  const sh = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }); } catch { return null; } };
  // Each call spawns a process; the overlay polls at 20 Hz, so answers are
  // reused for 100 ms (Win32 calls take microseconds and need no cache).
  const TTL = 100, cache = new Map();
  const cached = (key, get) => {
    const now = Date.now(), hit = cache.get(key);
    if (hit && now - hit.at < TTL) return hit.value;
    const value = get();
    cache.set(key, { at: now, value });
    return value;
  };
  const info = h => cached('info:' + h, () => readInfo(h));
  function readInfo(h) {
    const out = h ? sh('xwininfo', ['-id', String(h)]) : null;
    if (!out) return null;
    const num = re => { const m = re.exec(out); return m ? Number(m[1]) : null; };
    return { x: num(/Absolute upper-left X:\s+(-?\d+)/), y: num(/Absolute upper-left Y:\s+(-?\d+)/),
      w: num(/Width:\s+(\d+)/), h: num(/Height:\s+(\d+)/), viewable: /Map State:\s+IsViewable/.test(out) };
  }
  const rect = h => { const i = info(h); return i && i.w > 0 && i.h > 0 ? { x: i.x, y: i.y, w: i.w, h: i.h } : null; };
  return {
    platform: 'x11', hwndOf, windowRect: rect, clientRect: rect, dipRect: rect,
    isWindow: h => !!info(h),
    isMinimized: h => { const i = info(h); return !!i && !i.viewable; },
    isVisible: h => { const i = info(h); return !!i && i.viewable; },
    foreground: () => cached('foreground', () => Number((sh('xdotool', ['getactivewindow']) || sh('xdotool', ['getwindowfocus']) || '').trim()) || null),
    title: h => (sh('xdotool', ['getwindowname', String(h)]) || '').trim(),
    processName(h) {
      const pid = (sh('xdotool', ['getwindowpid', String(h)]) || '').trim();
      try { return pid ? fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim() : ''; } catch { return ''; }
    },
    dpi: () => 96,
  };
}

// A fake desktop for tests: fake.add(hwnd, {rect, client?, title, process, minimized, visible, scale}).
function createFake() {
  const list = new Map();
  let front = null;
  const get = h => list.get(Number(h));
  const fake = {
    platform: 'fake', hwndOf,
    add(h, w) { list.set(Number(h), { visible: true, minimized: false, scale: 1, title: '', process: '', ...w }); return fake; },
    update(h, patch) { Object.assign(get(h), patch); return fake; },
    remove(h) { list.delete(Number(h)); if (front === Number(h)) front = null; return fake; },
    focus(h) { front = h === null ? null : Number(h); return fake; },
    isWindow: h => list.has(Number(h)),
    windowRect: h => (get(h) ? { ...get(h).rect } : null),
    clientRect: h => (get(h) ? { ...(get(h).client || get(h).rect) } : null),
    dipRect(h) {
      const w = get(h);
      if (!w) return null;
      const s = w.scale || 1;
      return { x: w.rect.x / s, y: w.rect.y / s, w: w.rect.w / s, h: w.rect.h / s };
    },
    isMinimized: h => !!(get(h) && get(h).minimized),
    isVisible: h => !!(get(h) && get(h).visible && !get(h).minimized),
    foreground: () => front,
    title: h => (get(h) ? get(h).title : ''),
    processName: h => (get(h) ? get(h).process : ''),
    dpi: h => Math.round(96 * ((get(h) && get(h).scale) || 1)),
  };
  return fake;
}

module.exports = process.platform === 'win32' ? windows() : process.env.LENS_NATIVE === 'x11' ? x11() : createFake();
module.exports.createFake = createFake;
module.exports.hwndOf = hwndOf;
