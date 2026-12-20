'use strict';
// Odds engine tests. The ones that need the built data (npm run build-data)
// or the Mac sources at the pinned commit skip when those are missing.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');

const WINDOWS = path.resolve(__dirname, '../..');
const DATA = path.join(WINDOWS, 'engine', 'data');
const VENDOR = path.join(WINDOWS, 'engine', 'vendor');
const engine = require('../../engine');
const { readZip, openLeague } = require('../../engine/src/league.js');
const { scroll } = require('./synth.js');

const haveData = ['overlay-data.json', 'history-index.json', 'era-points.json', 'league.zip'].every(f => fs.existsSync(path.join(DATA, f)));
const noData = haveData ? false : 'needs engine/data (npm run build-data)';
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const git = (...args) => execFileSync('git', args, { cwd: WINDOWS, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
const source = JSON.parse(fs.readFileSync(path.join(VENDOR, 'SOURCE.json'), 'utf8'));
let haveCommit = true;
try { git('cat-file', '-e', source.commit + '^{commit}'); } catch { haveCommit = false; }
let havePython = true;
try { execFileSync('python3', ['-c', 'pass']); } catch { havePython = false; }

test('the engine runs the Mac files unchanged', () => {
  for (const [name, f] of Object.entries(source.files)) {
    const data = fs.readFileSync(path.join(VENDOR, name));
    assert.equal(sha256(data), f.sha256, name);
    if (haveCommit) assert.ok(data.equals(git('show', `${source.commit}:${f.from}`)), name + ' differs from ' + f.from);
  }
});

// The page inlines these files beside the panel copies (panel/build.js), so the
// tip math and the words around it must come from one Mac commit. Re-sync both
// (scripts/sync-mac.cjs --ref <commit>) together.
test('the engine and the panel copy the Mac files at the same commit', () => {
  const panel = JSON.parse(fs.readFileSync(path.join(WINDOWS, 'panel', 'src', 'SOURCE.json'), 'utf8'));
  assert.equal(source.commit, panel.commit, 'engine/vendor and panel/src are synced at different Mac commits');
  // The data build (build-data.cjs runs the Mac export.py at MAC_PIN) follows the same commit.
  const pin = fs.readFileSync(path.join(WINDOWS, 'MAC_PIN'), 'utf8').trim();
  assert.ok(source.commit.startsWith(pin), `MAC_PIN ${pin} is not the copies' commit ${source.commit.slice(0, 7)}`);
  assert.deepEqual(Object.keys(source.files).sort(), ['ladder.cjs', 'model.cjs', 'realistic.cjs']);
  for (const name of Object.keys(source.files)) assert.ok(!(name in panel.files), name + ' is copied twice');
});

test('zip reader: stored and deflated entries', () => {
  // A two-entry archive written here: one stored, one deflated.
  const entries = [['a.txt', Buffer.from('stored text'), 0], ['b.json.gz', zlib.gzipSync('{"year":2001}'), 8]];
  const locals = [], central = [];
  let offset = 0;
  for (const [name, data, method] of entries) {
    const body = method ? zlib.deflateRawSync(data) : data;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(method, 8);
    head.writeUInt32LE(body.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([head, Buffer.from(name), body]);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(method, 10);
    dir.writeUInt32LE(body.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([dir, Buffer.from(name)]));
    locals.push(local); offset += local.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  const zip = readZip(Buffer.concat([...locals, cd, end]));
  assert.deepEqual(zip.names(), ['a.txt', 'b.json.gz']);
  assert.equal(zip.read('a.txt').toString(), 'stored text');
  assert.equal(zlib.gunzipSync(zip.read('b.json.gz')).toString(), '{"year":2001}');
  assert.throws(() => zip.read('c'), /Missing c/);
  assert.throws(() => readZip(Buffer.from('not a zip at all, no end record')), /Not a zip/);
});

test('the player lookup takes only the v1.14.0 league archive', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-league-'));
  try {
    fs.writeFileSync(path.join(dir, 'league.zip'), 'something else');
    assert.throws(() => openLeague(path.join(dir, 'league.zip'), {}), /Unexpected league archive/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

for (const worker of [false, true]) {
  test(`a missing data folder fails cleanly (${worker ? 'worker' : 'in process'})`, async () => {
    const e = engine.create({ dataDir: path.join(os.tmpdir(), 'no-such-lens-data'), worker });
    await assert.rejects(e.ready, /ENOENT|no such file/);
    await assert.rejects(e.score([], 0));
    e.close && await e.close();
  });
}

// A board made up for these tests: on-demand player eras (outside the built-in
// roster, so the lookup runs) with hints set by hand. Public NBA data only.
function testBoards() {
  const data = JSON.parse(fs.readFileSync(path.join(DATA, 'overlay-data.json'), 'utf8'));
  const example = Object.values(data.boards)[0];
  const inRoster = new Set(data.roster.map(p => p.id + '/' + p.era));
  const picks = data.candidates.filter(c => c.era === 2010 && !inRoster.has(c.id + '/' + c.era)).slice(0, 10);
  const hints = [['Slow', 'Weak', 'High'], ['Med', 'Avg', 'Med'], ['Fast', 'Elite', 'Low']];
  return [
    { round: 1, line: example.line, cards: example.cards },
    { round: 4, line: 15.5, cards: picks.map((c, i) => ({ name: c.name, pid: c.id, era: c.era, ppg: null,
      pace: hints[i % 3][0], defense: hints[i % 3][1], minutes: hints[(i + 1) % 3][2] })) },
  ];
}

test('worker and in-process engines give the same marks', { skip: noData }, async () => {
  const a = engine.create({ dataDir: DATA, worker: true }), b = engine.create({ dataDir: DATA, worker: false });
  try {
    await Promise.all([a.ready, b.ready]);
    assert.equal(a.mode, 'worker');
    for (const board of testBoards()) {
      for (const boxes of scroll(board)) {
        const [x, y] = await Promise.all([a.score(boxes, board.round), b.score(boxes, board.round)]);
        assert.deepEqual(x, y);
        for (const m of x.marks) {
          assert.ok(Number.isInteger(m.n) && m.over <= m.n);
          if (m.n && m.rate != null) assert.equal(m.rate, m.over / m.n);
          if (m.typical != null) assert.ok(m.typical >= 0 && m.typical <= 1 && m.n >= 5);
        }
      }
    }
    const looked = await a.lookup([[testBoards()[1].cards[0].pid, 2010]]);
    assert.equal(looked.length, 1);
    assert.ok(looked[0].games.length > 0);
  } finally { await a.close(); await b.close(); }
});

test('the engine matches Mac Lens scoring on the test boards', { skip: noData || (!haveCommit && 'needs the Mac commit in git') || (!havePython && 'needs python3') }, async () => {
  const { macScorer } = require('./mac-reference.js');
  const mac = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-mac-'));
  try {
    for (const f of ['model.cjs', 'ladder.cjs', 'realistic.cjs', 'Scoring.swift', 'history.py']) {
      fs.writeFileSync(path.join(mac, f), git('show', `${source.commit}:overlay/${f}`));
    }
    const reference = macScorer(mac, DATA);
    const windows = engine.create({ dataDir: DATA, worker: false });
    await windows.ready;
    let marks = 0, archived = 0;
    for (const board of testBoards()) {
      for (const boxes of scroll(board)) {
        const want = reference.score(boxes, board.round), got = await windows.score(boxes, board.round);
        assert.deepEqual(got, want);
        marks += got.marks.length; archived += got.archive.length;
      }
    }
    assert.ok(marks >= 20 && archived >= 1, `marks ${marks}, archived ${archived}`);
    reference.close();
    await windows.close();
  } finally { fs.rmSync(mac, { recursive: true, force: true }); }
});
