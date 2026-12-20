'use strict';
// Mark helpers shared by every Windows module. A port of the Mark struct and
// BadgeView.outline/ring in Mac overlay/Overlay.swift (1.14.4, a1c2ffa), so the
// panel, the badges on the mirror and LiveBoard all rank cards the same way.
// A Mark is the JSON the odds engine returns (Chalk.overlayFrame, plus typical):
// {card:{name,pace,defense,minutes,era,pid,ppg}, reason?, left,right,y,height,
//  rate?, line, over, n, estimate?, small?, top?, bottom?, typical?}
// Positions are normalized 0..1 to the captured content image, y from the top.

const LEAST_MATCHES = 5; // Ladder.leastMatches
const fin = v => typeof v === 'number' && Number.isFinite(v);
const has = v => v !== undefined && v !== null;

function validReading(m) {
  if (!m || !Number.isInteger(m.n) || !Number.isInteger(m.over)) return false;
  const { n, over } = m;
  if (!(n >= 0 && n <= Number.MAX_SAFE_INTEGER && over >= 0 && over <= n)) return false;
  if (has(m.estimate) && (n < 3 || !fin(m.estimate) || m.estimate < 0 || m.estimate > 1)) return false;
  if (has(m.typical) && (n < LEAST_MATCHES || has(m.reason) || !fin(m.typical) || m.typical < 0 || m.typical > 1)) return false;
  if (n === 0) return !has(m.rate);
  return !has(m.reason) && m.rate === over / n;
}

// Realistic.whole in the panel: six decimals first, then halves up.
function shownTypical(m) {
  if (!validReading(m) || !has(m.typical)) return null;
  return Math.round(Number((100 * m.typical).toFixed(6)));
}

// The panel's (100*rate).toFixed(1), as a whole number of tenths.
function displayedH(m) {
  if (!validReading(m) || !has(m.rate)) return null;
  return Math.round(Number((100 * m.rate).toFixed(1)) * 10);
}

const rankedH = m => (m && m.n >= LEAST_MATCHES ? displayedH(m) : null);
// Fewer than 10 games, or all or none of them cleared: orange in the panel.
const lessSure = m => m.n < 10 || (m.n > 0 && (m.over === m.n || m.over === 0));
const identity = m => (m && m.card && has(m.card.pid) ? `${m.card.pid}/${m.card.era}` : null);

// Typical, then H in tenths. Without Typical, H alone (the 1.14.0 rule).
function rank(m) {
  const h = rankedH(m);
  return h === null ? null : { typical: shownTypical(m), h };
}
const sameRank = (a, b) => !!a && !!b && a.typical === b.typical && a.h === b.h;
const atMost = (a1, a2, b1, b2) => a1 < b1 || (a1 === b1 && a2 <= b2); // (a1,a2) <= (b1,b2)

// The best key on a board. Any Typical decides it; only a board without one falls back to H.
function best(ranks) {
  const keys = ranks.filter(Boolean);
  const typed = keys.filter(k => k.typical !== null);
  const pool = typed.length ? typed : keys;
  let top = null;
  for (const k of pool) {
    if (!top) { top = k; continue; }
    const more = typed.length ? (k.typical > top.typical || (k.typical === top.typical && k.h > top.h)) : k.h > top.h;
    if (more) top = k;
  }
  return top;
}

// 'top' is the panel's yellow ★, 'near' its teal ◆: with Typical on the board,
// within 2 points of the best whole Typical; without, within 5.0 points of the best H.
function outline(m, boardBest, emphasize = true) {
  const key = rank(m);
  if (!emphasize || !boardBest || !key) return null;
  if (sameRank(key, boardBest)) return 'top';
  if (boardBest.typical !== null) {
    if (key.typical === null || boardBest.typical - key.typical > 2) return null;
    return atMost(key.typical, key.h, boardBest.typical, boardBest.h) ? 'near' : null;
  }
  if (key.typical !== null || boardBest.h - key.h > 50 || key.h > boardBest.h) return null;
  return 'near';
}

// The 2 pt ring inside a badge: teal on ◆, orange on a less-sure ★.
function ring(m, boardBest, emphasize = true) {
  const o = outline(m, boardBest, emphasize);
  if (o === 'near') return 'teal';
  if (o === 'top') return has(m.rate) && lessSure(m) ? 'orange' : null;
  return null;
}

module.exports = {
  LEAST_MATCHES, validReading, shownTypical, displayedH, rankedH, lessSure,
  identity, rank, sameRank, best, outline, ring,
};
