'use strict';
// draw.js under node with a recording 2D context: the tip box colours. The
// quiet "Under the need" tip is a grey box with soft text (Mac Overlay.swift
// quietFill/quietEdge at f668678, tipSoft/tipDim at fada535); a cash-out tip
// keeps the brown box and the amber title.
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../../overlay/draw');
const P = require('../../overlay/present');
const { measure } = require('./fake-measure');

function recorder() {
  const log = [];
  const state = {};
  const ctx = new Proxy(state, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'measureText') return () => ({ width: 10, actualBoundingBoxAscent: 7 });
      return (...args) => log.push({ op: k, fill: t.fillStyle, stroke: t.strokeStyle, args });
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  return { ctx, log };
}

const card = (pid) => ({ name: 'Player', pace: 'Med', defense: 'Avg', minutes: 'Med', era: 2015, pid, ppg: null });
const mark = (over, n, i) => ({ card: card(i), reason: null, left: 0.05 + 0.5 * i, right: 0.45 + 0.5 * i, y: 0.6, height: 0.02,
  rate: over / n, line: 18.5, over, n });
const marks = [mark(9, 12, 0), mark(5, 10, 1)];
const spot = { area: { x: 0.6, y: 0.23, w: 0.39, h: 0.1 }, cover: { x: 0.73, y: 0.24, w: 0.21, h: 0.07 } };
const W = 400, H = 756;

function drawTip(tip) {
  const scene = P.scene({ marks, tip: { round: 3, line: 18.5, ...tip }, spot });
  const { ctx, log } = recorder();
  const placed = D.drawScene(ctx, scene, W, H, { measure });
  assert.ok(placed.tip, 'the tip is placed');
  // The box: the first fill and stroke after the badges, at the tip's rectangle.
  const fills = log.filter(e => e.op === 'fill').map(e => e.fill);
  const strokes = log.filter(e => e.op === 'stroke').map(e => e.stroke);
  return { placed, fills, strokes };
}

test('a cash-out tip: brown box, amber title, soft detail', () => {
  const { placed, fills, strokes } = drawTip({ title: 'Cash out $6.25', detail: 'Best 47% · needs 61%+' });
  assert.equal(placed.tip.quiet, false);
  assert.equal(placed.tip.fill, '#30281f');
  assert.equal(placed.tip.edge, '#604b32');
  assert.equal(fills.at(-1), '#30281f');
  assert.equal(strokes.at(-1), '#604b32');
  assert.deepEqual(placed.tip.lines.map(l => l.color), ['#ffbf73', '#e9dccb'].slice(0, placed.tip.lines.length));
});

test('the quiet tip: grey box (#24272a, edge #4a5056), soft title, dim detail', () => {
  const { placed, fills, strokes } = drawTip({ title: 'Under the need', detail: 'Best 59% · needs 62%+', quiet: true });
  assert.equal(placed.tip.quiet, true);
  assert.equal(placed.tip.fill, '#24272a');
  assert.equal(placed.tip.edge, '#4a5056');
  assert.equal(fills.at(-1), '#24272a');
  assert.equal(strokes.at(-1), '#4a5056');
  for (const l of placed.tip.lines) assert.equal(l.color, l.role === 'title' ? '#e9dccb' : '#b8ad9f');
  assert.ok(!fills.includes('#30281f') && !strokes.includes('#604b32'), 'no cash-out brown');
});
