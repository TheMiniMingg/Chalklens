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
  // The button bar (SUBMIT, CASH OUT) has a looping shine and holds no card,
  // line or hint. The Mac ignores rows 320..<360 of 360. On the Mac
  // recordings the shine fills rows 327..<352 with the title bar, 325..<351
  // on the phone screen alone (the crop the Windows reader uses), still
  // inside the band.
  const BUTTONS = [320, 360];
  // A mirrored Android phone can show its nav or gesture bar under the app,
  // which pushes the button bar (and its shine) up out of rows 320..<360.
  // So once a read has found a button label, the band starts BUTTON_OFFSET
  // rows above the topmost label and runs to the bottom of the screen (the
  // nav bar under it doesn't move). On the Dec 15 recordings the labels'
  // tops sit at rows 333.5-336 (SUBMIT 333.9), so the band starts at row
  // 320-322, never above the Mac's 320: no more card text falls inside it
  // than on the Mac. Until a label has been read, the fixed band holds.
  const BUTTON_OFFSET = 14;
  // Labels the reader returns on the bar (spaces may be missing).
  const BUTTON_TEXT = /^(?:submit|cash\s*out|select|pick\s*\d|continue|play\s*again|skip)/i;
  // Only labels in the bottom fifth: "PICK 2 PLAYERS" also heads the board.
  const BUTTON_MIN_Y = 0.8;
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
  // outside the button band (rows [top, bottom), default BUTTONS) and the
  // confirmed clock.
  function sameBoard(pixels, reference, clock, band) {
    if (!reference || pixels.length !== reference.length) return false;
    let differences = 0;
    const rows = band || BUTTONS;
    const b0 = rows[0] * WIDTH, b1 = rows[1] * WIDTH;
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

  // The button band from one read's boxes (fractions of the phone screen),
  // as thumbnail rows [top, HEIGHT), or null when the read has no button
  // label in the bottom fifth (keep the band there is).
  function buttonBand(boxes) {
    let top = Infinity;
    for (const b of Array.isArray(boxes) ? boxes : []) {
      if (!b || typeof b.t !== 'string' || !Number.isFinite(b.y) || !Number.isFinite(b.h) || !(b.h > 0)) continue;
      if (b.y < BUTTON_MIN_Y || b.y >= 1 || !BUTTON_TEXT.test(b.t.trim())) continue;
      top = Math.min(top, b.y * HEIGHT);
    }
    if (!Number.isFinite(top)) return null;
    return [Math.max(0, Math.ceil(top - BUTTON_OFFSET)), HEIGHT];
  }

  // A read's text boxes (fractions of the phone screen) as a mask of
  // thumbnail pixels, each box one pixel larger on every side, without the
  // clock (thumbnail rect) and the button band (rows). Null when no box is
  // left.
  const TEXT_MARGIN = 1;
  function textMask(boxes, clock, band) {
    const mask = new Uint8Array(WIDTH * HEIGHT);
    const rows = band || BUTTONS;
    let any = 0;
    for (const b of Array.isArray(boxes) ? boxes : []) {
      if (!b || typeof b.t !== 'string' || !b.t.trim()) continue;
      if (![b.x, b.y, b.w, b.h].every(Number.isFinite) || !(b.w > 0 && b.h > 0)) continue;
      const x0 = Math.max(0, Math.floor(b.x * WIDTH) - TEXT_MARGIN), x1 = Math.min(WIDTH, Math.ceil((b.x + b.w) * WIDTH) + TEXT_MARGIN);
      const y0 = Math.max(0, Math.floor(b.y * HEIGHT) - TEXT_MARGIN), y1 = Math.min(HEIGHT, Math.ceil((b.y + b.h) * HEIGHT) + TEXT_MARGIN);
      for (let y = y0; y < y1; y++) {
        if (y >= rows[0] && y < rows[1]) continue;
        for (let x = x0; x < x1; x++) {
          if (clock && x >= clock.x && x < clock.x + clock.w && y >= clock.y && y < clock.y + clock.h) continue;
          if (!mask[y * WIDTH + x]) { mask[y * WIDTH + x] = 1; any++; }
        }
      }
    }
    return any ? mask : null;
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
    // (Reader.clock fractions; null means no clock) and the button band
    // (thumbnail rows, as buttonBand gives it; null means BUTTONS).
    clockOnly(token, newest, rect, band) {
      if (token === newest) return true;
      if (!rect) return false;
      const pair = this.pair(token, newest);
      return !!pair && sameBoard(pair[1].thumb, pair[0].thumb, clockRect(rect), band);
    }
    // True when the frame `newest` shows every text box the read of frame
    // `token` found (boxes, fractions of the phone screen) as that frame did,
    // apart from the clock (rect, Reader.clock fractions, or null) and the
    // button band: what the read saw is still on screen. A tap that only
    // highlights a card or changes a button, or a card dealt into a spot that
    // had no text, doesn't change that; a scroll or a new board does. The
    // Windows reads can take longer than the gap between taps.
    textSame(token, newest, boxes, rect, band) {
      if (token === newest) return true;
      const pair = this.pair(token, newest);
      if (!pair) return false;
      const mask = textMask(boxes, clockRect(rect), band);
      if (!mask) return false;
      const p = pair[1].thumb, q = pair[0].thumb;
      let differences = 0;
      for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const a = p[i], b = q[i];
        if ((a >= 90 || b >= 90) && Math.abs(a - b) >= 16 && ++differences >= 3) return false;
      }
      return true;
    }
    // The thumbnails of `token` and `newest`, when both were kept for the same
    // crop and size with no blank or crop change between them.
    pair(token, newest) {
      if (!(newest > token)) return null;
      const a = this.items.get(token), b = this.items.get(newest);
      if (!a) return null;
      const like = m => !!m && m.w === a.w && m.h === a.h && m.epoch === a.epoch;
      if (!like(b)) return null;
      for (let t = token + 1; t < newest; t++) if (!like(this.items.get(t))) return null;
      return [a, b];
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
      this.band = null; // from a read (buttonBand); null = BUTTONS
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
      if (sameSize && sameBoard(thumb, this.previous, this.clock, this.band)) return { kind: 'same' };
      const token = this.advance();
      this.previous = thumb;
      this.previousSize = { w: size.w, h: size.h };
      this.history.add(token, thumb, size, this.epoch);
      return { kind: 'changed', token };
    }

    // Frames.setClock: only for the frame that is still current, or one whose
    // later frames changed only inside this clock (History.clockOnly).
    // band: the same read's button band (buttonBand), or null to keep the
    // band there is. Returns whether the clock (and band) was taken.
    setClock(rect, token, band) {
      const own = Array.isArray(band) && band.length === 2 && band.every(Number.isFinite) && band[0] < band[1] ? band : null;
      if (token !== this.serial && !this.history.clockOnly(token, this.serial, rect, own || this.band)) return false;
      this.clock = clockRect(rect);
      if (own) this.band = [own[0], own[1]];
      return true;
    }

    // A crop change or a restart: the next frame is always read, and the
    // button band goes back to BUTTONS until a read finds the buttons again.
    forget() { this.previous = null; this.previousSize = null; this.band = null; this.epoch++; }
  }

  return { WIDTH, HEIGHT, BUTTONS, BUTTON_OFFSET, MAX_GAP_MS, gray, thumbnail, grayOf, sameBoard, clockRect, buttonBand, textMask, History, Detector };
}));
