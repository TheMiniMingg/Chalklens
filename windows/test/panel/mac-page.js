'use strict';
// The Mac 1.14.4 panel page as a reference: the Mac's own panel files at a
// commit (all of them, runs.js and book.js too), put together by the same
// assembly as panel/build.js with the same friends' data. This is the Mac share
// copy's page, apart from the share recipe's text edits, so the Windows panel can
// be compared with it on the same frames.
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { assemble } = require('../../panel/build.js');

const MAC_FILES = ['panel.css', 'model.cjs', 'ladder.cjs', 'realistic.cjs', 'journal.cjs', 'scenario.js', 'review.js', 'runs.js', 'book.js', 'panel.js'];
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

function macPage({ commit, dataDir, out = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-panel-')) }) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: __dirname, encoding: 'utf8' }).trim();
  const show = file => execFileSync('git', ['show', `${commit}:overlay/${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  const files = Object.fromEntries(MAC_FILES.map(name => [name, show(name)]));
  const payload = fs.readFileSync(path.join(dataDir, 'overlay-data.json'), 'utf8');
  const ledger = {
    boards: [], sources: [], model: sha256(files['model.cjs']), data: sha256(Buffer.from(payload)),
    archive: sha256(fs.readFileSync(path.join(dataDir, 'league.zip'))),
  };
  const page = assemble({ template: show('panel.html'), files, payload,
    points: fs.readFileSync(path.join(dataDir, 'era-points.json'), 'utf8'), ledger });
  const file = path.join(out, 'ChalkLens-mac.html');
  fs.writeFileSync(file, page);
  return file;
}

// The Mac host's 'ladder' action: overlay/ladder_book.py at the commit, run as
// Lens.swift runs it (python3 -I, one call at a time, JSON on stdin), on a new
// empty book in a temp folder: a friend's first launch of the Mac share copy.
function macLadder({ commit, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-book-')) }) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: __dirname, encoding: 'utf8' }).trim();
  const helper = path.join(dir, 'ladder_book.py');
  fs.writeFileSync(helper, execFileSync('git', ['show', `${commit}:overlay/ladder_book.py`], { cwd: root }));
  const env = { ...process.env, CHALK_LADDER_BOOK: path.join(dir, 'ladder-book.sqlite') };
  let calls = 0;
  const ask = value => {
    calls++;
    try {
      const out = execFileSync('python3', ['-I', helper], { cwd: dir, env, input: JSON.stringify(value), stdio: ['pipe', 'pipe', 'ignore'] });
      return JSON.parse(out.toString('utf8'));
    } catch { return { error: 'Ladder book unavailable.' }; }
  };
  return Object.assign(async value => ask(value), { calls: () => calls, dir });
}

module.exports = { macPage, macLadder, MAC_FILES };
