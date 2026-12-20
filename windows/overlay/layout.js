'use strict';
// Badge, tip and hint geometry. A port of BadgeLayout.make, BadgeView.badge,
// BadgeView.tipLayout and the hint pill in Mac overlay/Overlay.swift (1.14.4,
// 03cbdc3). Runs in the overlay window, where text can be measured, and under
// node --test with a fake measure. No DOM here.
//
// measure(text, font) -> {width, height, ascent, capHeight}: the line box
// width and height (ascent + descent), the ascent above the baseline and the
// cap height. font = {size, weight, stretch?}. Mac points are Windows DIPs.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ChalkOverlayLayout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Swift rounded(): halves away from zero.
  const roundAway = v => (v < 0 ? -Math.round(-v) : Math.round(v));
  const BOLD = 700, MEDIUM = 500;

  // stride(from: start, through: end, by: -0.5), computed as Swift does.
  function down(start, end) {
    const out = [];
    for (let i = 0; start - i * 0.5 >= end; i++) out.push(start - i * 0.5);
    return out;
  }

  // BadgeLayout.make without SOLVED. One line: the value, with a "★" before it
  // on the board's best card when it fits at that size (no room, no glyph; the
  // yellow fill still shows it). ringPad: 4 on a less-sure ★ (its orange ring).
  function badgeLayout(value, { space, size, room = Infinity, star = false, ringPad = 0 }, measure) {
    if (!(space >= 32)) return null;
    function fit(words) {
      const sizes = down(size, 9).concat([9]);
      const fonts = sizes.map(s => [{ size: s, weight: BOLD }, 8])
        .concat([[{ size: 9, weight: BOLD, stretch: 'condensed' }, 4], [{ size: 9, weight: BOLD, stretch: 'extra-condensed' }, 3]]);
      for (const [font, edges] of fonts) {
        if (!(font.size === 9 || measure('H', font).capHeight + 5 <= room)) continue;
        const text = measure(words, font);
        const w = Math.ceil(text.width);
        const height = Math.floor(Math.min(Math.ceil(text.height) + 3, Math.max(10, room)));
        if (star) {
          const glyph = Math.ceil(measure('★', font).width);
          if (w + glyph + 2 + edges + ringPad <= space) {
            return { value: words, font, star: true, glyph, width: Math.min(space, w + glyph + 2 + 10 + ringPad), height };
          }
        }
        if (w + edges <= space) return { value: words, font, star: false, glyph: 0, width: Math.min(space, w + 10), height };
      }
      return null;
    }
    return fit(value) || fit('—');
  }

  // BadgeView.badge: beside the years, inside the gap from the name to the
  // first hint row; on the line of the years when the frame does not give that
  // gap. b = a scene badge (normalized), W x H = the overlay window in DIPs.
  function badgeRect(b, W, H, measure) {
    const space = b.right * W - b.left * W;
    const size = Math.min(18, Math.max(10, b.height * H * 1.08));
    let middle = b.y * H, room = Infinity;
    if (b.top !== null && b.bottom !== null && b.bottom > b.top) {
      middle = (b.top + b.bottom) / 2 * H;
      room = (b.bottom - b.top) * H - 2;
    }
    const layout = badgeLayout(b.value, { space, size, room, star: b.star, ringPad: b.ringPad }, measure);
    if (!layout) return null;
    const rect = { x: b.right * W - layout.width, y: roundAway(middle - layout.height / 2), w: layout.width, h: layout.height };
    const inside = rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= W && rect.y + rect.h <= H && rect.w > 0 && rect.h > 0;
    return inside ? { rect, layout } : null;
  }

  // NSRect.integral: the smallest whole-point rect around it.
  function integral(r) {
    const x = Math.floor(r.x), y = Math.floor(r.y);
    return { x, y, w: Math.ceil(r.x + r.w) - x, h: Math.ceil(r.y + r.h) - y };
  }
  const within = (outer, r) => r.x >= outer.x && r.y >= outer.y && r.x + r.w <= outer.x + outer.w && r.y + r.h <= outer.y + outer.h;

  // BadgeView.tipLayout (fada535). Over the next payout, as big as it fits: the
  // title up to 20 pt with the detail under it at about three quarters of that,
  // else the title alone or on two lines ("Cash out" over "$6.25"), whichever
  // fits the bigger title (alone first at the same size); first at 13 pt or
  // more, then down to 9 pt. The box
  // always hides the whole label and multiplier, is centred on them and stays
  // inside the area. Without a spot: one 13 pt line on the top edge.
  // Returns {rect, lines:[{text, font, role:'title'|'detail'}]} or null.
  // margins: [beside, above and below] in pt, tried in turn; [[4, 3]] alone is
  // the Mac's rule exactly.
  const MARGINS = [[4, 3], [3, 2], [2, 1]];
  function tipLayout(tip, spot, W, H, measure, { margins = MARGINS } = {}) {
    const line = (text, size, role) => ({ text, role, font: { size, weight: role === 'title' ? BOLD : MEDIUM } });
    const points = r => ({ x: r.x * W, y: r.y * H, w: r.w * W, h: r.h * H });
    if (spot && W > 0 && H > 0) {
      const area = points(spot.area), c = points(spot.cover);
      const detail = size => Math.max(9, Math.min(size - 2, roundAway(size * 1.5) / 2));
      const tries = [];
      const cut = tip.title.lastIndexOf(' ');
      for (const sizes of [down(20, 13), down(12.5, 9)]) {
        for (const s of sizes) tries.push([line(tip.title, s, 'title'), line(tip.detail, detail(s), 'detail')]);
        // Mac build 30 (fada535): size by size, the title alone then on two
        // lines, so "Cash out $250" on two lines at 19 pt wins over one at 13.
        for (const s of sizes) {
          tries.push([line(tip.title, s, 'title')]);
          if (cut >= 0) tries.push([line(tip.title.slice(0, cut), s, 'title'), line(tip.title.slice(cut + 1), s, 'title')]);
        }
      }
      // The Mac keeps 4 pt beside and 3 pt above and below the next payout.
      // Windows only: where nothing fits with that margin (a small window
      // cropped to the phone screen, where the spot's margins, fractions of
      // the frame, are a few percent smaller than on the Mac's frame with its
      // title bar) it tries 3/2, then 2/1 pt before the top edge. Where the
      // Mac's margin fits, the result is the Mac's.
      for (const [dx, dy] of margins) {
        const cover = { x: c.x - dx, y: c.y - dy, w: c.w + 2 * dx, h: c.h + 2 * dy };
        if (cover.w > area.w || cover.h > area.h) continue;
        const fit = place(tries, area, cover, measure);
        if (fit) return fit;
      }
    }
    // The top edge, one line, where the hint goes.
    const bounds = { x: 4, y: 0, w: W - 8, h: H };
    for (const words of [tip.title + ' · ' + tip.detail, tip.title]) {
      const l = line(words, 13, 'title'), t = measure(l.text, l.font);
      const rect = integral({ x: (W - t.width - 18) / 2, y: 4, w: Math.ceil(t.width) + 18, h: Math.max(24, Math.ceil(t.height) + 6) });
      if (within(bounds, rect)) return { rect, lines: [l] };
    }
    return null;
  }
  // The first try whose box fits the area, centred on the cover inside it.
  function place(tries, area, cover, measure) {
    for (const lines of tries) {
      const sizes = lines.map(l => measure(l.text, l.font));
      const width = Math.max(0, ...sizes.map(s => Math.ceil(s.width)));
      const height = sizes.reduce((sum, s) => sum + Math.ceil(s.height), 0);
      const box = { w: Math.max(width + 14, cover.w), h: Math.max(height + 6, cover.h) };
      if (!(box.w <= area.w && box.h <= area.h)) continue;
      const x = Math.min(Math.max(cover.x + cover.w / 2 - box.w / 2, area.x), area.x + area.w - box.w);
      const y = Math.min(Math.max(cover.y + cover.h / 2 - box.h / 2, area.y), area.y + area.h - box.h);
      return { rect: integral({ x, y, w: box.w, h: box.h }), lines };
    }
    return null;
  }

  // The hint pill (BadgeView.draw): 11 pt medium, centred on the top edge.
  function hintLayout(text, W, H, measure) {
    const font = { size: 11, weight: MEDIUM }, t = measure(text, font);
    const rect = integral({ x: (W - t.width - 18) / 2, y: 4, w: t.width + 18, h: 21 });
    return within({ x: 0, y: 0, w: W, h: H }, rect) ? { rect, font, text } : null;
  }

  return { badgeLayout, badgeRect, tipLayout, hintLayout, integral, roundAway, down, MARGINS };
});
