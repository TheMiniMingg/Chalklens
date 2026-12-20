'use strict';
// One frame's path from the captured mirror window to the reader, shared by
// the live capture page (capture-page.js, canvas) and the replay source
// (replay.js, plain JS), so a replay tests the same steps the app runs:
//   1. stream activity (throttled) for the 15 s watchdog;
//   2. a frame of 2 px or less is a placeholder: blank (Mac deliver(nil));
//   3. find the phone screen (client area, then black bars) when the frame
//      size or the window's place changes, and once a second;
//   4. the Mac change check on a 216 x 360 gray thumbnail of the phone screen;
//   5. a changed frame is copied out with a new token.
// Browser global LensPipeline (after LensFrames and LensCrop), or require.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./frames'), require('./crop'));
  else root.LensPipeline = factory(root.LensFrames, root.LensCrop);
}(typeof self !== 'undefined' ? self : this, function (F, C) {
  const ACTIVITY_MS = 250;
  const CROP_MS = 1000;

  class Pipeline {
    constructor({ activityMs = ACTIVITY_MS, cropMs = CROP_MS } = {}) {
      this.activityMs = activityMs;
      this.cropMs = cropMs;
      this.detector = new F.Detector();
      this.tracker = new C.Tracker();
      this.place = null;
      this.placeDirty = false;
      this.crop = null;
      this.frameSize = null;
      this.lastCrop = -Infinity;
      this.lastActivity = -Infinity;
    }
    get stamp() { return this.detector.stamp; }

    // Where the mirror window and its client area are on screen (physical px).
    setPlace(windowRect, clientRect) {
      this.place = { windowRect: windowRect || null, clientRect: clientRect || null };
      this.placeDirty = true;
    }

    // band: the same read's button band (frames.buttonBand), or null.
    setClock(rect, token, band) { return this.detector.setClock(rect, token, band); }

    // A fixed crop (tests, or a replay of frames that are already the phone screen).
    fix(rect) { this.fixed = rect ? { x: rect.x, y: rect.y, w: rect.w, h: rect.h } : null; }

    locate(frame, now) {
      const { w, h } = frame;
      const resized = !this.frameSize || this.frameSize.w !== w || this.frameSize.h !== h;
      if (this.fixed) {
        if (resized || !this.crop) { this.crop = this.fixed; this.detector.forget(); }
        this.frameSize = { w, h };
        return;
      }
      if (!resized && !this.placeDirty && now - this.lastCrop < this.cropMs) return;
      this.lastCrop = now;
      if (this.placeDirty) { this.tracker.rect = null; this.placeDirty = false; }
      const p = this.place || {};
      const client = C.clientInFrame({ w, h }, p.windowRect, p.clientRect);
      const next = this.tracker.update(C.findContent(frame.full(), client), { w, h });
      this.frameSize = { w, h };
      if (next.changed || !this.crop) { this.crop = next.rect; this.detector.forget(); }
    }

    // frame: {w, h, full() -> {width, height, data} RGBA, thumb(rect) -> gray
    // Uint8Array(216*360), copy(rect) -> RGBA Uint8Array of the rect}.
    // now: ms on one steady clock. Returns the events to send, in order.
    handle(frame, now) {
      const events = [];
      if (now - this.lastActivity >= this.activityMs) { this.lastActivity = now; events.push({ type: 'activity' }); }
      if (!(frame.w > 2 && frame.h > 2)) {
        this.frameSize = null;
        events.push({ type: 'blank', token: this.detector.blank().token });
        return events;
      }
      this.locate(frame, now);
      const crop = this.crop;
      const thumb = frame.thumb(crop);
      const result = this.detector.offer(thumb, { w: crop.w, h: crop.h }, now);
      if (result.kind === 'blank') events.push({ type: 'blank', token: result.token });
      else if (result.kind === 'changed') {
        events.push({
          type: 'frame', token: result.token,
          image: { width: crop.w, height: crop.h, data: frame.copy(crop) },
          content: { x: crop.x, y: crop.y, w: crop.w, h: crop.h }, frameSize: { w: frame.w, h: frame.h },
          // For the main side's copy of the change history (frames.History).
          thumb, epoch: this.detector.epoch,
        });
      }
      return events;
    }
  }

  // The same frame interface over an image in memory (replays, tests).
  function memoryFrame(image) {
    const bgra = image.format === 'bgra';
    return {
      w: image.width, h: image.height,
      full: () => image,
      thumb: rect => F.thumbnail(image, rect),
      copy(rect) {
        const out = new Uint8Array(rect.w * rect.h * 4);
        for (let y = 0; y < rect.h; y++) {
          const from = 4 * ((rect.y + y) * image.width + rect.x);
          out.set(image.data.subarray(from, from + rect.w * 4), y * rect.w * 4);
        }
        if (bgra) for (let i = 0; i < out.length; i += 4) { const b = out[i]; out[i] = out[i + 2]; out[i + 2] = b; }
        return out;
      },
    };
  }

  return { Pipeline, memoryFrame, ACTIVITY_MS, CROP_MS };
}));
