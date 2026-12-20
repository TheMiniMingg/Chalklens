'use strict';
// What the overlay shows, decided in Electron main from the overlay's state.
// A port of the decisions in Mac overlay/Overlay.swift (1.14.4, 03cbdc3):
// BadgeLayout.value, BadgeView.badge (ink), BadgeView.draw (fill and ring),
// BadgeView.marks (the tip goes with the board), drawTip's guard, the hint and
// the flash key. Geometry and text fitting happen in the overlay window
// (layout.js), which can measure the fonts. Ranking, ★ and ◆ come only from
// shared/mark.js.
//
// Dropped on Windows (no ladder book): SOLVED and its green tag.

const M = require('../shared/mark');

const has = v => v !== undefined && v !== null;

// BadgeLayout.value: the realistic chance in whole percent like the panel; a
// raw match rate keeps its tenth so the two never look alike; a count when a
// rate would mislead.
const REASONS = { '0 matches': '0 games', 'History unavailable': 'No log', 'No games': 'No data', 'Check hints': 'Hints?' };
function value(m) {
  if (!M.validReading(m)) return 'Invalid';
  if (!has(m.rate) || !(m.n > 0)) return REASONS[has(m.reason) ? m.reason : ''] || 'Name?';
  const typical = M.shownTypical(m);
  if (typical !== null) return typical + '%';
  const h = M.rankedH(m);
  if (m.over > 0 && m.over < m.n && h !== null) return Math.floor(h / 10) + '.' + (h % 10) + '%';
  return m.over + '/' + m.n;
}

// BadgeView.flashKey: the player id (or the name read) and the era.
const flashKey = card => (card && has(card.pid) ? String(card.pid) : String(card && card.name)) + '/' + (card && card.era);

// One badge: where it goes (normalized), its words and its colours by role.
// ink: 'gray' without a rate, 'dark' on the yellow ★, 'orange' for fewer than
// 10 games or all/none cleared, else 'white'. fill: 'star' (yellow ★),
// 'near' (teal-tinted ◆) or 'plain'. ring: 'teal' on ◆, 'orange' on a
// less-sure ★, else none.
function badge(m, best, emphasize) {
  const outline = M.outline(m, best, emphasize);
  const star = outline === 'top';
  return {
    key: flashKey(m.card),
    left: m.left, right: m.right, y: m.y, height: m.height,
    top: has(m.top) ? m.top : null, bottom: has(m.bottom) ? m.bottom : null,
    value: value(m),
    ink: !has(m.rate) ? 'gray' : star ? 'dark' : M.lessSure(m) ? 'orange' : 'white',
    fill: star ? 'star' : outline === 'near' ? 'near' : 'plain',
    ring: M.ring(m, best, emphasize),
    star,
    // A less-sure ★ gets the 2 pt orange ring, so its glyph needs 4 more points.
    ringPad: star && has(m.rate) && M.lessSure(m) ? 4 : 0,
  };
}

// The scene the overlay window draws. state: {marks, best, emphasize, hint,
// tip, spot, flash}.
// drawHints: the Mac never draws its status hints on the game in live mode
// (Overlay.showHint sets view.hint = nil); they go to the panel's status line.
function scene(state, { drawHints = false } = {}) {
  const marks = state.marks || [];
  const emphasize = state.emphasize !== false;
  const tip = state.tip && marks.length && marks.every(m => m.line === state.tip.line)
    ? { title: state.tip.title, detail: state.tip.detail, quiet: state.tip.quiet === true } : null;
  return {
    badges: marks.map(m => badge(m, state.best || null, emphasize)),
    // Drawn only while there are no marks, on the top edge.
    hint: drawHints && !marks.length && typeof state.hint === 'string' && state.hint ? state.hint : null,
    tip,
    spot: tip && state.spot ? state.spot : null,
    flash: state.flash || null,
    // Rects of Lens windows over the phone screen, in overlay CSS px: cleared.
    cuts: Array.isArray(state.cuts) ? state.cuts : [],
  };
}

const empty = () => ({ badges: [], hint: null, tip: null, spot: null, flash: null, cuts: [] });
// Something to draw: badges, or a hint with none (Overlay.position).
const showsAnything = s => s.badges.length > 0 || !!s.hint;

module.exports = { value, flashKey, badge, scene, empty, showsAnything };
