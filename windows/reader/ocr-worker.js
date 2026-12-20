'use strict';
// The text reader's worker thread (see ocr.js). Loads the models once, then
// answers {id, width, height, format, data, zoom, maxSideLen} with
// {id, boxes} or {id, error}, one read at a time. {type: 'close'} waits for
// the read in progress, frees the models and ends the thread: ending it in the
// middle of a read aborts the whole process (onnxruntime-node throws from a
// finished run whose thread is gone).
const { parentPort, workerData } = require('node:worker_threads');
const { PaddleReader } = require('./paddle');

let reader = null;
let chain = Promise.resolve();

const created = PaddleReader.create(workerData);
created.then((r) => {
  reader = r;
  parentPort.postMessage({ type: 'ready' });
}, (e) => {
  parentPort.postMessage({ type: 'failed', message: e && e.message ? e.message : String(e) });
});

parentPort.on('message', (job) => {
  if (job && job.type === 'close') {
    chain = chain.then(async () => {
      await created.catch(() => {});
      try { if (reader) await reader.release(); } catch { /* exiting anyway */ }
      process.exit(0); // in a worker: ends this thread only
    });
    return;
  }
  chain = chain.then(async () => {
    try {
      if (!reader) throw new Error('the text reader is not ready');
      const boxes = await reader.read({ width: job.width, height: job.height, data: job.data, format: job.format },
        { scale: job.zoom, maxSideLen: job.maxSideLen });
      parentPort.postMessage({ id: job.id, boxes });
    } catch (e) {
      parentPort.postMessage({ id: job.id, error: e && e.message ? e.message : String(e) });
    }
  });
});
