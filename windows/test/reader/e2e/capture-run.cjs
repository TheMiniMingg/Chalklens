'use strict';
// Cloud end-to-end check of the live capture (reader/capture.js) on the
// test desktop (test/e2e/desktop.sh): shares the window titled $TITLE for
// $SECONDS, optionally reads each changed frame like the live loop does
// (OCR=1: read, then setClock with the token), and writes a JSON summary.
//   test/e2e/desktop.sh start recording.mp4 400 757
//   DISPLAY=:91 LENS_NATIVE=x11 OUT=/tmp/cap.json npx electron --no-sandbox --disable-gpu test/reader/e2e/capture-run.cjs
// Env: TITLE ('Pixel 8'), SECONDS (20), OUT (summary path), SAVE (folder for
// the first $SAVE_N crops as PNG), OCR (1 = read frames), MODELS (reader/models).
const path = require('node:path');
const fs = require('node:fs');
const { app, desktopCapturer, nativeImage } = require('electron');
const root = path.resolve(__dirname, '../../..');
const reader = require(path.join(root, 'reader'));
const native = require(path.join(root, 'app', 'native'));

const TITLE = process.env.TITLE || 'Pixel 8';
const SECONDS = Number(process.env.SECONDS || 20);
const SAVE = process.env.SAVE || '';
const SAVE_N = Number(process.env.SAVE_N || 5);
const OCR = process.env.OCR === '1';

app.whenReady().then(async () => {
  const summary = { title: TITLE, seconds: SECONDS, frames: 0, blanks: 0, activity: 0, tokens: [], content: [], frameSize: [],
    reads: 0, clockSet: 0, clockFound: 0, superseded: 0, texts: [], started: null, ended: null, errors: [] };
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } });
  const pick = sources.find(s => s.name === TITLE);
  if (!pick) { summary.errors.push('no window ' + TITLE + ' in ' + sources.map(s => s.name).join(', ')); return finish(); }
  summary.source = pick.id;
  summary.windowRect = native.windowRect(native.hwndOf(pick.id));
  const ocr = OCR ? reader.createOcr({ modelsDir: process.env.MODELS || path.join(root, 'reader', 'models') }) : null;
  let latest = null, busy = false, cap = null;
  const t0 = Date.now();
  const note = (list, v) => { if (!list.length || JSON.stringify(list[list.length - 1]) !== JSON.stringify(v)) list.push(v); };
  async function work() {
    busy = true;
    while (latest) {
      const f = latest; latest = null;
      const t1 = Date.now();
      const boxes = await ocr.read(f.image);
      summary.reads++;
      (summary.readMs = summary.readMs || []).push(Date.now() - t1);
      const clock = reader.rules.clock(boxes);
      if (clock) summary.clockFound++;
      if (cap.setClock(boxes, f.token)) summary.clockSet++;
      if (!cap.current(boxes, f.token)) { summary.superseded++; continue; }
      summary.current = (summary.current || 0) + 1;
      if (f.token !== cap.stamp) summary.currentAfterTicks = (summary.currentAfterTicks || 0) + 1;
      if (summary.texts.length < 8) summary.texts.push({ t: Date.now() - t0, token: f.token, round: reader.rules.round(boxes), hint: reader.rules.hint(boxes), n: boxes.length });
    }
    busy = false;
  }
  cap = reader.capture({ sourceId: pick.id, hwnd: native.hwndOf(pick.id) }, {
    onFrame(f) {
      summary.frames++;
      summary.tokens.push(f.token);
      note(summary.content, f.content);
      note(summary.frameSize, f.frameSize);
      if (SAVE && summary.frames <= SAVE_N) {
        fs.mkdirSync(SAVE, { recursive: true });
        const { width, height, data } = f.image;
        const bgra = Buffer.alloc(data.length);
        for (let i = 0; i < data.length; i += 4) { bgra[i] = data[i + 2]; bgra[i + 1] = data[i + 1]; bgra[i + 2] = data[i]; bgra[i + 3] = 255; }
        fs.writeFileSync(path.join(SAVE, `frame-${String(summary.frames).padStart(3, '0')}-t${f.token}.png`), nativeImage.createFromBitmap(bgra, { width, height }).toPNG());
      }
      if (ocr) { latest = f; if (!busy && ocr.isReady) work(); }
    },
    onBlank() { summary.blanks++; },
    onActivity() { summary.activity++; },
    onEnded(error) { summary.ended = error ? error.message : 'ended (no error)'; },
  }, { onStarted: info => { summary.started = { ...info, after: Date.now() - t0 }; }, onFirstFrame: info => { summary.first = info; } });
  if (ocr) ocr.ready.then(() => { if (latest && !busy) work(); }, e => summary.errors.push(e.message));
  // Wait for the reader to close: ending its worker mid-read aborts the process.
  setTimeout(async () => { cap.stop(); if (ocr) await ocr.close(); finish(); }, SECONDS * 1000);
  function finish() {
    if (summary.readMs) { const r = summary.readMs.slice().sort((a, b) => a - b); summary.readMs = { n: r.length, median: r[r.length >> 1], max: r[r.length - 1] }; }
    summary.monotonic = summary.tokens.every((t, i) => i === 0 || t > summary.tokens[i - 1]);
    summary.tokens = summary.tokens.length > 40 ? [...summary.tokens.slice(0, 20), '...', ...summary.tokens.slice(-20)] : summary.tokens;
    const out = JSON.stringify(summary, null, 1);
    if (process.env.OUT) fs.writeFileSync(process.env.OUT, out); else console.log(out);
    app.quit();
  }
});
app.on('window-all-closed', () => {});
