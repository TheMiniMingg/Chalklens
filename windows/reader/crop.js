'use strict';
// Find the phone screen inside a captured mirror window frame.
//
// The Mac reads the Chalkboard app's own window. On Windows the game comes
// through a mirror app (scrcpy, an AirPlay receiver, an emulator), whose
// window adds a title bar, borders and, when the window's shape differs from
// the phone's, black bars. The reader crops all of that away so the Mac
// rules see the phone screen alone:
//   1. the window's client area (from Win32, mapped into the frame) drops
//      the title bar and borders;
//   2. black bars are trimmed only in pairs (top with bottom, left with
//      right), and only as deep as the shallower bar of the pair, so a
//      phone's own black edge (an Android navigation bar) is never cut;
//   3. a result that does not look like a phone screen falls back to step 1.
// Runs in the capture page (browser global LensCrop) and under node.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LensCrop = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  // A bar pixel: every channel at or under 4. Chalkboard's darkest
  // background on the recordings is 6 to 18, mirror apps draw bars at 0.
  const BAR = 4;
  // Phones: from 4:3 tablets in portrait to 22:9 tall phones, plus margin.
  const ASPECT = [1.25, 2.6];
  const MIN = { w: 120, h: 200 };

  // The client area's place in the frame. client and window are screen
  // rectangles in physical pixels ({x, y, w, h}); the frame shows the window.
  function clientInFrame(frame, windowRect, clientRect) {
    const whole = { x: 0, y: 0, w: frame.w, h: frame.h };
    if (!windowRect || !clientRect || !(windowRect.w > 0 && windowRect.h > 0)) return whole;
    const sx = frame.w / windowRect.w, sy = frame.h / windowRect.h;
    const x0 = Math.max(0, Math.round((clientRect.x - windowRect.x) * sx));
    const y0 = Math.max(0, Math.round((clientRect.y - windowRect.y) * sy));
    const x1 = Math.min(frame.w, Math.round((clientRect.x + clientRect.w - windowRect.x) * sx));
    const y1 = Math.min(frame.h, Math.round((clientRect.y + clientRect.h - windowRect.y) * sy));
    if (x1 - x0 < MIN.w || y1 - y0 < MIN.h) return whole;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function isBarPixel(d, p) { return d[p] <= BAR && d[p + 1] <= BAR && d[p + 2] <= BAR; }

  // How many whole rows (from the top or bottom) or columns of r are bar.
  function depth(image, r, side) {
    const { width, data } = image;
    const lines = side === 'top' || side === 'bottom' ? r.h : r.w;
    const span = side === 'top' || side === 'bottom' ? r.w : r.h;
    let n = 0;
    for (; n < lines; n++) {
      let bar = true;
      for (let k = 0; k < span && bar; k++) {
        let x, y;
        if (side === 'top') { y = r.y + n; x = r.x + k; }
        else if (side === 'bottom') { y = r.y + r.h - 1 - n; x = r.x + k; }
        else if (side === 'left') { x = r.x + n; y = r.y + k; }
        else { x = r.x + r.w - 1 - n; y = r.y + k; }
        bar = isBarPixel(data, 4 * (y * width + x));
      }
      if (!bar) break;
    }
    return n;
  }

  // image: {width, height, data} RGBA or BGRA (bars are black either way).
  // client: the client area in frame pixels, or null for the whole frame.
  function findContent(image, client) {
    const base = client || { x: 0, y: 0, w: image.width, h: image.height };
    const top = depth(image, base, 'top'), bottom = depth(image, base, 'bottom');
    const left = depth(image, base, 'left'), right = depth(image, base, 'right');
    const v = Math.min(top, bottom), h = Math.min(left, right);
    const r = { x: base.x + h, y: base.y + v, w: base.w - 2 * h, h: base.h - 2 * v };
    const looksLikePhone = (q) => q.w >= MIN.w && q.h >= MIN.h && q.h / q.w >= ASPECT[0] && q.h / q.w <= ASPECT[1];
    if (looksLikePhone(r)) return r;
    return base;
  }

  // Keeps the crop steady: a new crop is taken when the frame size changes,
  // or when three checks in a row agree on the same different crop.
  class Tracker {
    constructor() { this.rect = null; this.size = null; this.pending = null; this.count = 0; }
    update(rect, size) {
      const same = (a, b) => a && b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
      if (!this.rect || !this.size || this.size.w !== size.w || this.size.h !== size.h) {
        this.rect = rect; this.size = { w: size.w, h: size.h }; this.pending = null; this.count = 0;
        return { rect, changed: true };
      }
      if (same(rect, this.rect)) { this.pending = null; this.count = 0; return { rect: this.rect, changed: false }; }
      const near = Math.max(Math.abs(rect.x - this.rect.x), Math.abs(rect.y - this.rect.y),
        Math.abs(rect.x + rect.w - this.rect.x - this.rect.w), Math.abs(rect.y + rect.h - this.rect.y - this.rect.h)) <= 2;
      if (near) return { rect: this.rect, changed: false };
      if (same(rect, this.pending)) this.count++;
      else { this.pending = rect; this.count = 1; }
      if (this.count >= 3) {
        this.rect = rect; this.pending = null; this.count = 0;
        return { rect, changed: true };
      }
      return { rect: this.rect, changed: false };
    }
  }

  return { BAR, ASPECT, clientInFrame, findContent, Tracker, _depth: depth };
}));
