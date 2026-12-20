'use strict';
// The friends' Database page (panel/build/Chalkboard.html). The recipe test runs
// scripts/strip_database.py on a small made-up page; the built-page test needs
// npm run build-data. Both skip without python3 or the build.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { scan } = require('../../scripts/check-private.cjs');

const WINDOWS = path.resolve(__dirname, '../..');
const STRIP = path.join(WINDOWS, 'scripts', 'strip_database.py');
const PAGE = path.join(WINDOWS, 'panel', 'build', 'Chalkboard.html');
const ok = fn => { try { fn(); return true; } catch { return false; } };
const havePython = ok(() => execFileSync('python3', ['-c', 'pass']));
const pinned = fs.readFileSync(path.join(WINDOWS, 'scripts', 'build-data.cjs'), 'utf8').match(/shareDatabase: '([0-9a-f]{64})'/)[1];

const pack = rows => Buffer.from(zlib.gzipSync(JSON.stringify(rows))).toString('base64');
const unpack = page => JSON.parse(zlib.gunzipSync(Buffer.from(page.match(/const raw=atob\('([A-Za-z0-9+/=]+)'\)/)[1], 'base64')));
const review = page => JSON.parse(page.match(/<script type=application\/json id=review>(.*?)<\/script>/s)[1]);

// The parts of research.py's page that the recipe touches, in the same words.
function madeUpPage(players, records) {
  return [
    '<p>The game log and saved rounds include scores, revealed targets and later games. Opening the database will show these results.</p>',
    '<nav><button data-view="log">Game log</button><button data-view="rounds">Saved rounds</button></nav>',
    '<div id=rounds hidden>\n<h1>Saved rounds</h1>\n<p>Round 3, picked Example Player. A dash means unknown.</p>\n</div>',
    '<select id=logScope><option value="">All tracked</option><option>Observed card</option><option>Revealed game</option><option>Earlier research</option><option>Requested example</option></select>',
    '<p>Hints match.  Across 279 revealed cards, minutes agreed on 279, pace on 203, defense on 263 and all three on 191.</p>',
    '<p>This roster separates observed cards, reveals without pre-round cards, earlier research and requested examples. Other potential scorers have no game logs in this database. The log uses NBA.com box scores.</p>',
    `<script type=application/json id=review>${JSON.stringify({ games: 7, records })}</script>`,
    '<script>',
    `const raw=atob('${pack(players)}')`,
    "function show(id){ if(id==='rounds')drawRecords()\n}",
    'function drawRecords(){\n  for(const r of records)draw(r)\n}\n',
    "for(const id of ['logScope','logKind','roundFilter','logQuery'])$(id).oninput=drawRecords\n",
    "function start(){ for(let i=1;i<=8;i++)$('roundFilter').add(new Option('Round '+i,i))\n}",
    '</script>',
  ].join('\n');
}

test('strip_database.py removes the saved rounds and source labels, keeps the game logs', { skip: !havePython && 'needs python3' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-db-'));
  try {
    const players = [
      [1, 'Example Player', '2010-11', 82, 21.4, 'Observed card', [['2011-01-02', 'BOS', 24]]],
      [2, 'Other Player', '2003-04', 70, 18.1, 'Revealed game', [['2004-03-01', 'DET', 30]]],
    ];
    const records = [{ round: 3, pick: 'Example Player', result: 'won', source: 'live-2026-12-19' }];
    fs.writeFileSync(path.join(dir, 'in.html'), madeUpPage(players, records));
    execFileSync('python3', ['-I', STRIP, path.join(dir, 'in.html'), path.join(dir, 'out.html')], { stdio: ['ignore', 'ignore', 'pipe'] });
    const out = fs.readFileSync(path.join(dir, 'out.html'), 'utf8');
    for (const trace of ['Saved rounds', 'saved rounds', 'Observed card', 'Revealed game', 'revealed', 'drawRecords', 'roundFilter', 'live-2026']) {
      assert.ok(!out.includes(trace), trace);
    }
    assert.match(out, /<div id=rounds hidden><\/div>/);
    assert.match(out, /<option value="">All tracked<\/option><\/select>/);
    assert.match(out, /This roster separates tracked logs from league summaries\. The log uses NBA\.com/);
    assert.deepEqual(review(out), { games: 7, records: [] });
    assert.deepEqual(unpack(out), players.map(p => Object.assign([...p], { 5: 'Tracked' })));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('strip_database.py stops when the Mac page changed', { skip: !havePython && 'needs python3' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-db-'));
  try {
    fs.writeFileSync(path.join(dir, 'in.html'), madeUpPage([], []).replace('Saved rounds</button>', 'Rounds</button>'));
    assert.throws(() => execFileSync('python3', ['-I', STRIP, path.join(dir, 'in.html'), path.join(dir, 'out.html')], { stdio: 'ignore' }));
    assert.ok(!fs.existsSync(path.join(dir, 'out.html')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the built Database page is the pinned friends\' copy', { skip: !fs.existsSync(PAGE) && 'needs npm run build-data' }, () => {
  const bytes = fs.readFileSync(PAGE);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), pinned);
  const page = bytes.toString('utf8');
  assert.deepEqual(review(page).records, []);
  const players = unpack(page);
  assert.ok(players.length > 200, String(players.length));
  assert.ok(players.every(p => p[5] === 'Tracked'));
  assert.deepEqual(scan([path.dirname(PAGE)]), []);
});
