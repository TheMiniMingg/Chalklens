'use strict';
// BadgeRender.swift's checks on recorded frames (1.14.4, 03cbdc3): clearOfCard
// and cashTips, on overlay/layout.js with the font stand-in. The text boxes are
// the Mac's (mac/badge-cases.json); the marks are the Mac model's for them
// (fixtures/badge-marks.json). Each frame is checked as the Mac sees it and
// cropped under the window title, as a Windows mirror crop gives it.
// Real fonts: the render check (README.md, "Render check").
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../../overlay/layout');
const P = require('../../overlay/present');
const M = require('../../shared/mark');
const { tipSpotOf } = require('../../overlay/tipspot');
const { measure } = require('./fake-measure');
const frames = require('./mac/badge-cases.json');
const scored = require('./fixtures/badge-marks.json').cases;

const SIZES = [[200, 378], [288, 545], [320, 606], [390, 738], [576, 1090]];
// BadgeRender.swift cashTips at fada535 (build 30): the quiet "Under the need" too.
const TIPS = [['Cash out $6.25', 'Best 47% · needs 62%+'], ['Cash out $250', 'Best 22% · needs 70%+'], ['Under the need', 'Best 59% · needs 62%+']];
const NUMBER = /^[0-9]{1,2}(?:[.,][0-9])?(?: ?pts?)?$/;

// CGRect.intersects: overlapping area, touching edges don't count.
const meets = (a, b) => a.w > 0 && a.h > 0 && b.w > 0 && b.h > 0 &&
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const holds = (a, b) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
const px = (r, W, H) => ({ x: r.x * W, y: r.y * H, w: r.w * W, h: r.h * H });

// The same frame cropped to the phone screen: everything above `cut` goes.
function crop(boxes, marks, cut) {
  const y = v => (v - cut) / (1 - cut), h = v => v / (1 - cut);
  return {
    boxes: boxes.filter(b => b.y >= cut).map(b => ({ ...b, y: y(b.y), h: h(b.h) })),
    marks: marks.map(m => ({ ...m, y: y(m.y), height: h(m.height), top: m.top == null ? m.top : y(m.top), bottom: m.bottom == null ? m.bottom : y(m.bottom) })),
  };
}
function variants() {
  const out = [];
  for (const frame of frames) {
    const s = scored.find(c => c.name === frame.name);
    for (const kind of ['plain', 'typical']) {
      out.push({ name: `${frame.name} ${kind}`, boxes: frame.boxes, marks: s[kind], badges: frame.badges, sizes: SIZES });
      const cut = crop(frame.boxes, s[kind], 0.045);
      out.push({ name: `${frame.name} ${kind} cropped`, ...cut, badges: frame.badges, sizes: SIZES.map(([w, h]) => [w, Math.round(h * 0.955)]) });
    }
  }
  return out;
}

test('the Mac model gives each recorded frame its badges, with Typical on its round', () => {
  assert.equal(scored.length, frames.length);
  for (const frame of frames) {
    const s = scored.find(c => c.name === frame.name);
    assert.equal(s.plain.length, frame.badges, frame.name);
    assert.equal(s.typical.length, frame.badges, frame.name);
    assert.ok(s.plain.every(m => m.typical === undefined));
    assert.ok(s.typical.some(m => Number.isFinite(m.typical)), frame.name);
    for (const m of s.typical) assert.equal(require('../../shared/contracts').mark(m), null);
  }
});

