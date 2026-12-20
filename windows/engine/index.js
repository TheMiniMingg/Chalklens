'use strict';
// Chalk Lens for Windows: odds engine (see ../CONTRACTS.md, "Engine").
//
//   const engine = require('../engine').create({ dataDir });
//   const { marks, archive } = await engine.score(boxes, round); // round 1..8 or 0
//   const entries = await engine.lookup([[pid, era], ...]);      // the panel's 'history' action
//   engine.close();
//
// marks equal Mac Lens 1.14.4 Scoring.score(boxes, extra, 'rs', round).marks,
// including the on-demand player lookup (history.py over league.zip, ported to
// JS in src/league.js). archive is what the Mac sends the panel with
// window.lensArchive(entries): the host passes it on before liveFrame.
//
// Scoring a frame takes about 65 ms a card (Typical this round simulates 1,000
// deals), so it runs in a worker thread and never blocks Electron's main
// process. If a worker cannot start, the same code runs in this thread.
// Calls are answered one at a time in the order they were made, as on the Mac,
// so a frame never sees a roster changed by a later one.
//
// dataDir (built by scripts/build-data.cjs, never committed) holds
// overlay-data.json, history-index.json and league.zip. Nothing is written.
const path = require('path');
const { createScorer } = require('./src/scorer.js');

const DATA = path.join(__dirname, 'data');
const SCORER = path.join(__dirname, 'src', 'scorer.js');

function inProcess(dataDir) {
  const scorer = createScorer({ dataDir });
  let queue = Promise.resolve();
  const serial = fn => {
    const next = queue.then(fn);
    queue = next.catch(() => {});
    return next;
  };
  return {
    mode: 'in-process',
    ready: Promise.resolve(),
    score: (boxes, round = 0) => serial(() => scorer.score(boxes, round)),
    lookup: keys => serial(() => scorer.lookup(keys)),
    leagueError: () => Promise.resolve(scorer.leagueError()?.message ?? null),
    close() {},
  };
}

// The worker's whole program. It loads the same scorer by absolute path.
const WORKER = `
const { parentPort, workerData } = require('worker_threads');
let scorer, failure = null;
try { scorer = require(workerData.scorer).createScorer({ dataDir: workerData.dataDir }); }
catch (e) { failure = String(e && e.message || e); }
parentPort.postMessage({ ready: !failure, error: failure });
parentPort.on('message', ({ id, op, args }) => {
  try {
    const value = op === 'score' ? scorer.score(args[0], args[1])
      : op === 'lookup' ? scorer.lookup(args[0])
      : op === 'leagueError' ? (scorer.leagueError()?.message ?? null)
      : (() => { throw new Error('unknown op ' + op); })();
    parentPort.postMessage({ id, value });
  } catch (e) {
    parentPort.postMessage({ id, error: String(e && e.message || e) });
  }
});
`;

function inWorker(dataDir) {
  const { Worker } = require('worker_threads');
  const worker = new Worker(WORKER, { eval: true, workerData: { dataDir, scorer: SCORER } });
  const pending = new Map();
  let next = 0, closed = false;
  const started = new Promise((resolve, reject) => {
    worker.once('message', m => (m.ready ? resolve() : reject(new Error(m.error))));
    worker.once('error', reject);
  });
  // Idle, the worker never keeps the process alive; it is held while it starts
  // and while an answer is owed.
  started.then(() => { if (!pending.size) worker.unref(); }, () => worker.terminate());
  worker.on('message', m => {
    if (m.id == null) return;
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (!pending.size) worker.unref();
    if (m.error) p.reject(new Error(m.error)); else p.resolve(m.value);
  });
  worker.on('exit', () => {
    closed = true;
    for (const p of pending.values()) p.reject(new Error('Engine stopped'));
    pending.clear();
  });
  const call = (op, ...args) => started.then(() => new Promise((resolve, reject) => {
    if (closed) return reject(new Error('Engine stopped'));
    const id = next++;
    pending.set(id, { resolve, reject });
    worker.ref();  // an answer is owed: keep the process alive until it comes
    worker.postMessage({ id, op, args });
  }));
  return {
    mode: 'worker',
    started,
    score: (boxes, round = 0) => call('score', boxes, round),
    lookup: keys => call('lookup', keys),
    leagueError: () => call('leagueError'),
    close: () => { closed = true; return worker.terminate(); },
  };
}

// An engine whose data could not load: every call, and ready, rejects with why.
function failed(error) {
  const no = () => { const p = Promise.reject(error); p.catch(() => {}); return p; };
  return { mode: 'in-process', get ready() { return no(); }, score: no, lookup: no, leagueError: no, close() {} };
}

// worker: false runs everything in this thread (tests, or a host that has its own).
function create({ dataDir = DATA, worker = true } = {}) {
  if (!worker) {
    try { return inProcess(dataDir); } catch (error) { return failed(error); }
  }
  let engine;
  try {
    engine = inWorker(dataDir);
  } catch {
    return inProcess(dataDir);
  }
  // A worker that cannot start (say, it cannot load the scorer) hands over to
  // this thread. If the data itself is missing, both fail, and every call (and
  // ready) rejects with that error.
  let fallback = null;
  const ready = engine.started.then(() => engine, () => (fallback = inProcess(dataDir)));
  ready.catch(() => {});
  const shown = ready.then(() => undefined);
  shown.catch(() => {});
  const use = fn => ready.then(e => fn(e));
  return {
    get mode() { return fallback ? 'in-process' : engine.mode; },
    ready: shown,
    score: (boxes, round = 0) => use(e => e.score(boxes, round)),
    lookup: keys => use(e => e.lookup(keys)),
    leagueError: () => use(e => e.leagueError()),
    close: () => (fallback ? undefined : engine.close()),
  };
}

module.exports = { create, DATA };
