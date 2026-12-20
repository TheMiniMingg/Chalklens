'use strict';
// Closing the reader in the middle of a read must not abort the process:
// onnxruntime throws Napi::Error ("terminate called") when its thread is
// ended inside a run, so close lets the run finish and the worker exit itself.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createOcr } = require('../../reader/ocr');

const models = path.join(__dirname, '..', '..', 'reader', 'models');
const haveModels = fs.existsSync(path.join(models, 'latin_pp-ocrv5_mobile_rec.onnx'));

function boardImage() {
  const width = 400, height = 756, data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = 16; data[i + 1] = 18; data[i + 2] = 20; data[i + 3] = 255; }
  // A few bright bars so the detector has text-like work to do.
  for (let y = 100; y < 700; y += 40) for (let x = 40; x < 360; x++) for (let k = 0; k < 8; k++) data.fill(230, 4 * ((y + k) * width + x), 4 * ((y + k) * width + x) + 3);
  return { width, height, data, format: 'rgba' };
}

test('close during a read: the read finishes or fails, the worker exits, no abort', { skip: !haveModels && 'needs npm run fetch-models', timeout: 60000 }, async () => {
  const ocr = createOcr({ modelsDir: models });
  await ocr.ready;
  const read = ocr.read(boardImage()).then(() => 'read', () => 'failed');
  await new Promise(r => setTimeout(r, 50));
  const started = Date.now();
  await ocr.close();
  assert.ok(Date.now() - started < 15000, 'the worker exited by itself');
  assert.ok(['read', 'failed'].includes(await read));
  await assert.rejects(ocr.read(boardImage()), /closed/);
  assert.strictEqual(ocr.close(), ocr.close(), 'one close promise');
});
