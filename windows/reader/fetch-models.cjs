#!/usr/bin/env node
'use strict';
// Download the text reader's models into windows/reader/models (or the
// folder given with --to), check every file's SHA-256, and stop on any
// mismatch. Models are never committed. Packaging runs this.
//   node reader/fetch-models.cjs [--to <folder>]
//
// The same files the Windows reading test passed with
// (windows-lens/reading-test/REPORT.md):
//   detection    PP-OCRv4 mobile det, as bundled in rapidocr_onnxruntime 1.4.4
//   recognition  PP-OCRv5 Latin mobile rec and its dictionary, GreatV/oar-ocr v0.3.0
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const WHEEL = {
  url: 'https://files.pythonhosted.org/packages/ba/12/1e5497183bdbe782dbb91bad1d0d2297dba4d2831b2652657f7517bfc6df/rapidocr_onnxruntime-1.4.4-py3-none-any.whl',
  sha256: '971d7d5f223a7a808662229df1ef69893809d8457d834e6373d3854bc1782cbf',
};
const OAR = 'https://github.com/GreatV/oar-ocr/releases/download/v0.3.0/';
const FILES = [
  { name: 'ch_PP-OCRv4_det_infer.onnx', sha256: 'd2a7720d45a54257208b1e13e36a8479894cb74155a5efe29462512d42f49da9', wheel: 'rapidocr_onnxruntime/models/ch_PP-OCRv4_det_infer.onnx' },
  { name: 'latin_pp-ocrv5_mobile_rec.onnx', sha256: 'e3a6bfeea1c8a01d6fccfd480a0bd363fd907f8c65931e228bb2736f5c3e142f', url: OAR + 'latin_pp-ocrv5_mobile_rec.onnx' },
  { name: 'ppocrv5_latin_dict.txt', sha256: 'ccbcc45730b3fbbd9050c5bc74db6a99067141ef1035e3d14889a84a6b9b1aff', url: OAR + 'ppocrv5_latin_dict.txt' },
];

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function download(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// One member of a zip (a .whl is a zip), read through the central directory.
function unzipOne(zip, member) {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let k = 0; k < count; k++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28), extraLen = zip.readUInt16LE(p + 30), commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== member) continue;
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error('bad zip entry');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(start, start + size);
    if (method === 0) return Buffer.from(body);
    if (method === 8) return zlib.inflateRawSync(body);
    throw new Error(`zip method ${method} not supported`);
  }
  throw new Error(`${member} not in the archive`);
}

async function fetchModels(to) {
  fs.mkdirSync(to, { recursive: true });
  const have = (f) => {
    const file = path.join(to, f.name);
    return fs.existsSync(file) && sha(fs.readFileSync(file)) === f.sha256;
  };
  let wheel = null;
  for (const f of FILES) {
    if (have(f)) { console.log(`ok       ${f.name}`); continue; }
    let data;
    if (f.wheel) {
      if (!wheel) {
        wheel = await download(WHEEL.url);
        if (sha(wheel) !== WHEEL.sha256) throw new Error('rapidocr_onnxruntime 1.4.4 wheel: SHA-256 mismatch');
      }
      data = unzipOne(wheel, f.wheel);
    } else {
      data = await download(f.url);
    }
    const got = sha(data);
    if (got !== f.sha256) throw new Error(`${f.name}: SHA-256 ${got}, expected ${f.sha256}`);
    fs.writeFileSync(path.join(to, f.name), data);
    console.log(`fetched  ${f.name} (${data.length} bytes)`);
  }
  return to;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--to');
  const to = path.resolve(i >= 0 ? args[i + 1] : path.join(__dirname, 'models'));
  fetchModels(to).catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { FILES, WHEEL, fetchModels, unzipOne };
