'use strict';
// Open board: read 1 to 10 screenshots of one board, in board order, and hand
// the panel {pages:[boxes...]} (Mac Lens.readNextFile/read/deliver). Also the
// pasted-image and dropped-image paths. Nothing is saved.
const READ_TIMEOUT_MS = 12_000;
const START_TIMEOUT_MS = 180_000;

class OpenBoard {
  // ocr: reader OCR; host: PanelHost; timers optional for tests
  constructor({ ocr, host, timers }) {
    this.ocr = ocr;
    this.host = host;
    this.t = timers || { setTimeout, clearTimeout };
    this.pending = null;
  }
  deliver(payload) {
    this.pending = null;
    this.host.call('lensResult', payload);
  }
  cancel() {
    if (this.pending === null) return;
    this.deliver({ cancelled: true });
  }
  // images: array of {width,height,data,format} or Error (could not decode)
  async readAll(images) {
    if (!images.length || images.length > 10) return this.deliver({ error: 'Open one to ten screenshots from a single board.' });
    const key = Symbol('read');
    this.pending = key;
    if (!this.ocr.isReady) {
      this.host.call('waitingForReader');
      const started = await Promise.race([
        this.ocr.ready.then(() => true, () => false),
        new Promise(done => this.t.setTimeout(() => done(false), START_TIMEOUT_MS)),
      ]);
      if (this.pending !== key) return;
      if (!started) return this.deliver({ error: 'Text recognition did not start. Add the cards manually.' });
    }
    const pages = [];
    for (let i = 0; i < images.length; i++) {
      if (this.pending !== key) return;
      const image = images[i];
      if (image instanceof Error || !image) return this.deliver({ error: `Could not open image ${i + 1}. Your board is unchanged.` });
      this.host.call('message', `Reading screenshot ${i + 1} of ${images.length}…`);
      let timer;
      const outcome = await Promise.race([
        this.ocr.read(image).then(boxes => ({ boxes }), () => ({ failed: true })),
        new Promise(done => { timer = this.t.setTimeout(() => done({ late: true }), READ_TIMEOUT_MS); }),
      ]);
      this.t.clearTimeout(timer);
      if (this.pending !== key) return;
      if (outcome.late) return this.deliver({ error: 'Recognition timed out. Try a crop or enter the card manually.' });
      if (outcome.failed) return this.deliver({ error: 'Text recognition failed. Try again or enter the card manually.' });
      pages.push(outcome.boxes);
    }
    this.deliver({ pages });
  }
}

// Electron nativeImage -> reader image ({width,height,data,format}). toBitmap is
// Skia's native order, BGRA on Windows and Linux x86.
function fromNativeImage(img) {
  if (!img || img.isEmpty()) return new Error('empty image');
  const { width, height } = img.getSize();
  return { width, height, data: new Uint8Array(img.toBitmap()), format: 'bgra' };
}

module.exports = { OpenBoard, fromNativeImage };
