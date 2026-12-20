'use strict';
// Drive a built panel page (Mac or Windows) in headless Chrome the way the
// host does, and read back what the live panel shows. Used by the panel tests
// and by parity-panel.js. Needs Playwright (cloud checks); tests skip without it.
//   const page = await openPanel(browser, file);
//   await page.board(frames, round);   // frames: [{marks, archive}] as engine.score returns them
//   const shown = await page.shown();
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function playwright() {
  for (const name of ['playwright', 'playwright-core']) {
    try { return require(name); } catch {}
  }
  for (const dir of [process.env.PLAYWRIGHT_DIR, '/opt/node-tools/node_modules/playwright'].filter(Boolean)) {
    try { return require(dir); } catch {}
  }
  return null;
}

// scrollbars: draw scroll bars that take room, as on Windows (headless hides them).
async function launch({ scrollbars = false } = {}) {
  const pw = playwright();
  if (!pw) return null;
  const options = { headless: true, ...(scrollbars ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {}) };
  if (process.env.CHROME || require('node:fs').existsSync('/usr/bin/google-chrome')) {
    options.executablePath = process.env.CHROME || '/usr/bin/google-chrome';
  }
  try { return await pw.chromium.launch(options); } catch { return null; }
}

// Records every message the page posts, as the Mac WebKit handler and the
// Windows preload receive them (JSON copies).
const BRIDGE = `(() => {
  window.__posts = [];
  const lens = { postMessage(body) { window.__posts.push(JSON.parse(JSON.stringify(body))); } };
  Object.defineProperty(window, 'webkit', { value: { messageHandlers: { lens } } });
  window.lensBridge = lens;
})();`;

// What the live list shows, read from the page.
function readShown() {
  const $ = id => document.getElementById(id);
  const text = el => (el && !el.hidden ? el.innerText.replace(/\s+/g, ' ').trim() : null);
  const html = el => (el ? el.innerHTML.replace(/\s+/g, ' ').trim() : null);
  const scenario = $('liveScenario');
  let strip = null;
  if (scenario && !scenario.hidden) {
    const copy = scenario.cloneNode(true);
    for (const off of copy.querySelectorAll('#liveReal')) off.remove(); // the ladder book's table (Mac only)
    document.body.appendChild(copy); copy.hidden = false;
    strip = copy.innerText.replace(/\s+/g, ' ').trim();
    copy.remove();
  }
  return {
    round: text($('liveMove')), title: text($('liveTitle')),
    rows: [...$('liveRows').children].map(r => r.innerText.replace(/\s+/g, ' ').trim()),
    rowsHTML: html($('liveRows')), strip, cash: text($('liveCash')), key: text($('liveKey')),
    coverage: text($('liveCoverage')), estNote: text($('estNote')),
  };
}

// ladder: for the Mac page, an async (value) => reply that answers book.js the
// way the Mac host does (mac-page.js macLadder runs the Mac's own helper).
// bypassCSP: only for checks that add a style (the page's CSP allows no outside fonts).
async function openPanel(browser, file, { width = 334, height = 900, ladder = null, bypassCSP = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, bypassCSP });
  await context.addInitScript(BRIDGE);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.message || e)));
  await page.goto(pathToFileURL(path.resolve(file)).href);
  await page.waitForFunction(() => typeof window.liveFrame === 'function');
  // The Windows shell's start (app/main.js): configureLens, restorePanel, readerReady.
  await page.evaluate(() => {
    window.configureLens('1.14.4', true, true);
    window.restorePanel(null, false);
    window.readerReady(true);
    window.choosingWindow();
    window.overlayStatus('Connected · Waiting for cards');
  });
  const frame = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  let served = 0; // posts already looked at for ladder questions
  async function serve() {
    if (!ladder) return;
    for (;;) {
      const asks = await page.evaluate(from => window.__posts.slice(from), served);
      served += asks.length;
      const questions = asks.filter(p => p.action === 'ladder');
      if (!questions.length) return;
      for (const q of questions) {
        const reply = await ladder(q.value);
        await page.evaluate(([id, reply]) => window.ladderReply(id, reply), [q.token, reply]);
      }
    }
  }
  await serve();
  const api = {
    page, errors,
    // One board as a scroll of frames, then the last frame again until the
    // panel's 3-frame settle has passed (the cash-out tip waits for it).
    async board(frames, round, { settle = 3 } = {}) {
      await page.evaluate(() => window.liveFrame([], 0, true));
      await serve();
      const start = await page.evaluate(() => window.__posts.length);
      const terms = { picks: [round === 1 ? 2 : 1] };
      const last = frames[frames.length - 1];
      for (const f of [...frames, ...Array(settle).fill(last)]) {
        await page.evaluate(([f, round, terms]) => {
          if (f.archive && f.archive.length) window.lensArchive(f.archive);
          window.liveFrame(f.marks, round, false, terms);
        }, [f, round, terms]);
        await serve();
      }
      await frame();
      await serve();
      this.since = start;
    },
    shown: () => page.evaluate(readShown),
    since: 0,
    // What the page posted since this board started (ladder questions left out).
    posts() { return page.evaluate(from => window.__posts.slice(from).filter(p => p.action !== 'ladder'), this.since); },
    // A switch above the list (viewNeeds, viewStats, viewWho) or the Est box.
    async toggle(id) { await page.evaluate(id => document.getElementById(id).click(), id); await frame(); await serve(); },
    async mode(ev) {
      await page.evaluate(ev => { const r = document.getElementById(ev ? 'tipEV' : 'tipSafe'); r.click(); }, ev);
      await frame(); await serve();
    },
    // The live Math sheet ("Math and limits" under Needs): its text, then closed.
    async mathSheet() {
      const text = await page.evaluate(() => {
        const b = document.getElementById('liveMath');
        if (!b || !b.onclick || b.getClientRects().length === 0) return null;
        b.click();
        const sheet = document.querySelector('dialog[open]');
        const t = sheet ? sheet.innerText : null;
        sheet?.close();
        return t;
      });
      await frame();
      return text;
    },
    close: () => context.close(),
  };
  return api;
}

module.exports = { launch, openPanel, playwright };
