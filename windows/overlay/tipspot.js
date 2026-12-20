'use strict';
// Where the cash-out tip goes on the game. A port of GameScreens.tipSpot and
// GameScreens.boxes in Mac overlay/SessionRuns.swift (1.14.4, 03cbdc3: the tip
// moved off the pick slot to cover "Next payout", right of the line to beat).
//
// The board's pinned header has three columns: "Make 1 pick" over the pick slot
// (the picture of the player just tapped, which OCR does not read, so the tip
// stays out of that column), the line to beat with its number ("19.5 pts")
// under it, and "Next payout" with the multiplier ("2X") under it. cover is
// that label and multiplier, which the tip hides whole; area is where the tip
// may grow, from the line's number to the right edge, as tall as the header
// row. It touches no other box read on this frame, so it can never cover a
// card, a hint or the line. Normalized to the content image, top-left origin,
// like the boxes. null without a clear spot.
//
// Windows: boxes are normalized to the phone screen crop (no window title bar,
// see CONTRACTS.md). The only absolute rule here is the label's maxY < 0.4; the
// label sits at about y 0.23-0.27 on a crop (0.27 with the Mac title bar), so the
// threshold holds. windows/test/overlay/tipspot.test.js checks it on crops.

const NUMBER = /^[0-9]{1,2}(?:[.,][0-9])? ?(?:pts?)?$/;
// "2X", "1.25X", "100X"; OCR sometimes reads the X as Cyrillic or twice.
const MULTIPLIER = /^[0-9]{1,3}(?:[.,][0-9]{1,2})? ?[xх×]{1,2}$/;

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const rect = (x, y, w, h) => ({ minX: x, minY: y, maxX: x + w, maxY: y + h, w, h, midX: x + w / 2, midY: y + h / 2 });

// GameScreens.boxes: text with compatibility forms folded (NFKC) and runs of
// white space joined by one space; only boxes with a positive size.
function boxes(raw) {
  const out = [];
  for (const b of Array.isArray(raw) ? raw : []) {
    if (!b || typeof b.t !== 'string') continue;
    const x = num(b.x), y = num(b.y), w = num(b.w), h = num(b.h);
    if (x === null || y === null || w === null || h === null || !(w > 0) || !(h > 0)) continue;
    const text = b.t.normalize('NFKC').split(/\s+/u).filter(Boolean).join(' ');
    out.push({ text, rect: rect(x, y, w, h) });
  }
  return out;
}

// CGRect.intersects and contains as Core Graphics computes them on the Mac:
// rects that only touch do not intersect; contains includes the edges.
const intersects = (a, b) => a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
const contains = (outer, inner) => outer.minX <= inner.minX && outer.minY <= inner.minY && outer.maxX >= inner.maxX && outer.maxY >= inner.maxY;
const same = (a, b) => a.minX === b.minX && a.minY === b.minY && a.w === b.w && a.h === b.h;
const union = (a, b) => {
  const x = Math.min(a.minX, b.minX), y = Math.min(a.minY, b.minY);
  return rect(x, y, Math.max(a.maxX, b.maxX) - x, Math.max(a.maxY, b.maxY) - y);
};
const plain = r => ({ x: r.minX, y: r.minY, w: r.w, h: r.h });

function tipSpotOf(raw) {
  const read = boxes(raw);
  const labels = read.filter(b => b.text.toLowerCase().startsWith('line to beat'));
  if (labels.length !== 1) return null;
  const label = labels[0];
  if (label.text.toLowerCase() !== 'line to beat' || !(label.rect.maxY < 0.4)) return null;
  const under = (top, fits) => read.filter(b => {
    const gap = b.rect.minY - top.maxY;
    return gap > -0.005 && gap < 0.03 && b.rect.minX < top.maxX && b.rect.maxX > top.minX && fits(b.text.toLowerCase());
  });
  const values = under(label.rect, t => NUMBER.test(t));
  if (values.length !== 1) return null;
  const value = values[0];
  // "pts" read on its own, beside the number.
  const pts = read.filter(b => ['pt', 'pts'].includes(b.text.toLowerCase()) && b.rect.minX > value.rect.minX &&
    b.rect.midY > value.rect.minY && b.rect.midY < value.rect.maxY);
  const line = Math.max(label.rect.maxX, value.rect.maxX, ...pts.map(b => b.rect.maxX));
  const payouts = read.filter(b => b.text.toLowerCase() === 'next payout' && b.rect.minX > line &&
    Math.abs(b.rect.midY - label.rect.midY) < 0.02);
  if (payouts.length !== 1) return null;
  const payout = payouts[0];
  const multipliers = under(payout.rect, t => MULTIPLIER.test(t));
  if (multipliers.length !== 1) return null;
  const multiplier = multipliers[0];
  const cover = union(payout.rect, multiplier.rect);
  // Hints of a card scrolled up to the header can sit 0.01 under the number.
  const top = Math.min(label.rect.minY, cover.minY) - 0.01, bottom = Math.max(value.rect.maxY, cover.maxY) + 0.005;
  const area = rect(line + 0.015, top, 0.99 - line - 0.015, bottom - top);
  if (!(area.w >= cover.w + 0.02) || !contains(area, cover)) return null;
  if (read.some(b => intersects(b.rect, area) && !same(b.rect, payout.rect) && !same(b.rect, multiplier.rect))) return null;
  return { area: plain(area), cover: plain(cover) };
}

module.exports = { tipSpotOf, boxes };
