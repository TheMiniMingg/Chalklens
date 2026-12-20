'use strict';
// Chalk Lens for Windows: the card reader. See CONTRACTS.md (Reader) and
// reader/README.md. Port of the Mac reader in overlay/ at a1c2ffa (1.14.4)
// without anything that records data.
const { createOcr } = require('./ocr');
const rules = require('./rules');
const { LiveBoard } = require('./liveboard');
const { replay } = require('./replay');
const frames = require('./frames');
const crop = require('./crop');
const { decodePng } = require('./png');
const { tidy } = require('./tidy');

module.exports = {
  createOcr,
  rules,
  LiveBoard,
  // Electron is loaded only when a live capture starts, so the rest runs under plain node.
  capture: (source, callbacks, opts) => require('./capture').capture(source, callbacks, opts),
  replay,
  frames,
  crop,
  decodePng,
  tidy,
};
