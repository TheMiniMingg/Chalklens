'use strict';
// LiveBoard: a port of the LiveBoard struct in Mac overlay/Overlay.swift
// (unchanged from 1.14.1 to 1.14.4 a1c2ffa). It keeps one board's round,
// line and the hints of each card across frames while the board scrolls,
// and blanks a card whose hints change or that shows twice.
//
// Apply only after the frame's token is verified current. Never reuse a
// prior position or score. A scrolling board cannot change its own target.

const rules = require('./rules');
const Mark = require('../shared/mark');

// Swift sets these optionals to nil; its JSON then has no such key.
function blank(m) {
  delete m.rate;
  delete m.estimate;
  delete m.typical;
  m.over = 0;
  m.n = 0;
  m.reason = 'Check hints';
}

class LiveBoard {
  constructor() { this.reset(); }

  // self = LiveBoard(): everything goes, the warning too.
  reset() {
    this.round = null;
    this.line = null;
    this.hints = new Map(); // "pid/era" -> card
    this.scores = new Map(); // "pid/era" -> Rank (a nil rank removes the key, as in Swift)
    this.warning = null;
  }

  // The best rank on the board so far (Mark.best over the cards' ranks).
  get best() { return Mark.best([...this.scores.values()]); }

  // marks: the engine's marks for this frame; boxes: the same frame's OCR
  // (with retry evidence when the frame was read twice). Returns the marks
  // to show, as copies.
  accept(marks, boxes) {
    if (rules.isResults(boxes)) {
      this.reset();
      return [];
    }
    // Only a positively identified round can carry state across frames.
    // A missing header still permits independent scoring of the visible cards.
    const r = rules.round(boxes);
    if (r.state === 'known') {
      if (this.round !== r.number) this.reset();
      this.round = r.number;
    } else if (r.state === 'missing') {
      this.reset();
    } else {
      this.reset();
      this.warning = 'Conflicting round labels';
      return [];
    }
    this.warning = null;
    if (!marks.length) {
      this.scores.clear();
      return [];
    }
    const target = marks[0].line;
    if (!((this.line === null || this.line === target) && marks.every((m) => m.line === target))) {
      this.scores.clear();
      this.warning = 'Line changed · verify or reset';
      return [];
    }
    const ids = marks.map(Mark.identity).filter((x) => x !== null);
    const seen = new Set(), duplicate = new Set();
    for (const id of ids) { if (seen.has(id)) duplicate.add(id); seen.add(id); }
    const visible = [];
    for (const original of marks) {
      const mark = { ...original, card: { ...original.card } };
      const c = mark.card;
      if (c.pid === null || c.pid === undefined) {
        visible.push(mark);
        continue;
      }
      const key = `${c.pid}/${c.era}`;
      const old = this.hints.get(key);
      if (old) {
        if (c.pace !== old.pace || c.defense !== old.defense || c.minutes !== old.minutes) blank(mark);
      } else {
        if (this.hints.size >= 10) {
          this.warning = 'Extra card · verify or reset';
          continue;
        }
        this.line = target;
        this.hints.set(key, c);
      }
      if (duplicate.has(key)) blank(mark);
      const rank = Mark.rank(mark);
      if (rank) this.scores.set(key, rank);
      else this.scores.delete(key);
      visible.push(mark);
    }
    return visible;
  }
}

module.exports = { LiveBoard };
