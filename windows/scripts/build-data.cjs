#!/usr/bin/env node
'use strict';
// Build the Windows app's data and panel page from the Mac 1.14.4 sources, in
// the cloud or on a build machine (never at run time, never on the owner's Mac).
//
//   node scripts/build-data.cjs [--league path/to/league.zip] [--keep]
//   npm run build-data
//
// 1. Extracts the repository at the pinned Mac commit (MAC_PIN) into a temp folder
//    (git archive; the working tree and index are not touched).
// 2. Gets league.zip: --league, LENS_LEAGUE_ZIP, engine/data/league.zip if it is
//    already there, or the v1.14.0 release asset (GITHUB_TOKEN / GH_TOKEN, or gh).
//    Checked by SHA-256.
// 3. Runs the Mac export (python3 -I overlay/export.py) there and checks every
//    output against the Mac 1.14.4 build's SHA-256: the numbers are the Mac's.
// 4. Strips the owner's recorded boards with the Mac share recipe
//    (scripts/strip_data.py: one made-up example board), and checks the result
//    against the Mac 1.14.4 share copy's SHA-256.
// 5. Writes engine/data/ (overlay-data.json, history-index.json, league.zip,
//    era-points.json, SOURCE.json) and builds panel/build/ChalkLens.html, and the
//    Database page panel/build/Chalkboard.html (research.py + strip_database.py).
// 6. Scans everything it wrote for the owner's traces (scripts/check-private.cjs).
// engine/data/ and panel/build/ are gitignored: nothing here is ever committed.
const { execFileSync, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');

const WINDOWS = path.resolve(__dirname, '..');
const REPO = path.resolve(WINDOWS, '..');
const ENGINE_DATA = path.join(WINDOWS, 'engine', 'data');

// The Mac 1.14.4 build 29 (a1c2ffa) on the Mac, Chalk/ChalkLens-1.14.4/build, and
// its share copy (ChalkLens-1.14.4-29-share.zip). Rebuilt byte for byte in the cloud.
// Build 30 (fada535, the cash-out math fixes) and its later commits (de1a6c6,
// f668678) change no export.py input, and their export gives these same files.
const MAC = {
  commit: 'f6686788fb6ac75dcb6b061797a5c2cc9f008869',
  'overlay-data.json': '5447f81d47de10af270e0721c301c35a0b9c68111ca23f8a88ad42deb0c4a8f5',
  'history-index.json': '10d536eff63b7966e40ef154d30da71536f16682ff598598c4d7369c18185121',
  'era-points.json': '1170f7b1465566c160696ea74a4b4d4749dddd6c41a9e4eae98c3d66859d44aa',
  'league.zip': 'eeb2dd30b7cd2d4129b27037dd8d7524d1061a9c85fdd65d807c5267bd926d41',
  shareOverlayData: '2444567db759793ba76d6c932e8b5cf9ee20a9bafdeda7c71c5e15a1913d0e3d',
  // The Database page: research.py's Chalkboard.html after scripts/strip_database.py. The
  // same recipe on the v1.14.2 personal page gives the v1.14.2 share page byte for byte.
  shareDatabase: 'b1bf34b690d28a263087865ca7693751535d5ec2f0f62e4811beca5236f86382',
};
const RELEASE = { owner: 'TheMiniMingg', repo: 'Chalkboard', tag: 'v1.14.0', asset: 'league.zip' };

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const shaFile = file => sha256(fs.readFileSync(file));
const say = (...a) => console.log('build-data:', ...a);
const fail = msg => { console.error('build-data: ' + msg); process.exit(1); };

function pinnedCommit() {
  const pin = fs.readFileSync(path.join(WINDOWS, 'MAC_PIN'), 'utf8').trim();
  if (!MAC.commit.startsWith(pin)) {
    fail(`MAC_PIN is ${pin}, but the expected hashes are for ${MAC.commit.slice(0, 7)}. ` +
      'Rebuild the Mac reference hashes for the new pin before building.');
  }
  const has = spawnSync('git', ['cat-file', '-e', MAC.commit + '^{commit}'], { cwd: REPO });
  if (has.status !== 0) {
    say('fetching', MAC.commit.slice(0, 7));
    execFileSync('git', ['fetch', '--depth=1', 'origin', MAC.commit], { cwd: REPO, stdio: 'inherit' });
  }
  return MAC.commit;
}

// A minimal reader for git archive's tar (ustar with pax headers).
function untar(buffer, dest) {
  let at = 0, longName = null, count = 0;
  const field = (off, len) => buffer.toString('utf8', at + off, at + off + len).replace(/\0.*$/s, '');
  while (at + 512 <= buffer.length) {
    if (buffer.subarray(at, at + 512).every(b => b === 0)) break;
    const size = parseInt(field(124, 12).trim() || '0', 8);
    const type = field(156, 1) || '0';
    let name = field(0, 100);
    const prefix = field(345, 155);
    if (prefix) name = prefix + '/' + name;
    const body = buffer.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'g') continue;
    if (type === 'x') {
      const m = body.toString('utf8').match(/(?:^|\n)\d+ path=([^\n]*)\n/);
      longName = m ? m[1] : null;
      continue;
    }
    if (longName) { name = longName; longName = null; }
    const target = path.resolve(dest, name);
    if (!target.startsWith(path.resolve(dest) + path.sep)) throw new Error('unsafe path in archive: ' + name);
    if (type === '5') fs.mkdirSync(target, { recursive: true });
    else if (type === '0' || type === '7') {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, body);
      count++;
    }
    // symlinks and others: not needed by the export
  }
  return count;
}

