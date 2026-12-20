'use strict';
// createOcr: the text reader for the live loop and Open board. The models
// run in a worker thread with onnxruntime-node, so a read never blocks the
// Electron main process. Reads are answered in order, one at a time.
//
//   const ocr = createOcr({ modelsDir });
//   await ocr.ready;          // rejects with an Error the panel can show
//   ocr.isReady;              // true once ready resolved
//   await ocr.read(image);    // the reader's own zoom (see fitZoom)
//   await ocr.read(image, { scale: 2 }); // Mac magnifiedRead: twice that zoom, size cap raised with it
//   await ocr.close();        // waits for a read in progress (ending a worker in
//                             // mid-read aborts the process), then frees the models
//
// image: {width, height, data: Uint8Array, format: 'rgba'|'bgra'}. The data
// is copied to the worker, so the caller keeps its image (the retry reads
// the same pixels again).
const path = require('node:path');
const fs = require('node:fs');
const { Worker } = require('node:worker_threads');
const { tidy } = require('./tidy');

// The reading test passed with the Mac recordings zoomed 2x: a phone screen
// of 1,026 px read at 2,052 px. Every phone screen is zoomed to that height,
// so the text has the size that was tested whatever the mirror window's size:
// at 70% window size a fixed 2x read 17.1 as 7.1 twice; this zoom read every
// PPG right (1,215 of 1,230, the rest blank, as at full size).
const TARGET_HEIGHT = 2052;
const ZOOM = 2;          // the zoom of a phone screen of 1,026 px (the Mac window's)
const MIN_ZOOM = 1, MAX_ZOOM = 4;
const MAX_SIDE = 2000;   // RapidOCR's long-side cap for the detector
const CLOSE_MS = 15000;  // a read that never finishes: end the worker anyway
const fitZoom = height => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, TARGET_HEIGHT / height));
const MODEL_FILES = ['ch_PP-OCRv4_det_infer.onnx', 'latin_pp-ocrv5_mobile_rec.onnx', 'ppocrv5_latin_dict.txt'];

function modelPaths(modelsDir) {
  const [det, rec, dict] = MODEL_FILES.map((f) => path.join(modelsDir, f));
  return { detModel: det, recModel: rec, recDict: dict };
}

function checkImage(image) {
  if (!image || !Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 3 || image.height < 3) return 'image size missing';
  if (!image.data || image.data.length < image.width * image.height * 4) return 'image data must be width*height*4 bytes';
  if (image.format && !['rgba', 'bgra'].includes(image.format)) return "image format must be 'rgba' or 'bgra'";
  return null;
}

function createOcr({ modelsDir, threads, zoom = null } = {}) {
  let worker = null, closed = false, exited = false, nextId = 1;
  const pending = new Map();
  const api = { isReady: false };
  const fail = (error) => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  api.ready = new Promise((resolve, reject) => {
    const missing = MODEL_FILES.filter((f) => !fs.existsSync(path.join(modelsDir || '', f)));
    if (!modelsDir || missing.length) {
      reject(new Error(`The text reader's model files are missing (${missing.join(', ') || 'no folder'}). Reinstall Chalk Lens.`));
      return;
    }
    const cores = require('node:os').availableParallelism ? require('node:os').availableParallelism() : 4;
    worker = new Worker(path.join(__dirname, 'ocr-worker.js'), {
      workerData: { ...modelPaths(modelsDir), threads: threads || Math.max(1, Math.min(4, cores - 1)) },
    });
    worker.unref();
    worker.on('message', (msg) => {
      if (msg.type === 'ready') { api.isReady = true; resolve(); return; }
      if (msg.type === 'failed') { reject(new Error('Text recognition did not start: ' + msg.message)); return; }
      const job = pending.get(msg.id);
      if (!job) return;
      pending.delete(msg.id);
      if (msg.error) job.reject(new Error(msg.error));
      else job.resolve(tidy(msg.boxes)); // the header text as Vision gives it (tidy.js)
    });
    worker.on('error', (e) => {
      api.isReady = false;
      reject(e);
      fail(e);
    });
    worker.on('exit', (code) => {
      exited = true;
      api.isReady = false;
      const e = new Error(closed ? 'The text reader was closed.' : `The text reader stopped (code ${code}).`);
      reject(e);
      fail(e);
    });
  });
  api.ready.catch(() => {});

  api.read = async (image, opts = {}) => {
    if (closed) throw new Error('The text reader was closed.');
    const bad = checkImage(image);
    if (bad) throw new Error(bad);
    await api.ready;
    const scale = opts.scale && opts.scale > 0 ? opts.scale : 1;
    const id = nextId++;
    const data = new Uint8Array(image.data.buffer, image.data.byteOffset, image.width * image.height * 4).slice();
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, width: image.width, height: image.height, format: image.format || 'rgba', data,
        zoom: (zoom || fitZoom(image.height)) * scale, maxSideLen: MAX_SIDE * scale }, [data.buffer]);
    });
  };

  // Ending the worker thread while onnxruntime is inside a run aborts the
  // whole process ("terminate called after throwing Napi::Error"), so close
  // asks the worker to finish the run it is in, drop the queued ones, free
  // the models and exit by itself. Returns a promise that settles once the
  // worker is gone (the same one on every call); quit only after it.
  // terminate is the last resort, after waitMs.
  let gone = null;
  api.close = (waitMs = CLOSE_MS) => {
    if (gone) return gone;
    closed = true;
    api.isReady = false;
    if (!worker || exited) return (gone = Promise.resolve());
    const w = worker;
    gone = new Promise((resolve) => {
      let timer = null;
      w.once('exit', () => { if (timer) clearTimeout(timer); resolve(); });
      timer = setTimeout(() => w.terminate(), waitMs);
      timer.unref();
      w.ref(); // hold the process until the worker is gone
      w.postMessage({ type: 'close' });
    });
    return gone;
  };
  return api;
}

module.exports = { createOcr, fitZoom, ZOOM, TARGET_HEIGHT, MAX_SIDE, MODEL_FILES, modelPaths };
