'use strict';
// The text reader's worker thread (see ocr.js). Loads the models once, then
// answers {id, width, height, format, data, zoom, maxSideLen} with
// {id, boxes} or {id, error}, one read at a time.
const { parentPort, workerData } = require('node:worker_threads');
const { PaddleReader } = require('./paddle');

let reader = null;
let chain = Promise.resolve();

PaddleReader.create(workerData).then((r) => {
  reader = r;
  parentPort.postMessage({ type: 'ready' });
}, (e) => {
  parentPort.postMessage({ type: 'failed', message: e && e.message ? e.message : String(e) });
});

parentPort.on('message', (job) => {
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
