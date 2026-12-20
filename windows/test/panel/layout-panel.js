'use strict';
// Layout check of the live panel at Windows sizes, against the Mac page at the
// Mac sizes. Windows draws the window frame inside the BrowserWindow width
// (about 8 px a side) and a 17 px scroll bar beside the cards, where macOS
// lays its scroll bar over them, and it uses Segoe UI. Here Segoe UI is stood
// in for by Selawik (Microsoft's metric-compatible open font, FONTS dir with
// @fontsource/selawik's woff2 files), on both pages.
//
// For each board, width and text size it lists text that runs past its box's
// right edge or is cut short (ellipsis or hidden overflow) in the live list.
//
// usage: FONTS=<dir> MARKS=<cache.json> node layout-panel.js MAC_COMMIT [OUT_DIR]
//   env BOARDS=<n> boards to sample (default 40), SHOTS=1 saves screenshots.
const fs = require('node:fs');
const path = require('node:path');
const { launch, openPanel } = require('./live-page.js');
const { macPage, macLadder } = require('./mac-page.js');

const WINDOWS = path.resolve(__dirname, '../..');
const DATA = path.join(WINDOWS, 'engine', 'data');
const [commit, outDir = ''] = process.argv.slice(2);
const SIZES = [0.85, 0.92, 1, 1.1, 1.2, 1.3, 1.4];
// [label, page, viewport width, scroll bar]: Windows content = window width - 16.
// env SETUPS (JSON) replaces the list.
const SETUPS = process.env.SETUPS ? JSON.parse(process.env.SETUPS) : [
  ['mac 356', 'mac', 356, 0], ['mac 334', 'mac', 334, 0],
  ['win 356', 'win', 340, 17], ['win 334', 'win', 318, 17],
];

function fontCSS(dir) {
  const face = (file, weight) => `@font-face{font-family:"Segoe UI";font-weight:${weight};src:url(data:font/woff2;base64,${
    fs.readFileSync(path.join(dir, file)).toString('base64')}) format("woff2")}`;
  return [face('selawik-latin-300-normal.woff2', 300), face('selawik-latin-400-normal.woff2', 400),
    face('selawik-latin-600-normal.woff2', 600), face('selawik-latin-700-normal.woff2', 700)].join('\n');
}

// Boards with the most to show: every round, fired tips, close calls, long names.
function sample(all, n) {
  const score = b => {
    const marks = b.frames.flatMap(f => f.marks);
    const longest = Math.max(...marks.map(m => m.card.name.length));
    return b.round * 2 + longest / 4 + (marks.some(m => m.card.ppg == null) ? 3 : 0);
  };
  const byRound = {};
  for (const b of all) (byRound[b.round] = byRound[b.round] || []).push(b);
  const picked = [];
  for (const r of Object.keys(byRound)) picked.push(...byRound[r].sort((a, b) => score(b) - score(a)).slice(0, Math.ceil(n / 8)));
  return picked.slice(0, n);
}

function measure() {
  const out = [];
  const list = document.getElementById('liveList');
  const clipping = el => { const s = getComputedStyle(el); return /(hidden|clip|auto|scroll)/.test(s.overflowX) ? el : null; };
  for (const el of list.querySelectorAll('*')) {
    if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue; // not shown
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    let box = el.parentElement;
    while (box && box !== document.body && !clipping(box)) box = box.parentElement;
    // #liveBody is zoomed by the text size: its client box is in its own pixels.
    const edge = box ? (b => b.left + (box.clientLeft + box.clientWidth) * (box.offsetWidth ? b.width / box.offsetWidth : 1))(box.getBoundingClientRect())
      : document.documentElement.clientWidth;
    const name = (el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''));
    const text = el.textContent.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (r.right > edge + 0.5) out.push({ kind: 'past edge', name, text, by: Math.round(r.right - edge) });
    const s = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 1 && (s.textOverflow === 'ellipsis' || /(hidden|clip)/.test(s.overflowX))) {
      out.push({ kind: 'cut', name, text, by: el.scrollWidth - el.clientWidth });
    }
  }
  return out;
}

(async () => {
  if (!process.env.FONTS || !process.env.MARKS) throw new Error('FONTS and MARKS are needed');
  const boards = sample(JSON.parse(fs.readFileSync(process.env.MARKS, 'utf8')), Number(process.env.BOARDS) || 40);
  const css = fontCSS(process.env.FONTS);
  const browser = await launch({ scrollbars: true });
  if (!browser) throw new Error('Playwright with Chrome is needed');
  const macFile = macPage({ commit, dataDir: DATA });
  const result = {};
  for (const [label, which, width, bar] of SETUPS) {
    const panel = await openPanel(browser, which === 'mac' ? macFile : path.join(WINDOWS, 'panel', 'build', 'ChalkLens.html'),
      { width, height: 730, bypassCSP: true, ladder: which === 'mac' ? macLadder({ commit }) : null });
    await panel.page.addStyleTag({ content: css + `\n#liveBody::-webkit-scrollbar{width:${bar}px;background:#222}#liveBody::-webkit-scrollbar-thumb{background:#555}` });
    await panel.page.evaluate(() => document.fonts.ready);
    for (const id of ['viewNeeds', 'viewStats', 'viewWho']) await panel.toggle(id);
    const issues = {};
    for (const b of boards) {
      await panel.board(b.frames, b.round);
      for (const size of SIZES) {
        await panel.page.evaluate(size => { document.documentElement.style.setProperty('--text', String(size)); }, size);
        await panel.page.evaluate(() => new Promise(d => requestAnimationFrame(() => requestAnimationFrame(d))));
        for (const i of await panel.page.evaluate(measure)) {
          const key = `${Math.round(size * 100)}% ${i.kind} ${i.name}`;
          const e = issues[key] || (issues[key] = { count: 0, max: 0, example: i.text });
          e.count++; e.max = Math.max(e.max, i.by);
        }
        if (process.env.SHOTS && outDir && b === boards.find(x => x.round >= 4) && [1, 1.1, 1.4].includes(size)) {
          fs.mkdirSync(outDir, { recursive: true });
          await panel.page.screenshot({ path: path.join(outDir, `${label.replace(' ', '-')}-${Math.round(size * 100)}.png`) });
        }
      }
    }
    await panel.page.evaluate(() => document.documentElement.style.setProperty('--text', '1.1'));
    result[label] = issues;
    await panel.close();
  }
  await browser.close();
  console.log(JSON.stringify({ boards: boards.length, sizes: SIZES, result }, null, 1));
  if (outDir) fs.mkdirSync(outDir, { recursive: true });
  if (outDir) fs.writeFileSync(path.join(outDir, 'layout.json'), JSON.stringify({ boards: boards.length, result }, null, 1));
})().catch(error => { console.error(error); process.exit(2); });
