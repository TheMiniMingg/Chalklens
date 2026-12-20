'use strict';
// Build the Windows panel page, panel/build/ChalkLens.html, the way the Mac
// overlay/export.py builds its ChalkLens.html: the same template and the same
// inlines in the same order, with the friends' data from engine/data and an
// empty History ledger. runs.js and book.js (Runs, ladder book) are left out.
//   node panel/build.js [--data <engine data dir>] [--out <folder>]
// scripts/build-data.cjs calls build() after it writes engine/data.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const HERE = __dirname;
const WINDOWS = path.resolve(HERE, '..');
const SRC = path.join(HERE, 'src');
const VENDOR = path.join(WINDOWS, 'engine', 'vendor');

// export.py's order. Each name is swapped in everywhere it appears, one after
// the other, like Python's str.replace.
const INLINES = [
  ['panel.css', SRC], ['model.cjs', VENDOR], ['ladder.cjs', VENDOR], ['realistic.cjs', VENDOR],
  ['journal.cjs', SRC], ['scenario.js', SRC], ['review.js', SRC], ['panel.js', SRC],
];
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const swap = (text, token, value) => text.split(token).join(value);

// The page from its parts. files: name -> text. payload, points: JSON text.
// ledger: the History archive object (empty on Windows).
function assemble({ template, files, payload, points, ledger }) {
  let page = template;
  for (const [name, text] of Object.entries(files)) page = swap(page, '%%' + name + '%%', text);
  // Python's json.dumps escapes every non-ASCII character; JSON.stringify does not.
  const encoded = JSON.stringify(ledger).replace(/[\u0080-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
    .replace(/</g, '\\u003c');
  page = swap(page, '%%EVALUATIONS%%', encoded);
  return swap(swap(page, '%%DATA%%', payload), '%%ERA_POINTS%%', points);
}

function build({ dataDir = path.join(WINDOWS, 'engine', 'data'), out = path.join(HERE, 'build') } = {}) {
  const read = file => fs.readFileSync(file, 'utf8');
  const payload = read(path.join(dataDir, 'overlay-data.json'));
  const points = read(path.join(dataDir, 'era-points.json'));
  for (const [name, text] of [['overlay-data.json', payload], ['era-points.json', points]]) {
    // Both sit inside <script type="application/json">: no "<" may reach the page.
    if (text.includes('<')) throw new Error(name + ' holds "<"; export.py escapes it as \\u003c');
    JSON.parse(text);
  }
  const files = Object.fromEntries(INLINES.map(([name, dir]) => [name, read(path.join(dir, name))]));
  const ledger = {
    boards: [], sources: [],
    model: sha256(fs.readFileSync(path.join(VENDOR, 'model.cjs'))),
    data: sha256(Buffer.from(payload)),
    archive: sha256(fs.readFileSync(path.join(dataDir, 'league.zip'))),
  };
  const page = assemble({ template: read(path.join(SRC, 'panel.html')), files, payload, points, ledger });
  const left = page.match(/%%[A-Za-z_.]+%%/g);
  if (left) throw new Error('panel page still has ' + [...new Set(left)].join(', '));
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, 'ChalkLens.html');
  fs.writeFileSync(file, page);
  fs.writeFileSync(path.join(out, 'SOURCE.json'), JSON.stringify({
    page: sha256(page), bytes: Buffer.byteLength(page),
    files: Object.fromEntries(INLINES.map(([name]) => [name, sha256(files[name])])),
    data: ledger.data, eraPoints: sha256(points), archive: ledger.archive,
  }, null, 2) + '\n');
  return file;
}

module.exports = { build, assemble, INLINES };

if (require.main === module) {
  const args = process.argv.slice(2);
  const take = flag => { const i = args.indexOf(flag); return i < 0 ? undefined : args[i + 1]; };
  const file = build({ dataDir: take('--data'), out: take('--out') });
  console.log('panel page: ' + path.relative(process.cwd(), file));
}