function get(url, headers, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'chalk-lens-windows-build', ...headers } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        // The asset host gets no GitHub token.
        const next = new URL(res.headers.location, url);
        const keep = next.host === 'api.github.com' ? headers : { Accept: headers.Accept };
        return resolve(get(next.href, keep, redirects - 1));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => (res.statusCode === 200 ? resolve(Buffer.concat(chunks))
        : reject(new Error(`GET ${new URL(url).host}${new URL(url).pathname}: HTTP ${res.statusCode}`))));
    }).on('error', reject);
  });
}

async function league(args) {
  const given = args.league || process.env.LENS_LEAGUE_ZIP;
  if (given) {
    const buf = fs.readFileSync(given);
    if (sha256(buf) !== MAC['league.zip']) fail(`${given} is not the v1.14.0 league.zip (SHA-256 differs)`);
    return buf;
  }
  const cached = path.join(ENGINE_DATA, 'league.zip');
  if (fs.existsSync(cached) && shaFile(cached) === MAC['league.zip']) return fs.readFileSync(cached);
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  let buf;
  if (token) {
    const api = `https://api.github.com/repos/${RELEASE.owner}/${RELEASE.repo}/releases/tags/${RELEASE.tag}`;
    const auth = { Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28' };
    const release = JSON.parse((await get(api, { ...auth, Accept: 'application/vnd.github+json' })).toString());
    const asset = release.assets.find(a => a.name === RELEASE.asset);
    if (!asset) fail(`release ${RELEASE.tag} has no ${RELEASE.asset}`);
    buf = await get(asset.url, { ...auth, Accept: 'application/octet-stream' });
  } else {
    say(`downloading ${RELEASE.asset} from release ${RELEASE.tag} with gh`);
    const id = execFileSync('gh', ['api', `repos/${RELEASE.owner}/${RELEASE.repo}/releases/tags/${RELEASE.tag}`,
      '--jq', `.assets[] | select(.name=="${RELEASE.asset}") | .id`], { encoding: 'utf8' }).trim();
    buf = execFileSync('gh', ['api', '-H', 'Accept: application/octet-stream',
      `repos/${RELEASE.owner}/${RELEASE.repo}/releases/assets/${id}`], { maxBuffer: 1 << 26 });
  }
  if (sha256(buf) !== MAC['league.zip']) fail('downloaded league.zip has the wrong SHA-256');
  return buf;
}

function python() {
  for (const exe of process.env.PYTHON ? [process.env.PYTHON] : ['python3', 'python']) {
    const r = spawnSync(exe, ['-c', 'import sys; assert sys.version_info >= (3, 9)']);
    if (r.status === 0) return exe;
  }
  fail('needs Python 3.9 or later at build time (set PYTHON to its path)');
}

async function main() {
  const args = { keep: process.argv.includes('--keep') };
  const i = process.argv.indexOf('--league');
  if (i > 0) args.league = process.argv[i + 1];

  const commit = pinnedCommit();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lens-win-data-'));
  try {
    const tar = execFileSync('git', ['archive', '--format=tar', commit], { cwd: REPO, maxBuffer: 1 << 30 });
    say(`extracted ${untar(tar, tmp)} files of ${commit.slice(0, 7)} to a temp folder`);
    const zip = await league(args);
    fs.writeFileSync(path.join(tmp, 'history', 'league.zip'), zip);

    const py = python();
    say('running the Mac export (overlay/export.py)');
    execFileSync(py, ['-I', path.join('overlay', 'export.py')], { cwd: tmp, stdio: 'inherit' });
    const built = path.join(tmp, 'build');
    for (const f of ['overlay-data.json', 'history-index.json', 'era-points.json', 'league.zip']) {
      const got = shaFile(path.join(built, f));
      if (got !== MAC[f]) fail(`${f} differs from the Mac 1.14.4 build (${got.slice(0, 8)} vs ${MAC[f].slice(0, 8)})`);
    }
    say('export identical to the Mac 1.14.4 build (overlay-data, history-index, era-points, league.zip)');

    const stripped = path.join(tmp, 'overlay-data.stripped.json');
    execFileSync(py, ['-I', path.join(__dirname, 'strip_data.py'), path.join(built, 'overlay-data.json'), stripped], { stdio: 'inherit' });
    if (shaFile(stripped) !== MAC.shareOverlayData) fail('stripped overlay-data.json differs from the Mac 1.14.4 share copy');
    say('recorded boards removed: identical to the Mac 1.14.4 share copy');

    fs.mkdirSync(ENGINE_DATA, { recursive: true });
    fs.copyFileSync(stripped, path.join(ENGINE_DATA, 'overlay-data.json'));
    for (const f of ['history-index.json', 'era-points.json', 'league.zip']) fs.copyFileSync(path.join(built, f), path.join(ENGINE_DATA, f));
    const files = {};
    for (const f of ['overlay-data.json', 'history-index.json', 'era-points.json', 'league.zip']) {
      const p = path.join(ENGINE_DATA, f);
      files[f] = { sha256: shaFile(p), bytes: fs.statSync(p).size };
    }
    fs.writeFileSync(path.join(ENGINE_DATA, 'SOURCE.json'), JSON.stringify({
      macCommit: commit, recipe: 'overlay/export.py at the pinned commit, then scripts/strip_data.py (Mac share recipe)',
      files,
    }, null, 2) + '\n');
    say('wrote', path.relative(WINDOWS, ENGINE_DATA));

    const panel = require(path.join(WINDOWS, 'panel', 'build.js'));
    const page = panel.build({ dataDir: ENGINE_DATA });
    say('wrote', path.relative(WINDOWS, page));

    // The Database window's page, as the Mac builds it (research.py imports its
    // neighbours, so the repo copy is on the path; -E -s keep the environment out).
    say('running the Mac database export (research.py)');
    execFileSync(py, ['-E', '-s', 'research.py'], { cwd: tmp, stdio: ['ignore', 'ignore', 'inherit'] });
    const database = path.join(path.dirname(page), 'Chalkboard.html');
    execFileSync(py, ['-I', path.join(__dirname, 'strip_database.py'), path.join(built, 'Chalkboard.html'), database], { stdio: 'inherit' });
    if (shaFile(database) !== MAC.shareDatabase) fail('the friends\' Database page differs from the expected build (' + shaFile(database).slice(0, 8) + ')');
    say('wrote', path.relative(WINDOWS, database), '(Saved rounds and source labels removed)');

    const check = require(path.join(__dirname, 'check-private.cjs'));
    const problems = check.scan([ENGINE_DATA, path.dirname(page)], { traces: check.traces(tmp) });
    if (problems.length) fail('owner traces found:\n' + problems.map(p => '  ' + p).join('\n'));
    say('no owner traces in the data or the page');
  } finally {
    if (args.keep) say('kept', tmp);
    else fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch(e => fail(e.stack || String(e)));
