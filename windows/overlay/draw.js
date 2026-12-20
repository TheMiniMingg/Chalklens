'use strict';
// Draws a scene (present.js) on a 2D canvas the size of the overlay window. A
// port of BadgeLayout.draw, BadgeView.draw and BadgeView.drawTip in Mac
// overlay/Overlay.swift (1.14.4, 03cbdc3). Runs in the overlay window and in
// the render tests (Chromium); needs layout.js.
//
// Colours. The Mac draws with AppKit system colours over a dark game; these are
// their dark-appearance values, the same as the panel's own (--star #ffd60a is
// systemYellow; the panel's ◆ is --near #64d2e0, used here for systemTeal so
// the panel and the game match on Windows). The fills, the dark text and the
// tip colours are the exact sRGB values in Overlay.swift.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./layout'));
  else root.ChalkOverlayDraw = factory(root.ChalkOverlayLayout);
})(typeof self !== 'undefined' ? self : this, function (L) {
  const rgb = (r, g, b, a = 1) => `rgba(${+(r * 255).toFixed(3)},${+(g * 255).toFixed(3)},${+(b * 255).toFixed(3)},${a})`;
  const COLORS = {
    ink: { white: '#ffffff', orange: '#ff9f0a', gray: rgb(2 / 3, 2 / 3, 2 / 3), dark: rgb(0.05, 0.12, 0.08) },
    fill: { star: '#ffd60a', near: rgb(0x17 / 255, 0x30 / 255, 0x34 / 255, 0.98), plain: rgb(0.057, 0.106, 0.088, 0.98) },
    ring: { teal: '#64d2e0', orange: '#ff9f0a' },
    flash: '#ffffff',
    // A quiet tip ("Under the need") has the soft colour for its title and
    // the dim one for its detail (Mac tipSoft/tipDim, fada535), in a grey box,
    // not the cash-out brown (Mac quietFill/quietEdge, f668678).
    tip: { fill: '#30281f', edge: '#604b32', title: '#ffbf73', detail: '#e9dccb', dim: '#b8ad9f', quietFill: '#24272a', quietEdge: '#4a5056' },
    hint: { fill: rgb(0.057, 0.106, 0.088, 0.96), text: rgb(0.75, 1, 0.57) },
  };
  // Segoe UI on Windows (Variable on 11), Inter where the tests run on Linux.
  const FAMILY = '"Segoe UI Variable Text", "Segoe UI", Inter, system-ui, sans-serif';
  const LINE = 1.16;

  function cssFont(font, family = FAMILY) {
    const stretch = font.stretch ? font.stretch + ' ' : '';
    return `${stretch}${font.weight} ${font.size}px ${family}`;
  }

  // measure() for layout.js on a canvas context, cached per font and text.
  function measurer(ctx, family = FAMILY) {
    const cache = new Map();
    return function measure(text, font) {
      const css = cssFont(font, family), key = css + '\u0000' + text;
      let m = cache.get(key);
      if (m) return m;
      ctx.save();
      ctx.font = css;
      if ('fontStretch' in ctx) ctx.fontStretch = font.stretch || 'normal';
      const t = ctx.measureText(text), h = ctx.measureText('H');
      ctx.restore();
      // The line box: the font's own, at most LINE em. The Mac's San Francisco
      // box fits that (its badge check keeps an 18 pt badge 24 pt tall); Segoe
      // UI's is 1.33 em, mostly room for accents, and would make every badge
      // and tip a tenth taller than on the Mac. Glyphs are not scaled.
      const natural = t.fontBoundingBoxAscent + t.fontBoundingBoxDescent;
      const height = Math.min(natural, LINE * font.size);
      m = { width: t.width, height, ascent: t.fontBoundingBoxAscent * (natural > 0 ? height / natural : 1), capHeight: h.actualBoundingBoxAscent };
      cache.set(key, m);
      return m;
    };
  }

  function setFont(ctx, font, family) {
    ctx.font = cssFont(font, family);
    if ('fontStretch' in ctx) ctx.fontStretch = font.stretch || 'normal';
  }

  function roundRect(ctx, r, radius) {
    const x = r.x, y = r.y, w = r.w, h = r.h, k = Math.max(0, Math.min(radius, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + k, y);
    ctx.arcTo(x + w, y, x + w, y + h, k);
    ctx.arcTo(x + w, y + h, x, y + h, k);
    ctx.arcTo(x, y + h, x, y, k);
    ctx.arcTo(x, y, x + w, y, k);
    ctx.closePath();
  }
  const inset = (r, d) => ({ x: r.x + d, y: r.y + d, w: r.w - 2 * d, h: r.h - 2 * d });

  // BadgeLayout.draw: the digits centred in the badge, caps on its middle.
  function drawBadgeText(ctx, rect, layout, color, measure, family) {
    const font = layout.font, text = measure(layout.value, font);
    const glyph = layout.star ? layout.glyph + 2 : 0;
    const x = rect.x + rect.w / 2 - (text.width + glyph) / 2;
    const baseline = rect.y + rect.h / 2 + text.capHeight / 2;
    setFont(ctx, font, family);
    ctx.fillStyle = color;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    if (layout.star) ctx.fillText('★', x, baseline);
    ctx.fillText(layout.value, x + glyph, baseline);
  }

  const tipColor = (role, quiet) => role === 'title' ? (quiet ? COLORS.tip.detail : COLORS.tip.title) : (quiet ? COLORS.tip.dim : COLORS.tip.detail);

  // Draws everything; returns what was placed (for tests and checks).
  // flashOn(key): whether the white ring of a blinking card shows on this tick.
  function drawScene(ctx, scene, W, H, { measure, family = FAMILY, flashOn = () => false } = {}) {
    measure = measure || measurer(ctx, family);
    const placed = { badges: [], tip: null, hint: null, cuts: 0 };
    ctx.clearRect(0, 0, W, H);
    if (scene.hint && !scene.badges.length) {
      const hint = L.hintLayout(scene.hint, W, H, measure);
      if (hint) {
        roundRect(ctx, hint.rect, 10);
        ctx.fillStyle = COLORS.hint.fill;
        ctx.fill();
        const t = measure(hint.text, hint.font);
        setFont(ctx, hint.font, family);
        ctx.fillStyle = COLORS.hint.text;
        ctx.textBaseline = 'alphabetic';
        ctx.textAlign = 'left';
        ctx.fillText(hint.text, hint.rect.x + 9, hint.rect.y + hint.rect.h / 2 - t.height / 2 + t.ascent);
        placed.hint = hint.rect;
      }
    }
    for (const b of scene.badges) {
      const found = L.badgeRect(b, W, H, measure);
      if (!found) { placed.badges.push(null); continue; }
      const { rect, layout } = found, line = b.ring ? 2 : 0;
      const radius = Math.min(8, rect.h / 2);
      // The ring stays inside the badge, clear of the name and the hints.
      roundRect(ctx, inset(rect, line / 2), radius);
      ctx.fillStyle = COLORS.fill[b.fill] || COLORS.fill.plain;
      ctx.fill();
      if (b.ring) {
        ctx.strokeStyle = COLORS.ring[b.ring];
        ctx.lineWidth = line;
        ctx.stroke();
      }
      drawBadgeText(ctx, rect, layout, COLORS.ink[b.ink] || COLORS.ink.white, measure, family);
      if (flashOn(b.key)) {
        const around = inset(rect, -4);
        roundRect(ctx, around, Math.min(12, around.h / 2));
        ctx.strokeStyle = COLORS.flash;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      placed.badges.push({ key: b.key, rect, value: layout.value, star: layout.star, font: layout.font });
    }
    if (scene.tip && scene.badges.length) {
      const tip = L.tipLayout(scene.tip, scene.spot, W, H, measure);
      if (tip) {
        roundRect(ctx, inset(tip.rect, 0.5), 7);
        const quiet = !!scene.tip.quiet;
        ctx.fillStyle = quiet ? COLORS.tip.quietFill : COLORS.tip.fill;
        ctx.fill();
        ctx.strokeStyle = quiet ? COLORS.tip.quietEdge : COLORS.tip.edge;
        ctx.lineWidth = 1;
        ctx.stroke();
        const heights = tip.lines.map(l => Math.ceil(measure(l.text, l.font).height));
        let y = tip.rect.y + tip.rect.h / 2 - heights.reduce((a, b) => a + b, 0) / 2;
        ctx.textBaseline = 'alphabetic';
        ctx.textAlign = 'left';
        tip.lines.forEach((l, i) => {
          const t = measure(l.text, l.font);
          setFont(ctx, l.font, family);
          ctx.fillStyle = tipColor(l.role, scene.tip.quiet);
          ctx.fillText(l.text, L.roundAway(tip.rect.x + tip.rect.w / 2 - t.width / 2), y + t.ascent);
          y += heights[i];
        });
        placed.tip = { rect: tip.rect, quiet, fill: quiet ? COLORS.tip.quietFill : COLORS.tip.fill, edge: quiet ? COLORS.tip.quietEdge : COLORS.tip.edge, lines: tip.lines.map(l => ({ text: l.text, size: l.font.size, role: l.role, color: tipColor(l.role, scene.tip.quiet) })) };
      }
    }
    // Lens's own windows over the phone screen: nothing is drawn on them.
    placed.cuts = 0;
    for (const c of scene.cuts || []) {
      if (![c.x, c.y, c.w, c.h].every(Number.isFinite)) continue;
      ctx.clearRect(c.x, c.y, c.w, c.h);
      placed.cuts++;
    }
    return placed;
  }

  // The panel's click blinks the card's badge: a white ring three times, 0.22 s
  // a step, on steps 0, 2 and 4 of 6 (BadgeView.flash / flashTick).
  const FLASH_STEP_MS = 220, FLASH_STEPS = 6;
  const flashVisible = step => step < FLASH_STEPS && step % 2 === 0;

  return { COLORS, FAMILY, LINE, cssFont, measurer, drawScene, tipColor, FLASH_STEP_MS, FLASH_STEPS, flashVisible };
});
