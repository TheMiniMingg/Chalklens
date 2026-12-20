'use strict';
// Validators for the JSON that crosses module lines (see CONTRACTS.md). Tests
// and the live pipeline use them; a failed check drops the frame, never guesses.
const fin = v => typeof v === 'number' && Number.isFinite(v);
const unit = v => fin(v) && v >= -0.001 && v <= 1.001;
const has = v => v !== undefined && v !== null;

function box(b) {
  if (!b || typeof b !== 'object') return 'box is not an object';
  if (has(b.priorTerms)) return null; // retry evidence entry (Reader.retryEvidence)
  if (typeof b.t !== 'string') return 'box.t must be a string';
  if (!has(b.x) && !has(b.y)) return null; // text-only evidence such as {t:'Round ?'}
  for (const k of ['x', 'y', 'w', 'h']) if (!unit(b[k])) return `box.${k} must be 0..1`;
  return null;
}
const boxes = list => (Array.isArray(list) ? list.map(box).find(Boolean) || null : 'boxes must be an array');

function card(c) {
  if (!c || typeof c.name !== 'string') return 'card.name must be a string';
  for (const k of ['pace', 'defense', 'minutes']) if (typeof c[k] !== 'string') return `card.${k} must be a string`;
  if (!Number.isInteger(c.era)) return 'card.era must be an integer';
  if (has(c.pid) && !Number.isInteger(c.pid)) return 'card.pid must be an integer or null';
  if (has(c.ppg) && !fin(c.ppg)) return 'card.ppg must be a number or null';
  return null;
}
function mark(m) {
  if (!m || typeof m !== 'object') return 'mark is not an object';
  const c = card(m.card);
  if (c) return c;
  for (const k of ['left', 'right', 'y', 'height']) if (!unit(m[k]) && !(k === 'height' && fin(m[k]) && m[k] >= 0)) return `mark.${k} must be 0..1`;
  if (!fin(m.line)) return 'mark.line must be a number';
  if (!Number.isInteger(m.over) || !Number.isInteger(m.n)) return 'mark.over and mark.n must be integers';
  for (const k of ['rate', 'estimate', 'typical', 'top', 'bottom']) if (has(m[k]) && !fin(m[k])) return `mark.${k} must be a number`;
  if (has(m.reason) && typeof m.reason !== 'string') return 'mark.reason must be a string';
  return null;
}
const marks = list => (Array.isArray(list) ? list.map(mark).find(Boolean) || null : 'marks must be an array');

function rect(r) {
  if (!r) return 'rect missing';
  for (const k of ['x', 'y', 'w', 'h']) if (!fin(r[k])) return `rect.${k} must be a number`;
  return r.w >= 0 && r.h >= 0 ? null : 'rect size must be >= 0';
}
function frame(f) {
  if (!f || !Number.isInteger(f.token)) return 'frame.token must be an integer';
  const im = f.image;
  if (!im || !Number.isInteger(im.width) || !Number.isInteger(im.height)) return 'frame.image size missing';
  if (!im.data || im.data.length !== im.width * im.height * 4) return 'frame.image.data must be width*height*4 bytes';
  if (!['rgba', 'bgra'].includes(im.format)) return "frame.image.format must be 'rgba' or 'bgra'";
  return rect(f.content) || (f.frameSize && fin(f.frameSize.w) && fin(f.frameSize.h) ? null : 'frame.frameSize missing');
}
function cashTip(t) {
  if (t === null) return null;
  if (!t || typeof t.title !== 'string' || !t.title || t.title.length > 40) return 'tip.title 1..40 chars';
  if (typeof t.detail !== 'string' || t.detail.length > 60) return 'tip.detail <= 60 chars';
  if (!Number.isInteger(t.round) || t.round < 2 || t.round > 8) return 'tip.round 2..8';
  return fin(t.line) ? null : 'tip.line must be a number';
}

module.exports = { box, boxes, card, mark, marks, rect, frame, cashTip };
