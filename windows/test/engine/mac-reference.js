'use strict';
// Mac Lens 1.14.4's native scoring, rebuilt from the Mac sources for parity
// checks: model.cjs, ladder.cjs and realistic.cjs, the script literal inside
// Scoring.swift and the Python helper history.py (run with python3 -I, as Lens
// does), following Lens.swift probabilities(): score, look up the missing player
// eras, score again with them. State carries across calls, as in one session.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

function swiftLiteral(source) {
  // let script=model+"\n"+extra+""" ... """ with the closing delimiter's indentation removed
  const lines = source.split('\n');
  const start = lines.findIndex(l => l.includes('let script=model+"\\n"+extra+"""'));
  const end = lines.findIndex((l, i) => i > start && l.trim() === '"""');
  const indent = lines[end].indexOf('"""');
  return lines.slice(start + 1, end).map(l => l.slice(indent)).join('\n');
}

function macScorer(mac, dataDir) {
  const read = f => fs.readFileSync(path.join(mac, f), 'utf8');
  const script = read('model.cjs') + '\n' + [read('ladder.cjs'), read('realistic.cjs')].join('\n') +
    swiftLiteral(read('Scoring.swift'));
  const context = vm.createContext({});
  const evaluate = vm.runInContext(script, context)(fs.readFileSync(path.join(dataDir, 'overlay-data.json'), 'utf8'));
  const helper = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lens-helper-'));
  for (const f of ['history.py']) fs.copyFileSync(path.join(mac, f), path.join(helper, f));
  for (const f of ['history-index.json', 'league.zip']) fs.copyFileSync(path.join(dataDir, f), path.join(helper, f));
  const history = keys => {
    try {
      return JSON.parse(execFileSync('python3', ['-I', path.join(helper, 'history.py'), JSON.stringify(keys)],
        { cwd: helper, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).toString());
    } catch { return []; }
  };
  let calls = 0;
  return {
    calls: () => calls,
    close: () => fs.rmSync(helper, { recursive: true, force: true }),
    score(boxes, round) {
      const once = extra => JSON.parse(evaluate(JSON.stringify(boxes), JSON.stringify(extra), 'rs', round));
      let result = once([]), archive = [];
      const keys = result.missing;
      if (keys.length >= 1 && keys.length <= 10 && keys.every(k => k.length === 2)) {
        calls++;
        archive = history(keys);
        if (archive.length) result = once(archive);
      }
      return { marks: result.marks, archive };
    },
  };
}

module.exports = { macScorer, swiftLiteral };
