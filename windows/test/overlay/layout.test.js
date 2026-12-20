'use strict';
// Badge and tip geometry: the Mac BadgeRender.swift layout preconditions
// (03cbdc3) on overlay/layout.js, with a stand-in for the fonts.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../../overlay/layout');
const P = require('../../overlay/present');
const { measure } = require('./fake-measure');

const card = { name: 'Player', pace: 'Med', defense: 'Avg', minutes: 'Med', era: 2015, pid: 1, ppg: null };
const ratios = [[3, 4], [4, 5], [15, 20], [99, 100], [123, 456], [12, 12], [0, 112], [0, 0], [0, 1], [1, 1], [2, 3], [1, 4], [345, 399], [499, 499], [499, 500], [0, 500]];

test('Swift strides: from the size down to 9 by 0.5', () => {
  assert.deepEqual(L.down(10, 9), [10, 9.5, 9]);
  assert.deepEqual(L.down(13.25, 9).slice(-2), [9.75, 9.25]);
  assert.deepEqual(L.down(20, 13).length, 15);
  assert.equal(L.roundAway(2.5), 3);
  assert.equal(L.roundAway(-2.5), -3);
  assert.deepEqual(L.integral({ x: 1.2, y: 2.7, w: 3, h: 1 }), { x: 1, y: 2, w: 4, h: 2 });
});

test('every badge layout is one line inside its space, 9 pt or more, with or without the ★', () => {
  let checks = 0;
  for (let width = 32; width <= 96; width++) {
    for (const pt of [10, 13.25, 18]) {
      for (const [over, n] of ratios) {
        const m = { card, reason: n === 0 ? '0 matches' : null, left: 0, right: 1, y: 0.5, height: 0.05, rate: n === 0 ? null : over / n, line: 15.5, over, n };
        const word = P.value(m), fraction = `${over}/${n}`;
        for (const room of [Infinity, 15.9, 10.4]) {
          const layout = L.badgeLayout(word, { space: width, size: pt, room }, measure);
          assert.ok(layout, `${word} at ${width}`);
          assert.ok(layout.width <= width && layout.height <= Math.min(24, room), `${word} ${width} ${room}`);
          if (n === 0) assert.ok(['0 games', '—'].includes(layout.value));
          else if (n < 5 || over === 0 || over === n) assert.ok([fraction, '—'].includes(layout.value));
          else assert.ok([(100 * over / n).toFixed(1) + '%', '—'].includes(layout.value));
          const text = measure(layout.value, layout.font);
          assert.ok(text.width <= layout.width - 3);
          // Clear of a 2.5 pt outline at the recorded window size and above.
          if (width >= 49) assert.ok(text.width + 5 <= layout.width);
          assert.ok(layout.font.size >= 9 && text.capHeight <= layout.height - 3);
          assert.equal(layout.star, false);
          // The ★ never changes the value, its size or the height; without room it is dropped.
          for (const ringPad of [0, 4]) {
            const starred = L.badgeLayout(word, { space: width, size: pt, room, star: true, ringPad }, measure);
            assert.equal(starred.value, layout.value);
            assert.equal(starred.font.size, layout.font.size);
            assert.equal(starred.font.stretch, layout.font.stretch);
            assert.ok(starred.width <= width && starred.height === layout.height);
            if (starred.star) assert.ok(text.width + starred.glyph + 2 <= starred.width - 3);
            // With the orange ring of a less-sure ★, at least 3.5 points a side.
            if (starred.star && ringPad) assert.ok(text.width + starred.glyph + 2 + 7 <= starred.width, `ring ${word} at ${width}`);
            if (width >= 90 && pt <= 13.25 && room === Infinity) assert.ok(starred.star, `room for the star at ${width}`);
          }
          checks++;
        }
        assert.equal(L.badgeLayout(word, { space: 31, size: pt }, measure), null);
      }
    }
  }
  assert.ok(checks > 9000);
});

test('badgeRect: right edge on the card anchor, centred in the name-to-hints gap, inside the window', () => {
  const b = { key: '1/2015', left: 0.25, right: 0.455, y: 0.5, height: 0.018, top: 0.48, bottom: 0.53, value: '64%', star: false, ringPad: 0 };
  const W = 576, H = 1090;
  const { rect, layout } = L.badgeRect(b, W, H, measure);
  assert.equal(rect.x + rect.w, 0.455 * W);
  assert.ok(Math.abs(rect.y + rect.h / 2 - (0.48 + 0.53) / 2 * H) <= 0.5);
  assert.ok(rect.h <= (0.53 - 0.48) * H - 2);
  assert.equal(layout.font.size, Math.min(18, Math.max(10, 0.018 * H * 1.08)));
  // Without the gap: on the line of the years.
  const plain = L.badgeRect({ ...b, top: null, bottom: null }, W, H, measure);
  assert.ok(Math.abs(plain.rect.y + plain.rect.h / 2 - 0.5 * H) <= 0.5);
  // Outside the window: not drawn.
  assert.equal(L.badgeRect({ ...b, y: 0.999, top: null, bottom: null }, W, H, measure), null);
  assert.equal(L.badgeRect({ ...b, left: 0.4 }, W, H, measure), null); // 32 pt space needed
});

