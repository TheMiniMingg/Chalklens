'use strict';
// Change detection for the live capture: a port of the Frames class in Mac
// overlay/Overlay.swift (1.14.4 a1c2ffa). Each frame of the phone screen is
// shrunk to a 216 x 360 gray thumbnail and compared with the thumbnail of the
// last frame sent for reading, not the frame just before it. On this dark
// board text and digits are bright: dark pulses and tiny noise are ignored,
// a single changed digit is caught.
//
// Runs in the capture page (browser global LensFrames) and under node
// (require), so the tests check the same code the app runs.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LensFrames = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const WIDTH = 216, HEIGHT = 360;
  // The fixed button bar (SUBMIT, CASH OUT) has a looping shine and holds no
  // card, line or hint. Rows 320..<360 of 360. On the Mac recordings the
  // shine fills rows 327..<352 with the title bar, 325..<352 on the phone
  // screen alone (the crop the Windows reader uses), still inside the band.
  const BUTTONS = [320, 360];
  // A pixel buffer proves stream activity only (Frames.maxGap).
  const MAX_GAP_MS = 15000;

  // Rec. 601 luma, as an 8-bit gray context draws a color image.
  const gray = (r, g, b) => (77 * r + 150 * g + 29 * b + 128) >> 8;

  // An RGBA (or BGRA) image (or the rect of it) to the gray thumbnail,
  // sampled bilinearly at each thumbnail pixel's centre: what the capture
  // page's canvas does with imageSmoothingQuality 'low' (Mac: a gray
  // CGContext with interpolationQuality .low). Replays and tests use this.
  function thumbnail(image, rect) {
    const { width, height, data } = image;
    const bgra = image.format === 'bgra';
    const r0 = rect || { x: 0, y: 0, w: width, h: height };
    const out = new Uint8Array(WIDTH * HEIGHT);
    const sx = r0.w / WIDTH, sy = r0.h / HEIGHT;
    const lum = (x, y) => {
      const p = 4 * (y * width + x);
      return bgra ? gray(data[p + 2], data[p + 1], data[p]) : gray(data[p], data[p + 1], data[p + 2]);
    };
    const xMax = r0.x + r0.w - 1, yMax = r0.y + r0.h - 1;
    for (let ty = 0; ty < HEIGHT; ty++) {
      const fy = Math.min(Math.max(r0.y + (ty + 0.5) * sy - 0.5, r0.y), yMax);
      const y0 = Math.floor(fy), y1 = Math.min(y0 + 1, yMax), wy = fy - y0;
      for (let tx = 0; tx < WIDTH; tx++) {
        const fx = Math.min(Math.max(r0.x + (tx + 0.5) * sx - 0.5, r0.x), xMax);
        const x0 = Math.floor(fx), x1 = Math.min(x0 + 1, xMax), wx = fx - x0;
        const top = lum(x0, y0) * (1 - wx) + lum(x1, y0) * wx;
        const bottom = lum(x0, y1) * (1 - wx) + lum(x1, y1) * wx;
        out[ty * WIDTH + tx] = Math.round(top * (1 - wy) + bottom * wy);
      }
    }
    return out;
  }

  // RGBA from a canvas getImageData of the thumbnail size, to gray.
  function grayOf(rgba) {
    const out = new Uint8Array(WIDTH * HEIGHT);
    for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = gray(rgba[p], rgba[p + 1], rgba[p + 2]);
    return out;
  }

  // Frames.sameBoard: fewer than 3 bright pixels that moved by 16 or more,
  // outside the button band and the confirmed clock.
  function sameBoard(pixels, reference, clock) {
    if (!reference || pixels.length !== reference.length) return false;
    let differences = 0;
    const b0 = BUTTONS[0] * WIDTH, b1 = BUTTONS[1] * WIDTH;
    for (let i = 0; i < pixels.length; i++) {
      if (i >= b0 && i < b1) continue;
      const a = pixels[i], b = reference[i];
      if ((a >= 90 || b >= 90) && Math.abs(a - b) >= 16) {
        if (clock) {
          const x = i % WIDTH, y = (i / WIDTH) | 0;
          // CGRect.contains(point): min edges in, max edges out.
          if (x >= clock.x && x < clock.x + clock.w && y >= clock.y && y < clock.y + clock.h) continue;
        }
        differences++;
        if (differences >= 3) return false;
      }
    }
    return true;
  }

  // The clock from Reader.clock (fractions of the phone screen) in thumbnail
  // pixels, with two pixels of margin (Frames.setClock).
  function clockRect(rect) {
    if (!rect) return null;
    return { x: rect.x * WIDTH - 2, y: rect.y * HEIGHT - 2, w: rect.w * WIDTH + 4, h: rect.h * HEIGHT + 4 };
  }

  // The thumbnails of the last few frames sent for reading, by token, so a
  // read that a newer frame superseded can still count: when every frame
  // after it differs from it only inside the clock that read found (and the
  // button band), the board it read is still the one on screen. The Mac
  // reads faster than the 1 s clock tick and never needs this; a Windows
  // read can take longer than a second.
  const KEEP = 16;
  class History {
    constructor(keep = KEEP) { this.keep = keep; this.items = new Map(); }
    // epoch: the crop the thumbnail was taken from (Detector.forget starts a new one).
    add(token, thumb, size, epoch) {
      this.items.set(token, thumb && size ? { thumb, w: size.w, h: size.h, epoch } : null);
      while (this.items.size > this.keep) this.items.delete(this.items.keys().next().value);
    }
    clear() { this.items.clear(); }
    // True when the frame `newest` equals the frame `token` outside `rect`
    // (Reader.clock fractions; null means no clock) and the button band.
    clockOnly(token, newest, rect) {
      if (token === newest) return true;
      if (!rect || !(newest > token)) return false;
      const a = this.items.get(token), b = this.items.get(newest);
      const like = m => !!m && m.w === a.w && m.h === a.h && m.epoch === a.epoch;
      if (!like(a) || !like(b)) return false;
      // A blank or a crop change in between means the screen changed.
      for (let t = token + 1; t < newest; t++) if (!like(this.items.get(t))) return false;
      return sameBoard(b.thumb, a.thumb, clockRect(rect));
    }
  }

  // One capture's change detector. offer() takes each frame's thumbnail and
  // says whether it is new; tokens count up for every new or unusable frame,
  // like Frames.serial, and a read is current only while its token is.
  class Detector {
    constructor() {
      this.serial = 0;
      this.previous = null;
      this.previousSize = null;
      this.previousPixel = null;
      this.clock = null;
      this.history = new History();
      this.epoch = 0;
    }
    get stamp() { return this.serial; }
    advance() { return ++this.serial; }

    // A frame too small to read (window creation, a transition).
    blank() {
      this.previous = null;
      const token = this.advance();
      this.history.add(token, null);
      return { kind: 'blank', token };
    }

    // thumb: Uint8Array(216*360) gray; size: {w, h} of the phone screen in
    // pixels; at: ms. Returns {kind:'same'} or {kind:'changed', token}.
    offer(thumb, size, at) {
      if (!size || !(size.w > 2 && size.h > 2)) return this.blank();
      if (this.previousPixel !== null && at - this.previousPixel >= MAX_GAP_MS) this.previous = null;
      this.previousPixel = at;
      const sameSize = this.previousSize && this.previousSize.w === size.w && this.previousSize.h === size.h;
      if (sameSize && sameBoard(thumb, this.previous, this.clock)) return { kind: 'same' };
      const token = this.advance();
      this.previous = thumb;
      this.previousSize = { w: size.w, h: size.h };
      this.history.add(token, thumb, size, this.epoch);
      return { kind: 'changed', token };
    }

    // Frames.setClock: only for the frame that is still current, or one whose
    // later frames changed only inside this clock (History.clockOnly).
    // Returns whether the clock was taken.
    setClock(rect, token) {
      if (token !== this.serial && !this.history.clockOnly(token, this.serial, rect)) return false;
      this.clock = clockRect(rect);
      return true;
    }

    // A crop change or a restart: the next frame is always read.
    forget() { this.previous = null; this.previousSize = null; this.epoch++; }
  }

  return { WIDTH, HEIGHT, BUTTONS, MAX_GAP_MS, gray, thumbnail, grayOf, sameBoard, clockRect, History, Detector };
}));
