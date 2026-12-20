'use strict';
// Panel page tests. Checks that need the built page (npm run build-data),
// python3, the Mac commit in git or Playwright with Chrome skip without them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { assemble, build } = require('../../panel/build.js');
const { scan } = require('../../scripts/check-private.cjs');

const WINDOWS = path.resolve(__dirname, '../..');
const SRC = path.join(WINDOWS, 'panel', 'src');
const PAGE = path.join(WINDOWS, 'panel', 'build', 'ChalkLens.html');
const DATA = path.join(WINDOWS, 'engine', 'data');
const source = JSON.parse(fs.readFileSync(path.join(SRC, 'SOURCE.json'), 'utf8'));
const git = (...args) => execFileSync('git', args, { cwd: WINDOWS, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
const ok = fn => { try { fn(); return true; } catch { return false; } };
const haveCommit = ok(() => git('cat-file', '-e', source.commit + '^{commit}'));
const havePython = ok(() => execFileSync('python3', ['-c', 'pass']));
const havePage = fs.existsSync(PAGE) && fs.existsSync(path.join(DATA, 'league.zip'));
const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');

// Shown on Windows: nothing that records, and no Mac-only control.
const OFF = ['area', 'liveRuns', 'liveRecordMenu', 'liveBook', 'liveReal', 'viewMine', 'viewReal',
  'homeRuns', 'homeHistory', 'access', 'pastView', 'boardRuns', 'scan', 'past', 'boardBook'];

test('windows-edits.py is the only change to the Mac panel files', { skip: (!haveCommit && 'needs the Mac commit in git') || (!havePython && 'needs python3') }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-panel-'));
  try {
    for (const [name, f] of Object.entries(source.files)) fs.writeFileSync(path.join(dir, name), git('show', `${source.commit}:${f.from}`));
    execFileSync('python3', ['-I', path.join(WINDOWS, 'panel', 'windows-edits.py'), dir], { stdio: 'ignore' });
    for (const name of Object.keys(source.files)) {
      assert.ok(fs.readFileSync(path.join(dir, name)).equals(fs.readFileSync(path.join(SRC, name))), name);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('recording features and Mac-only controls are hidden', () => {
  const html = read('panel.html');
  for (const id of OFF) {
    const tag = html.match(new RegExp(`<[^>]*id="${id}"[^>]*>`));
    assert.ok(tag, id);
    assert.match(tag[0], /\bwin-off\b/, id);
    assert.match(tag[0], /\shidden[\s>]/, id);
  }
  assert.match(read('panel.css'), /\.win-off\{display:none!important\}/);
  // The Database window shows the friends' copy (no saved rounds), so it stays.
  for (const id of ['database', 'liveDatabase']) {
    const tag = html.match(new RegExp(`<[^>]*id="${id}"[^>]*>`))[0];
    assert.doesNotMatch(tag, /\bwin-off\b|\shidden[\s>]/, id);
    assert.match(tag, /\(Ctrl\+D\)/, id);
  }
  assert.doesNotMatch(html, /%%(runs|book)\.js%%/);
  const js = read('panel.js');
  assert.match(js, /view\.mine=false;view\.real=false;/);
  assert.doesNotMatch(js, /loadPicks\(\);loadReal\(\);/);
  assert.match(read('review.js'), /const journal=Journal\.open\(\(\)=>noStorage\);/);
});

test('Windows keys and words, no Mac ones', () => {
  for (const f of ['panel.html', 'panel.js', 'review.js']) {
    const text = read(f);
    assert.doesNotMatch(text, /⌘|⌃⇧⌘|Control \+ Shift \+ Command|Screen Recording|on this Mac|Application Support/, f);
  }
  const js = read('panel.js');
  assert.match(js, /Windows \+ Shift \+ S/);
  assert.match(js, /if\(!e\.ctrlKey\|\|e\.altKey\|\|e\.metaKey\)return;/);
  assert.match(js, /Lens for Windows keeps no record/);
});

test('page assembly: inlines, data and an empty ledger, as export.py writes them', () => {
  const page = assemble({
    template: '<style>%%panel.css%%</style><script>%%panel.js%%</script>%%DATA%%|%%ERA_POINTS%%|%%EVALUATIONS%%',
    files: { 'panel.css': 'b{}', 'panel.js': 'x()' }, payload: '{"a":1}', points: '[2]',
    ledger: { boards: [], sources: [], model: 'm', note: 'Jokić <b>' },
  });
  assert.equal(page, '<style>b{}</style><script>x()</script>{"a":1}|[2]|{"boards":[],"sources":[],"model":"m","note":"Joki\\u0107 \\u003cb>"}');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-data-'));
  try {
    fs.writeFileSync(path.join(dir, 'overlay-data.json'), '{"x":"</script>"}');
    fs.writeFileSync(path.join(dir, 'era-points.json'), '{}');
    fs.writeFileSync(path.join(dir, 'league.zip'), '');
    assert.throws(() => build({ dataDir: dir, out: dir }), /holds "<"/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the built page holds no owner data and nothing left to fill', { skip: !havePage && 'needs npm run build-data' }, () => {
  const page = fs.readFileSync(PAGE, 'utf8');
  assert.doesNotMatch(page, /%%[A-Za-z_.]+%%/);
  assert.deepEqual(scan([PAGE, ...['overlay-data.json', 'history-index.json', 'era-points.json'].map(f => path.join(DATA, f))]), []);
  const boards = JSON.parse(page.match(/<script type="application\/json" id="data">(.*?)<\/script>/s)[1]).boards;
  assert.equal(Object.keys(boards).length, 1); // the made-up example only
  const ledger = JSON.parse(page.match(/<script type="application\/json" id="evaluations">(.*?)<\/script>/s)[1]);
  assert.deepEqual([ledger.boards, ledger.sources], [[], []]);
});

// ---- In Chrome (Playwright) -----------------------------------------------
const { launch, openPanel, playwright } = require('./live-page.js');
const noBrowser = !playwright() && 'needs Playwright with Chrome';

async function testFrames() {
  const engine = require('../../engine').create({ dataDir: DATA, worker: false });
  await engine.ready;
  const { scroll } = require('../engine/synth.js');
  const data = JSON.parse(fs.readFileSync(path.join(DATA, 'overlay-data.json'), 'utf8'));
  const example = Object.values(data.boards)[0];
  const inRoster = new Set(data.roster.map(p => p.id + '/' + p.era));
  const picks = data.candidates.filter(c => c.era === 2010 && !inRoster.has(c.id + '/' + c.era)).slice(0, 10);
  const boards = [{ round: 1, line: example.line, cards: example.cards },
    { round: 4, line: 15.5, cards: picks.map((c, i) => ({ name: c.name, pid: c.id, era: c.era, ppg: 14 + i,
      pace: ['Slow', 'Med', 'Fast'][i % 3], defense: ['Weak', 'Avg', 'Elite'][i % 3], minutes: ['High', 'Med', 'High'][i % 3] })) },
    // R6 with the example cards over a line they rarely clear: the cash-out tip fires.
    { round: 6, line: example.line + 16, cards: example.cards }];
  const out = [];
  for (const b of boards) out.push({ round: b.round, frames: await Promise.all(scroll(b).map(x => engine.score(x, b.round))) });
  return out;
}

test('the live panel in Chrome: cards, no recording controls, Windows keys', { skip: noBrowser || (!havePage && 'needs npm run build-data') }, async () => {
  const browser = await launch();
  if (!browser) return;
  try {
    const win = await openPanel(browser, PAGE);
    for (const b of await testFrames()) {
      await win.board(b.frames, b.round);
      const shown = await win.shown();
      assert.equal(shown.round, 'R' + b.round);
      const cards = shown.rows.filter(r => !/within \d+(%| pts) of the top|^Tie at /.test(r)); // the close-call note
      assert.equal(cards.length, 10, JSON.stringify(shown.rows));
      // The example board's cards all have games to rank; the made-up R4 hints may match none.
      if (b.round === 1) assert.equal(shown.rows.filter(r => r.startsWith('★')).length, 1, JSON.stringify(shown.rows));
    }
    const visible = await win.page.evaluate(ids => ids.filter(id => { const e = document.getElementById(id); return e && e.getClientRects().length > 0; }), OFF);
    assert.deepEqual(visible, []);
    // The live menu's Database item asks for the Database window; live keeps running.
    const before = (await win.posts()).length;
    await win.page.evaluate(() => document.getElementById('liveMore').click());
    assert.ok(await win.page.evaluate(() => document.getElementById('liveDatabase').getClientRects().length > 0));
    await win.page.evaluate(() => document.getElementById('liveDatabase').click());
    assert.deepEqual((await win.posts()).slice(before).filter(p => p.action === 'database'), [{ action: 'database' }]);
    assert.equal(await win.page.evaluate(() => document.getElementById('liveMenu').hidden), true);
    // Ctrl+plus and Ctrl+0: the panel's text size (Ctrl, not ⌘, on Windows).
    await win.page.keyboard.press('Control+Equal');
    assert.equal(await win.page.evaluate(() => document.getElementById('textSize').textContent), '120%');
    await win.page.keyboard.press('Control+0');
    assert.equal(await win.page.evaluate(() => document.getElementById('textSize').textContent), '110%');
    const help = await win.page.evaluate(() => { how(); return document.body.innerText; });
    assert.match(help, /Windows \+ Shift \+ S/);
    assert.doesNotMatch(help, /⌘|this Mac|ladder book|Record picks|My picks/);
    assert.deepEqual(win.errors, []);
  } finally { await browser.close(); }
});

test('the live panel shows what the Mac 1.14.4 panel shows on the same frames', {
  skip: noBrowser || (!havePage && 'needs npm run build-data') || (!haveCommit && 'needs the Mac commit in git') || (!havePython && 'needs python3'),
}, async () => {
  const { macPage, macLadder } = require('./mac-page.js');
  const browser = await launch();
  if (!browser) return;
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-macpage-'));
  const ladder = macLadder({ commit: source.commit });
  try {
    const mac = await openPanel(browser, macPage({ commit: source.commit, dataDir: DATA, out }), { ladder });
    const win = await openPanel(browser, PAGE);
    for (const p of [mac, win]) for (const id of ['viewNeeds', 'viewStats', 'viewWho']) await p.toggle(id);
    for (const b of await testFrames()) {
      await mac.board(b.frames, b.round); await win.board(b.frames, b.round);
      for (const ev of [false, true]) {
        await mac.mode(ev); await win.mode(ev);
        const [A, B] = [await mac.shown(), await win.shown()];
        for (const k of ['round', 'rows', 'rowsHTML', 'strip', 'cash', 'key', 'coverage', 'estNote']) assert.deepEqual(B[k], A[k], k);
        assert.ok(A.title === B.title || A.title.startsWith(B.title + ' · '), A.title + ' | ' + B.title);
        // The Math sheet (needs in both modes, one-step line, accuracy note): same words.
        if (b.round > 1) {
          const [ma, mw] = [await mac.mathSheet(), await win.mathSheet()];
          assert.ok(mw && /Play safe needs \d+%\+/.test(mw) && /Max EV needs \d+%\+/.test(mw), String(mw));
          assert.equal(mw, ma, 'Math sheet R' + b.round + (ev ? ' Max EV' : ' Play safe'));
        }
      }
      const [pm, pw] = [await mac.posts(), await win.posts()];
      assert.deepEqual(pw, pm.filter(p => !['ladder', 'bookMarks'].includes(p.action)));
      if (b.round === 6) assert.ok(pw.some(p => p.action === 'cashTip' && p.title), JSON.stringify(pw));
    }
    assert.deepEqual([mac.errors, win.errors], [[], []]);
  } finally {
    await browser.close();
    fs.rmSync(out, { recursive: true, force: true });
    fs.rmSync(ladder.dir, { recursive: true, force: true });
  }
});