const spot = { area: { x: 0.598, y: 0.23, w: 0.392, h: 0.097 }, cover: { x: 0.729, y: 0.24, w: 0.212, h: 0.074 } };
const tips = [['Cash out $6.25', 'Best 47% · needs 61%+'], ['Cash out $250', 'Best 22% · needs 70%+']];

test('tipLayout (fada535): the title on two lines at a bigger size wins over one line at a smaller one', () => {
  // A spot too narrow for "Cash out $250" on one line at 19 pt but tall enough
  // for two: the Mac now takes two 19 pt lines (before: one line at 13 pt).
  const W = 390, H = 738;
  const tall = { area: { x: 0.6, y: 0.2, w: 0.3, h: 0.14 }, cover: { x: 0.65, y: 0.22, w: 0.2, h: 0.06 } };
  const t = L.tipLayout({ title: 'Cash out $250', detail: 'Best 22% · needs 70%+' }, tall, W, H, measure);
  const areaW = 0.3 * W;
  const one = size => measure('Cash out $250', { size, weight: 700 }).width + 14 <= areaW;
  const twoAt = t.lines.length === 2 && t.lines[1].role === 'title' ? t.lines[0].font.size : null;
  assert.ok(twoAt, t.lines.map(l => l.text).join('|'));
  assert.ok(!one(twoAt), 'one line would have fitted at the same size');
  assert.ok(twoAt > 13, `two lines at ${twoAt} pt`);
  // The old order (all one-line sizes first) would have chosen one line.
  assert.ok(L.down(20, 13).some(one));
});

test('tipLayout: over the next payout, as big as fits, hiding all of it, inside its area', () => {
  const forms = {};
  for (const [W, H] of [[200, 378], [288, 545], [320, 606], [390, 738], [576, 1090]]) {
    const area = { x: spot.area.x * W, y: spot.area.y * H, w: spot.area.w * W, h: spot.area.h * H };
    const cover = { x: spot.cover.x * W, y: spot.cover.y * H, w: spot.cover.w * W, h: spot.cover.h * H };
    for (const [title, detail] of tips) {
      const t = L.tipLayout({ title, detail }, spot, W, H, measure);
      assert.ok(t, `room at ${W}`);
      const words = t.lines.map(l => l.text);
      assert.ok(t.lines.every(l => l.font.size >= 9));
      assert.ok(words.join('|') === title + '|' + detail || words.join('|') === title || words.join(' ') === title, words.join('|'));
      // Rounded out to whole points: an edge can pass the area by under 1 pt.
      assert.ok(t.rect.x >= area.x - 1 && t.rect.x + t.rect.w <= area.x + area.w + 1, `${W} x`);
      assert.ok(t.rect.y >= area.y - 1 && t.rect.y + t.rect.h <= area.y + area.h + 1, `${W} y`);
      assert.ok(t.rect.x <= cover.x && t.rect.y <= cover.y && t.rect.x + t.rect.w >= cover.x + cover.w && t.rect.y + t.rect.h >= cover.y + cover.h, `${W} leaves the payout showing`);
      assert.ok(t.rect.x >= 0 && t.rect.y >= 0 && t.rect.x + t.rect.w <= W && t.rect.y + t.rect.h <= H);
      const form = words.length === 2 && words[1] === detail ? 'two lines' : words.length === 1 ? 'title only' : 'title on two lines';
      forms[`${W} ${form}`] = t.lines[0].font.size;
      // Biggest first: at 576 wide the title is 13 pt or more.
      if (W === 576) assert.ok(t.lines[0].font.size >= 13);
    }
  }
  assert.ok(Object.keys(forms).length >= 5);
});

test('tipLayout without a spot: one 13 pt line on the top edge, title alone when the detail does not fit', () => {
  const tip = { title: 'Cash out $6.25', detail: 'Best 47% · needs 61%+' };
  const wide = L.tipLayout(tip, null, 576, 1090, measure);
  assert.deepEqual(wide.lines.map(l => [l.text, l.font.size]), [['Cash out $6.25 · Best 47% · needs 61%+', 13]]);
  assert.equal(wide.rect.y, 4);
  assert.ok(wide.rect.h >= 24);
  const narrow = L.tipLayout(tip, null, 150, 300, measure);
  assert.deepEqual(narrow.lines.map(l => l.text), ['Cash out $6.25']);
  assert.equal(L.tipLayout(tip, null, 60, 100, measure), null);
  // A spot too small for any try falls back to the top edge too.
  const tiny = { area: { x: 0.6, y: 0.23, w: 0.05, h: 0.01 }, cover: { x: 0.61, y: 0.235, w: 0.02, h: 0.005 } };
  assert.equal(L.tipLayout(tip, tiny, 576, 1090, measure).rect.y, 4);
});

test('hint pill: 11 pt, centred on the top edge, only when it fits', () => {
  const h = L.hintLayout('Waiting for cards', 576, 1090, measure);
  assert.equal(h.rect.y, 4);
  assert.equal(h.rect.h, 21);
  assert.ok(Math.abs(h.rect.x + h.rect.w / 2 - 288) <= 1);
  assert.equal(L.hintLayout('Waiting for cards', 50, 100, measure), null);
});
