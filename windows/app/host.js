'use strict';
// The panel host: calls into the panel page with JSON arguments (like WebKit's
// callAsyncJavaScript) and routes the page's actions. Works on any object with
// executeJavaScript(code) -> Promise, so tests can pass a fake.
const json = v => JSON.stringify(v === undefined ? null : v);

class PanelHost {
  constructor(contents) {
    this.contents = contents;
    this.handlers = new Map();
    this.ready = false;
  }
  // window.<path>(...args); a missing function is skipped like the Mac's `?.()`.
  call(path, ...args) {
    if (!this.contents || (this.contents.isDestroyed && this.contents.isDestroyed())) return Promise.resolve(undefined);
    if (!/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(path)) throw new Error('bad panel function ' + path);
    const parts = path.split('.');
    const owner = parts.length > 1 ? 'window.' + parts.slice(0, -1).join('?.') : 'window';
    const code = `(()=>{const o=${owner};const f=o?.[${json(parts[parts.length - 1])}];` +
      `return typeof f==='function'?f.apply(o,${json(args)}):undefined;})()`;
    return this.contents.executeJavaScript(code, true).catch(error => {
      this.lastError = error;
      return undefined;
    });
  }
  // Mac invalidateFrame: clear the live verdict and wait two animation frames
  // so the old badges' panel state is gone before a new frame shows.
  invalidate(generation) {
    if (!this.contents) return Promise.resolve(false);
    const code = `(async()=>{window.invalidateLive?.(${json(generation)});` +
      'if(!document.hidden)await new Promise(d=>requestAnimationFrame(()=>requestAnimationFrame(d)));return true;})()';
    return this.contents.executeJavaScript(code, true).then(() => true, () => false);
  }
  on(action, handler) { this.handlers.set(action, handler); return this; }
  // One action from the page (already JSON-copied by the preload).
  dispatch(body) {
    if (!body || typeof body.action !== 'string') return false;
    const handler = this.handlers.get(body.action);
    if (!handler) return false;
    try { handler(body); } catch (error) { this.lastError = error; }
    return true;
  }
}

module.exports = { PanelHost };
