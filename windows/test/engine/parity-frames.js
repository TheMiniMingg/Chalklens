'use strict';
// Parity check: the Windows engine against Mac Lens 1.14.4's native scoring,
// frame by frame, on recorded OCR boxes.
//
// The Mac side is rebuilt here from the Mac sources themselves: model.cjs,
// ladder.cjs and realistic.cjs, the script literal inside Scoring.swift and the
// Python helper history.py (run as a subprocess with python3 -I, as Lens does),
// following Lens.swift probabilities(): score, look up the missing player eras,
// score again with them. Both sides keep their state across the frames of a
// recording, as one Lens session does.
//
// usage: node parity-frames.cjs MAC_OVERLAY_DIR DATA_DIR FRAMES_DIR [OUT.json]
//   MAC_OVERLAY_DIR  overlay/ of a Mac 1.14.4 checkout (git show a1c2ffa:overlay/...)
//   DATA_DIR         overlay-data.json, history-index.json, league.zip
//   FRAMES_DIR       one folder per recording, NNNNN.json files of {boxes:[{t,x,y,w,h}]}
//   ROUND_JS (env)   module exporting round(boxes) -> {k:'known',n} (Reader.round port)
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { createScorer } = require('../../engine/src/scorer.js');
const { macScorer } = require('./mac-reference.js');

const [mac, dataDir, framesDir, out] = process.argv.slice(2);
const { round: readRound } = require(process.env.ROUND_JS);

const summary = { frames: 0, withMarks: 0, marks: 0, typical: 0, lookups: 0, archived: 0, recordings: [] };
for (const recording of fs.readdirSync(framesDir).sort()) {
  const folder = path.join(framesDir, recording);
  const reference = macScorer(mac, dataDir), windows = createScorer({ dataDir });
  let frames = 0;
  for (const file of fs.readdirSync(folder).filter(f => f.endsWith('.json')).sort()) {
    const boxes = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')).boxes;
    const r = readRound(boxes);
    const round = r && r.k === 'known' ? r.n : 0;
    const a = reference.score(boxes, round), b = windows.score(boxes, round);
    assert.deepStrictEqual(b, a, recording + '/' + file);
    frames++;
    summary.frames++;
    if (a.marks.length) summary.withMarks++;
    summary.marks += a.marks.length;
    summary.typical += a.marks.filter(m => m.typical != null).length;
    summary.archived += a.archive.length;
  }
  summary.lookups += reference.calls();
  summary.recordings.push({ recording, frames, lookups: reference.calls() });
}
console.log(JSON.stringify(summary));
if (out) fs.writeFileSync(out, JSON.stringify(summary, null, 1));
