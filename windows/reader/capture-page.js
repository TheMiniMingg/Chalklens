// Capture page (hidden window): shares the picked mirror window and runs
// each frame through pipeline.js (phone-screen crop, the Mac change check)
// with the canvas doing the pixel work. Only changed frames go to main.
// Port of Frames.stream/acceptImage in Mac overlay/Overlay.swift (1.14.4
// a1c2ffa), plus the phone-screen crop the Mac does not need (it reads the
// Chalkboard window itself).
(function () {
  'use strict';
  const F = window.LensFrames, P = window.LensPipeline;
  const FPS = 24; // Mac stream: minimumFrameInterval 1/24 s

  let port = null, gotPort;
  const portReady = new Promise(done => { gotPort = done; });
  window.addEventListener('message', event => {
    const d = event.data;
    if (port || event.source !== window || !d || d.type !== 'lens-capture-port' || !event.ports[0]) return;
    port = event.ports[0];
    port.onmessage = fromMain;
    gotPort(port);
  });
  const post = (message, transfer) => { if (port) port.postMessage(message, transfer || []); };

  const pipeline = new P.Pipeline();
  let stream = null, track = null, running = false, video = null, timer = null;

  const canvas = (w, h) => {
    const c = new OffscreenCanvas(w, h);
    return { c, g: c.getContext('2d', { willReadFrequently: true, alpha: false }) };
  };
  const full = canvas(1, 1), shot = canvas(1, 1), thumb = canvas(F.WIDTH, F.HEIGHT);
  // Mac draws the thumbnail with interpolationQuality .low; replays sample
  // the same way (frames.thumbnail).
  thumb.g.imageSmoothingEnabled = true;
  thumb.g.imageSmoothingQuality = 'low';
  const size = (k, w, h) => { if (k.c.width !== w || k.c.height !== h) { k.c.width = w; k.c.height = h; } };

  function fromMain(event) {
    const m = event.data || {};
    if (m.type === 'place') pipeline.setPlace(m.windowRect, m.clientRect);
    else if (m.type === 'clock') pipeline.setClock(m.rect, m.token, m.band);
    else if (m.type === 'stop') stop();
  }

  let first = true;
  function handle(src, w, h) {
    if (first) { first = false; post({ type: 'first', w, h }); }
    const frame = {
      w, h,
      full() {
        size(full, w, h);
        full.g.drawImage(src, 0, 0, w, h);
        return { width: w, height: h, data: full.g.getImageData(0, 0, w, h).data };
      },
      thumb(r) {
        thumb.g.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, F.WIDTH, F.HEIGHT);
        return F.grayOf(thumb.g.getImageData(0, 0, F.WIDTH, F.HEIGHT).data);
      },
      // Copy the changed frame out of the stream's surface for the reader.
      copy(r) {
        size(shot, r.w, r.h);
        shot.g.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
        return shot.g.getImageData(0, 0, r.w, r.h).data;
      },
    };
    for (const event of pipeline.handle(frame, performance.now())) {
      post(event);
    }
  }

  async function pump() {
    if (typeof MediaStreamTrackProcessor === 'function') {
      const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
      while (running) {
        const { value: frame, done } = await reader.read();
        if (done) break;
        try { if (running) handle(frame, frame.displayWidth, frame.displayHeight); } finally { frame.close(); }
      }
      return;
    }
    // Older engines: a video element sampled at the stream rate.
    video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    timer = setInterval(() => { if (running && video.readyState >= 2) handle(video, video.videoWidth, video.videoHeight); }, 1000 / FPS);
  }

  async function share(sourceId) {
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ audio: false, video: { frameRate: { max: FPS }, cursor: 'never' } });
      return { mode: 'display', stream: s };
    } catch (first) {
      // Electron still takes window source ids in the legacy desktop source.
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: {
          chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, maxWidth: 4096, maxHeight: 4096, maxFrameRate: FPS } } });
        return { mode: 'desktop', stream: s, first: String(first && first.name || first) };
      } catch (second) {
        throw new Error(`${first.name || first}: ${first.message || ''}; ${second.name || second}: ${second.message || ''}`);
      }
    }
  }

  function stop() {
    running = false;
    if (timer) clearInterval(timer);
    timer = null;
    if (stream) for (const t of stream.getTracks()) t.stop();
    stream = track = null;
  }

  window.lensCapture = {
    async start(opts) {
      await portReady;
      const shared = await share(opts.sourceId);
      stream = shared.stream;
      track = stream.getVideoTracks()[0];
      if (!track) throw new Error('no video in the shared window');
      track.addEventListener('ended', () => { if (running) { running = false; post({ type: 'ended', error: 'the window stopped sharing' }); } });
      running = true;
      pump().catch(error => { if (running) { running = false; post({ type: 'ended', error: String(error && error.message || error) }); } });
      const s = track.getSettings();
      return { mode: shared.mode, first: shared.first, width: s.width, height: s.height, frameRate: s.frameRate,
        processor: typeof MediaStreamTrackProcessor === 'function' };
    },
  };
}());
