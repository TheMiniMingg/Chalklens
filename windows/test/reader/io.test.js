'use strict';
// PNG decoding, the model archive reader, the replay source and the text
// reader's worker. The OCR test reads real text only when the models are
// present (npm run fetch-models); it is skipped otherwise.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { decodePng } = require('../../reader/png');
const { unzipOne, FILES } = require('../../reader/fetch-models.cjs');
const { replay } = require('../../reader/replay');
const { createOcr, fitZoom, MODEL_FILES } = require('../../reader/ocr');

// ---- a small PNG writer for the fixtures ---------------------------------
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = buf => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(kind, body) {
  const head = Buffer.alloc(8); head.writeUInt32BE(body.length, 0); head.write(kind, 4, 'latin1');
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, tail]);
}
// rgba: Uint8Array w*h*4. type 6 = RGBA, 2 = RGB, 0 = gray (red channel). Each row uses filter (y % 5).
function encodePng(w, h, rgba, type = 6) {
  const ch = { 0: 1, 2: 3, 6: 4 }[type], stride = w * ch;
  const rows = Buffer.alloc(stride * h);
  for (let i = 0; i < w * h; i++) for (let c = 0; c < ch; c++) rows[i * ch + c] = rgba[i * 4 + (type === 0 ? 0 : c)];
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const f = y % 5, line = rows.subarray(y * stride, (y + 1) * stride), prev = y ? rows.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    raw[y * (stride + 1)] = f;
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? line[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      raw[y * (stride + 1) + 1 + i] = (line[i] - pred) & 255;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = type;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('decodePng: RGBA, RGB and gray, every filter type', () => {
  const w = 7, h = 10, rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 37 + (i >> 3)) & 255;
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  const a = decodePng(encodePng(w, h, rgba, 6));
  assert.deepEqual([a.width, a.height, a.format], [w, h, 'rgba']);
  assert.deepEqual([...a.data], [...rgba]);
  const b = decodePng(encodePng(w, h, rgba, 2));
  assert.deepEqual([...b.data], [...rgba]);
  const g = decodePng(encodePng(w, h, rgba, 0));
  assert.deepEqual([...g.data.slice(0, 4)], [rgba[0], rgba[0], rgba[0], 255]);
  assert.throws(() => decodePng(Buffer.from('not a png')), /not a PNG/);
});

test('unzipOne: stored and deflated members through the central directory', () => {
  const files = [['a.txt', Buffer.from('hello'), 0], ['dir/b.onnx', Buffer.from('x'.repeat(1000)), 8]];
  const locals = [], central = [];
  let offset = 0;
  for (const [name, data, method] of files) {
    const body = method ? zlib.deflateRawSync(data) : data;
    const n = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(method, 10);
    dir.writeUInt32LE(body.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42);
    locals.push(local, n, body); central.push(dir, n);
    offset += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  const zip = Buffer.concat([...locals, cd, end]);
  assert.equal(unzipOne(zip, 'a.txt').toString(), 'hello');
  assert.equal(unzipOne(zip, 'dir/b.onnx').toString(), 'x'.repeat(1000));
  assert.throws(() => unzipOne(zip, 'c'), /not in the archive/);
  assert.throws(() => unzipOne(Buffer.alloc(40), 'a'), /not a zip/);
});

test('model pins: three files, each with a SHA-256, matching the reader', () => {
  assert.deepEqual(FILES.map(f => f.name), MODEL_FILES);
  for (const f of FILES) assert.match(f.sha256, /^[0-9a-f]{64}$/);
});

// A mirror window frame: grey title bar, black side bars, a dark phone screen
// with a bright block whose position changes.
function mirrorPng(dir, name, blockY) {
  const w = 300, h = 420, rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = y < 20 ? 70 : x < 50 || x >= 250 ? 0 : 14;
    if (blockY !== null && y >= blockY && y < blockY + 30 && x >= 80 && x < 220) v = 230;
    rgba.fill(v, 4 * (y * w + x), 4 * (y * w + x) + 3); rgba[4 * (y * w + x) + 3] = 255;
  }
  fs.writeFileSync(path.join(dir, name), encodePng(w, h, rgba, 6));
}

test('replay: saved frames through the live path (crop, change check, tokens, end)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-replay-'));
  try {
    mirrorPng(dir, '001.png', 100);
    mirrorPng(dir, '002.png', 100); // same board
    mirrorPng(dir, '003.png', 200); // the block moved
    const log = { frames: [], blanks: [], activity: 0, ended: [] };
    let cap = null;
    const tokens = [];
    cap = replay(dir, {
      onFrame: f => { log.frames.push(f); tokens.push(cap.stamp); },
      onBlank: t => log.blanks.push(t), onActivity: () => log.activity++, onEnded: e => log.ended.push(e),
    }, { interval: 0, windowRect: { x: 0, y: 0, w: 300, h: 420 }, clientRect: { x: 0, y: 20, w: 300, h: 400 } });
    const stats = await cap.done;
    assert.deepEqual(stats, { frames: 3, changed: 2, blanks: 0 });
    assert.deepEqual(log.frames.map(f => f.token), [1, 2]);
    assert.deepEqual(tokens, [1, 2]);
    assert.deepEqual(log.frames[0].content, { x: 50, y: 20, w: 200, h: 400 });
    assert.deepEqual(log.frames[0].frameSize, { w: 300, h: 420 });
    assert.equal(require('../../shared/contracts').frame(log.frames[0]), null);
    assert.deepEqual(log.ended, [null]);
    assert.ok(log.activity >= 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fitZoom: every phone screen read at the tested 2,052 px height, 1x to 4x', () => {
  assert.equal(fitZoom(1026), 2);        // the Mac window's phone screen: the reading test's 2x
  assert.equal(fitZoom(718), 2052 / 718); // a 70% mirror window
  assert.equal(fitZoom(300), 4);
  assert.equal(fitZoom(2556), 1);        // a full-size iPhone screenshot
});

test('createOcr: a clear error when the models are missing', async () => {
  const ocr = createOcr({ modelsDir: path.join(os.tmpdir(), 'lens-no-models') });
  await assert.rejects(ocr.ready, /model files are missing/);
  assert.equal(ocr.isReady, false);
  await assert.rejects(ocr.read({ width: 10, height: 10, data: new Uint8Array(400), format: 'rgba' }), /model files are missing|not ready|closed/);
  ocr.close();
});

const modelsDir = path.join(__dirname, '..', '..', 'reader', 'models');
const haveModels = MODEL_FILES.every(f => fs.existsSync(path.join(modelsDir, f)));
test('createOcr: reads in a worker; a blank screen has no text', { skip: haveModels ? false : 'models not fetched (npm run fetch-models)' }, async () => {
  const ocr = createOcr({ modelsDir, threads: 1 });
  try {
    await ocr.ready;
    assert.equal(ocr.isReady, true);
    const blank = { width: 200, height: 300, data: new Uint8Array(200 * 300 * 4).fill(12), format: 'rgba' };
    assert.deepEqual(await ocr.read(blank), []);
    assert.deepEqual(await ocr.read(blank, { scale: 2 }), []);
    await assert.rejects(ocr.read({ width: 2, height: 2, data: new Uint8Array(16) }), /image size/);
  } finally { ocr.close(); }
});
