'use strict';
// The text reader's worker thread (see ocr.js). Loads the models once, then
// answers {id, width, height, format, data, zoom, maxSideLen} with
// {id, boxes} or {id, error}, one read at a time. {type: 'close'}: no new
// reads; the read in progress finishes, the models are freed and the thread
// ends itself. Ending it inside an onnxruntime run aborts the whole process
// ("terminate called after throwing an instance of 'Napi::Error'").
const { parentPort, workerData } = require('node:worker_threads');
const { PaddleReader } = require('./paddle');

let reader = null;
let chain = Promise.resolve();
let closing = false;

const created = PaddleReader.create(workerData);
created.then((r) => {
  reader = r;
  parentPort.postMessage({ type: 'ready' });
}, (e) => {
  parentPort.postMessage({ type: 'failed', message: e && e.message ? e.message : String(e) });
});

parentPort.on('message', (job) => {
  if (job && job.type === 'close') {
    closing = true;
    chain = chain.then(async () => {
      await created.catch(() => {}); // never end inside a model load either
      try { if (reader) await reader.release(); } catch { /* exiting anyway */ }
      process.exit(0); // in a worker: ends this thread only
    });
    return;
  }
  chain = chain.then(async () => {
    if (closing) return;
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
