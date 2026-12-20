'use strict';
// tidy(boxes): a Windows-only step after the text reader that gives the
// Reader rules (rules.js) and the panel (Ladder.context, Ladder.screenText)
// the header and instruction text in the shape Mac Vision gives them. Both
// were written for Vision and are shared with the Mac, so they stay as they
// are; paddle.js keeps RapidOCR's order, so its parity checks hold.
//
// 1. Reading order of the payout labels. Vision returns each header label with
//    its value: "Line to beat", "17.5 pts", "Next payout", "1.25X". RapidOCR
//    sorts boxes by rows, so the line's "17.5" lands between "Next payout" and
//    "1.25X" and the payout reads as unlabelled (-1): 616 of the 617 boards
//    with that label on the Dec 15 recordings, 0 with Vision. Every board then
//    showed "Schedule unverified" and the need line and cash-out tip were off.
//    So a "Next payout" or "Cash out" label alone in its box is followed by the
//    multiplier box right under it (centre inside the label's width, top
//    within twice the label's height). A box under it that is not a clean
//    multiplier stays where it is, so an unreadable payout stays -1, as on the
//    Mac.
// 2. Spaces RapidOCR drops after a narrow character, which Vision kept on all
//    the same frames: "CASH OUT1.25X" (134 of 138), "PICK 2PLAYERS" (30),
//    "SELECT 1MORE" (26), "SELECT APLAYER" (11), "1pick" (2). Without them
//    the rules' word boundaries miss the label, or the pick count reads as
//    unclear (-1), which blocks the board until the next round. Only a box
//    that is exactly one of these phrases is respaced.
//    In a small mirror window (60% and under) it also reads the hint label
//    "Opp Def" as "OppDef": the model's \bdef\b misses it, the card loses all
//    three hints and gets no badge (PC reader audit 2, M2: 128 of 446 cards at
//    60%, 405 at 50%; with the space 444 of 446, 0 wrong). Likewise
//    "Line tobeat" (the line lost) and "SKIP TO 4THQUARTER" (the results hint).
// 3. A Greek chi read for the multiplier's X ("2Χ"; the Latin dictionary has
//    it) becomes X, so the payout pattern [x×хХ] still reads it.

const LABEL = /^(?:next\s+payout|cash\s*out)$/i;
const VALUE = /^\d+(?:\.\d+)?\s*[x×хХ]$/i;
const SPACES = [
  [/^(cash\s*out|next\s+payout)(?=\d)/i, '$1 '],
  [/^(pick|select)\s*([12]|a)\s*(players?|more)$/i, '$1 $2 $3'],
  [/^(make)\s*([12])\s*(picks?)$/i, '$1 $2 $3'],
  [/^([12])\s*(picks?)$/i, '$1 $2'],
  [/^(opp)\s*(def)$/i, '$1 $2'],
  [/^(line)\s*(to)\s*(beat)$/i, '$1 $2 $3'],
  [/^(skip\s+to\s+4th)\s*(quarter)$/i, '$1 $2'],
];
// "2Χ", "1.25χ", "CASH OUT 1.25Χ": a Greek chi right after the number.
const CHI = /(\d)(\s*)[Χχ](?=\s*$)/u;

const placed = (b) => b && typeof b.t === 'string' &&
  [b.x, b.y, b.w, b.h].every((v) => typeof v === 'number' && Number.isFinite(v)) && b.w > 0 && b.h > 0;
// Swift trimmingCharacters(in: .whitespacesAndNewlines), as rules.js
const trim = (s) => s.replace(/^[\s\u0085]+|[\s\u0085]+$/gu, '');

function respace(b) {
  if (!b || typeof b.t !== 'string') return b;
  let t = trim(b.t);
  const latin = CHI.test(t) ? t.replace(CHI, '$1$2X') : t;
  for (const [re, to] of SPACES) if (re.test(latin)) return { ...b, t: latin.replace(re, to) };
  return latin === t ? b : { ...b, t: latin };
}

function tidy(boxes) {
  if (!Array.isArray(boxes)) return boxes;
  const out = boxes.map(respace);
  for (let i = 0; i < out.length; i++) {
    const label = out[i];
    if (!placed(label) || !LABEL.test(trim(label.t))) continue;
    let best = -1, gap = Infinity;
    for (let j = 0; j < out.length; j++) {
      const o = out[j];
      if (j === i || !placed(o)) continue;
      const mid = o.x + o.w / 2, below = o.y - (label.y + label.h);
      if (o.y < label.y + label.h / 2 || below > 2 * label.h) continue;
      if (mid < label.x || mid > label.x + label.w) continue;
      if (below < gap) { gap = below; best = j; }
    }
    if (best < 0 || best === i + 1 || !VALUE.test(trim(out[best].t))) continue;
    const [value] = out.splice(best, 1);
    if (best < i) i--;
    out.splice(i + 1, 0, value);
  }
  return out;
}

module.exports = { tidy };
