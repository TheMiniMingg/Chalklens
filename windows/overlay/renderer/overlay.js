'use strict';
// The overlay window's page: draws each scene from main on one canvas, at the
// screen's pixel density, and blinks a card's badge when the panel asks.
(function () {
  const D = window.ChalkOverlayDraw;
  const canvas = document.getElementById('badges');
  const ctx = canvas.getContext('2d');
  const measure = D.measurer(ctx);
  let scene = { badges: [], hint: null, tip: null, spot: null, flash: null };
  let W = 0, H = 0, ratio = 1;
  const flash = { key: null, id: null, step: D.FLASH_STEPS, timer: null };

  function fit() {
    W = window.innerWidth; H = window.innerHeight; ratio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(W * ratio));
    canvas.height = Math.max(1, Math.round(H * ratio));
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
  }
  function render() {
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return D.drawScene(ctx, scene, W, H, {
      measure, flashOn: key => key === flash.key && D.flashVisible(flash.step),
    });
  }
  function startFlash(f) {
    if (flash.timer) clearInterval(flash.timer);
    flash.key = f.key; flash.id = f.id; flash.step = 0;
    flash.timer = setInterval(() => {
      flash.step += 1;
      if (flash.step >= D.FLASH_STEPS) { clearInterval(flash.timer); flash.timer = null; }
      render();
    }, D.FLASH_STEP_MS);
  }
  // Tell main once the frame is on screen (two animation frames), so it hides
  // the window only after a blank frame and never shows stale badges.
  function presented(seq) {
    requestAnimationFrame(() => requestAnimationFrame(() => window.chalkOverlay.presented(seq)));
  }

  window.chalkOverlay.onScene((next, seq) => {
    scene = next;
    if (next.flash && next.flash.id !== flash.id) startFlash(next.flash);
    const placed = render();
    window.chalkOverlay.drawn(seq, {
      badges: placed.badges.filter(Boolean).length, missing: placed.badges.filter(b => !b).length,
      tip: placed.tip ? placed.tip.lines.map(l => l.text) : null, hint: !!placed.hint,
    });
    presented(seq);
  });
  // Resizes, moves to a monitor with another scale, and DPI changes.
  window.addEventListener('resize', () => { fit(); render(); });
  let media = null;
  function watchRatio() {
    if (media) media.removeEventListener('change', onRatio);
    media = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    media.addEventListener('change', onRatio);
  }
  function onRatio() { fit(); render(); watchRatio(); }
  fit();
  watchRatio();
  render();
})();
