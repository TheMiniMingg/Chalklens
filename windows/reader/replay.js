'use strict';
// reader.replay: a test source that plays saved frames through the same
// path as the live capture (pipeline.js: crop, change check, tokens, clock
// mask) and the same callbacks, so the live loop runs on recordings.
//
//   const cap = reader.replay(source, callbacks, opts)
//   source: a folder of .png frames (played in name order) or a video file
//           (decoded with ffmpeg at opts.fps; ffmpeg must be installed)
//   callbacks: {onFrame, onBlank, onActivity, onEnded}, as for capture()
//   opts: {
//     fps: 24          frame rate of the virtual clock (and of the video decode)
//     interval: ms     real wait between frames (default 1000 / fps; 0 = none)
//     pace(event)      async; awaited after each frame or blank sent (a test
//                      can wait here until the live loop has read it)
//     windowRect, clientRect  the mirror window's place (crop step 1)
//     content          a fixed crop {x, y, w, h} instead of the search
//     end: true        call onEnded(null) when the frames run out
//   }
//   cap.stamp, cap.current(boxes, token), cap.setClock(boxes, token), cap.stop() as for capture();
//   cap.done -> Promise<{frames, changed, blanks}>
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { decodePng } = require('./png');
const { Pipeline, memoryFrame } = require('./pipeline');
const rules = require('./rules');

function probe(file) {
  let out;
  try {
    out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height',
      '-of', 'csv=p=0', file], { encoding: 'utf8' });
  } catch (error) {
    throw new Error('replay of a video needs ffmpeg and ffprobe: ' + error.message);
  }
  const [width, height] = out.trim().split(',').map(Number);
  if (!(width > 0 && height > 0)) throw new Error('no video stream in ' + file);
  return { width, height };
}

async function* videoFrames(file, fps, stopped) {
  const { width, height } = probe(file);
  const size = width * height * 4;
  const child = spawn('ffmpeg', ['-v', 'error', '-i', file, '-vf', `fps=${fps}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'ignore'] });
  let chunks = [], have = 0;
  try {
    for await (const chunk of child.stdout) {
      chunks.push(chunk);
      have += chunk.length;
      while (have >= size) {
        const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
        const data = new Uint8Array(size);
        data.set(all.subarray(0, size));
        chunks = [all.subarray(size)];
        have -= size;
        yield { width, height, data, format: 'rgba' };
        if (stopped()) return;
      }
    }
  } finally { child.kill(); }
}

async function* pngFrames(folder, stopped) {
  const files = fs.readdirSync(folder).filter(f => /\.png$/i.test(f)).sort();
  for (const f of files) {
    if (stopped()) return;
    yield decodePng(fs.readFileSync(path.join(folder, f)));
  }
}

function replay(source, callbacks = {}, opts = {}) {
  const fps = opts.fps || 24;
  const interval = opts.interval === undefined ? 1000 / fps : opts.interval;
  const pipeline = new Pipeline();
  if (opts.content) pipeline.fix(opts.content);
  else if (opts.windowRect) pipeline.setPlace(opts.windowRect, opts.clientRect);
  let stopped = false;
  const isStopped = () => stopped;
  const stats = { frames: 0, changed: 0, blanks: 0 };
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const start = Date.now();

  async function run() {
    const folder = fs.statSync(source).isDirectory();
    const frames = folder ? pngFrames(source, isStopped) : videoFrames(source, fps, isStopped);
    for await (const image of frames) {
      if (stopped) break;
      const at = start + stats.frames * (1000 / fps);
      stats.frames++;
      for (const event of pipeline.handle(memoryFrame(image), at)) {
        if (stopped) break;
        if (event.type === 'activity') { if (callbacks.onActivity) callbacks.onActivity(Date.now()); continue; }
        if (event.type === 'blank') { stats.blanks++; if (callbacks.onBlank) callbacks.onBlank(event.token); }
        if (event.type === 'frame') {
          stats.changed++;
          if (callbacks.onFrame) {
            callbacks.onFrame({ token: event.token, at: Date.now(), image: { ...event.image, format: 'rgba' },
              content: event.content, frameSize: event.frameSize, index: stats.frames - 1 });
          }
        }
        if (opts.pace) await opts.pace(event);
      }
      if (interval > 0 && !stopped) await wait(interval);
    }
    return stats;
  }

  const done = run().then(result => {
    if (!stopped && opts.end !== false && callbacks.onEnded) callbacks.onEnded(null);
    stopped = true;
    return result;
  }, error => {
    if (!stopped && callbacks.onEnded) callbacks.onEnded(error);
    stopped = true;
    return stats;
  });

  return {
    get stamp() { return pipeline.stamp; },
    current(boxes, token) {
      if (stopped) return false;
      if (token === pipeline.stamp) return true;
      const match = rules.clock(boxes);
      return !!match && pipeline.detector.history.clockOnly(token, pipeline.stamp, match.rect);
    },
    setClock(boxes, token) {
      if (stopped) return false;
      const match = rules.clock(boxes);
      return pipeline.setClock(match ? match.rect : null, token);
    },
    stop() { stopped = true; },
    done,
  };
}

module.exports = { replay, probe };