test('clearOfCard: no badge covers a name, hint or other text, at 5 sizes, whole or cropped', () => {
  let badges = 0, closest = Infinity, stars = 0;
  for (const v of variants()) {
    const best = M.best(v.marks.map(M.rank));
    const scene = P.scene({ marks: v.marks, best });
    assert.equal(scene.badges.length, v.badges, v.name);
    for (const [W, H] of v.sizes) {
      for (const [i, b] of scene.badges.entries()) {
        const m = v.marks[i];
        assert.ok(m.top != null && m.bottom != null, v.name);
        const found = L.badgeRect(b, W, H, measure);
        assert.ok(found, `${v.name} ${W} ${m.card.name} not drawn`);
        assert.ok(found.layout.height <= (m.bottom - m.top) * H - 2 + 1e-9 && found.layout.height <= 24, `${v.name} ${W} height`);
        for (const box of v.boxes) {
          const r = px(box, W, H);
          assert.ok(!meets(r, found.rect), `${v.name} ${W}x${H} ${m.card.name} covers ${box.t}`);
          if (r.x < found.rect.x + found.rect.w && r.x + r.w > found.rect.x) {
            closest = Math.min(closest, Math.max(found.rect.y - (r.y + r.h), r.y - (found.rect.y + found.rect.h)));
          }
        }
        if (b.star) stars++;
        badges++;
        // Without the gap it is still one line, on the line of the years.
        const old = L.badgeRect({ ...b, top: null }, W, H, measure);
        assert.ok(Math.abs(old.rect.y + old.rect.h / 2 - m.y * H) <= 0.5 && old.rect.h <= 24, `${v.name} ${W} no-gap badge`);
      }
    }
  }
  assert.equal(badges, frames.reduce((n, f) => n + f.badges, 0) * 4 * SIZES.length);
  assert.ok(closest >= 0);
  console.log(`${badges} badges (${stars} ★) on ${frames.length} frames x plain/Typical x whole/cropped at 5 sizes cover no text; closest ${closest.toFixed(1)} pt`);
});

test('cashTips: the tip hides the whole next payout and nothing else, off the pick slot and the badges, 9 pt+', () => {
  const forms = {};
  for (const v of variants()) {
    const found = tipSpotOf(v.boxes);
    assert.ok(found, `no tip spot on ${v.name}`);
    const make = v.boxes.find(b => b.t.toLowerCase().startsWith('make '));
    const number = v.boxes.find(b => NUMBER.test(b.t) && Math.abs(b.y - make.y - 0.035) < 0.02);
    assert.ok(make && number, v.name);
    const best = M.best(v.marks.map(M.rank));
    for (const [W, H] of v.sizes) {
      const area = px(found.area, W, H), cover = px(found.cover, W, H);
      const slot = { x: px(make, W, H).x + px(make, W, H).w / 2 - number.h * H / 2, y: number.y * H, w: number.h * H, h: number.h * H };
      for (const [title, detail] of TIPS) {
        const quiet = title === 'Under the need';
        const tip = { title, detail, round: 8, line: v.marks[0].line, quiet };
        const scene = P.scene({ marks: v.marks, best, tip, spot: found });
        assert.deepEqual(scene.tip, { title, detail, quiet });
        const layout = L.tipLayout(scene.tip, scene.spot, W, H, measure);
        assert.ok(layout, `${v.name} ${W} no room`);
        const r = layout.rect, words = layout.lines.map(l => l.text), fonts = layout.lines.map(l => l.font.size);
        assert.ok(fonts.every(f => f >= 9) && holds({ x: 0, y: 0, w: W, h: H }, r), `${v.name} ${W}`);
        assert.ok(String(words) === String([title, detail]) || String(words) === String([title]) || words.join(' ') === title, String(words));
        assert.ok(r.x >= area.x - 1 && r.x + r.w <= area.x + area.w + 1 && r.y >= area.y - 1 && r.y + r.h <= area.y + area.h + 1, `${v.name} ${W} tip off its spot`);
        assert.ok(holds(r, cover), `${v.name} ${W} tip leaves part of the next payout showing`);
        assert.ok(!meets(r, slot), `${v.name} ${W} tip covers the pick slot`);
        for (const box of v.boxes) {
          const b = px(box, W, H);
          if (!meets(b, cover)) assert.ok(!meets(b, r), `${v.name} ${W} tip covers ${box.t}`);
        }
        for (const b of scene.badges) {
          const at = L.badgeRect(b, W, H, measure);
          if (at) assert.ok(!meets(at.rect, r), `${v.name} ${W} tip covers a badge`);
        }
        const form = words.length === 2 && words[1] === detail ? 'two lines' : words.length === 1 ? 'title only' : 'title on two lines';
        const key = `${W} pt ${form} ${Math.floor(fonts[0])} pt+`;
        forms[key] = (forms[key] || 0) + 1;
      }
    }
  }
  console.log('Tip forms: ' + Object.entries(forms).sort().map(([k, n]) => `${k} ${n}`).join(', '));
});
