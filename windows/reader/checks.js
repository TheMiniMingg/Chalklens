'use strict';
// Whether a finished read still counts, and taking its clock and button band
// for the change check. Shared by the live capture (capture.js, main side,
// on its copy of the page's frame history) and replays (replay.js), so both
// answer the same way.
//
// Mac: a read counts only while its frame is the newest. A Windows read can
// take longer than the 1 s clock tick and than the gap between taps, so it
// also counts when every newer frame changed only
//   - inside the clock and button band this read found (clockOnly), or
//   - outside the text this read found, on a board (textSame): the selection
//     highlight or a button change after a tap. The text the read saw is
//     still on screen, unchanged.
// clockOnly also says the newest frame needs no new read; after a textSame
// read the newest frame is still read (a card may have been dealt where this
// read saw no text).
const rules = require('./rules');
const F = require('./frames');

const BOARD = 'Show names, years and all hints'; // rules.hint of a board with its line

// history: frames.History; stamp(): newest token; band(): the button band in
// use (or null); take(rect, band, stamp): use this read's clock and band
// (band null: keep the one in use); stopped(): the capture ended.
function checks({ history, stamp, band, take, stopped }) {
  const bandOf = boxes => F.buttonBand(boxes) || band();
  function clockOnly(boxes, token) {
    if (stopped()) return false;
    const newest = stamp();
    if (token === newest) return true;
    const match = rules.clock(boxes);
    return !!match && history.clockOnly(token, newest, match.rect, bandOf(boxes));
  }
  function current(boxes, token) {
    if (clockOnly(boxes, token)) return true;
    if (stopped() || rules.hint(boxes) !== BOARD) return false;
    const match = rules.clock(boxes);
    return history.textSame(token, stamp(), boxes, match ? match.rect : null, bandOf(boxes));
  }
  function setClock(boxes, token) {
    if (!current(boxes, token)) return false;
    const match = rules.clock(boxes);
    take(match ? match.rect : null, F.buttonBand(boxes), stamp());
    return true;
  }
  return { current, clockOnly, setClock };
}

module.exports = { checks, BOARD };
