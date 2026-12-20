'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { PanelHost } = require('../../app/host');
const { OpenBoard } = require('../../app/openboard');
const { listWindows } = require('../../app/picker');
const { createFake, hwndOf } = require('../../app/native');

// A page stand-in: executeJavaScript runs the code in a context with these window functions.
function page(win) {
  const ctx = vm.createContext({ window: win, document: { hidden: true }, requestAnimationFrame: f => f() });
  return { executeJavaScript: async code => vm.runInContext(code, ctx) };
}

test('host calls page functions with JSON arguments and skips missing ones', async () => {
  const seen = [];
  const win = { liveFrame: (...a) => seen.push(a), Book: undefined, invalidateLive: g => seen.push(['inv', g]) };
  const host = new PanelHost(page(win));
  await host.call('liveFrame', [{ card: { name: "D'Angelo </script>" } }], 3, false, { picks: [1] }, 2, true);
  assert.equal(JSON.stringify(seen[0]), JSON.stringify([[{ card: { name: "D'Angelo </script>" } }], 3, false, { picks: [1] }, 2, true]));
  assert.equal(await host.call('Book.screen', {}), undefined); // window.Book?.screen?.()
  assert.equal(await host.call('nothingHere'), undefined);
  assert.equal(await host.invalidate(4), true);
  assert.equal(JSON.stringify(seen[1]), '["inv",4]');
  assert.throws(() => host.call('alert("x")'), /bad panel function/);
});

test('host routes only known actions', () => {
  const host = new PanelHost(null);
  let got = null;
  host.on('pin', b => { got = b; });
  assert.equal(host.dispatch({ action: 'pin', value: true }), true);
  assert.deepEqual(got, { action: 'pin', value: true });
  assert.equal(host.dispatch({ action: 'historyStore', op: 'set' }), false); // recording action: ignored
  assert.equal(host.dispatch(null), false);
});

test('open board reads pages in order and reports errors like the Mac', async () => {
  const calls = [];
  const host = { call: (...a) => { calls.push(a); return Promise.resolve(); } };
  const ocr = { isReady: true, ready: Promise.resolve(), read: async img => [{ t: img.id, x: 0, y: 0, w: 0.1, h: 0.1 }] };
  const ob = new OpenBoard({ ocr, host });
  await ob.readAll([{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(calls.at(-1), ['lensResult', { pages: [[{ t: 'a', x: 0, y: 0, w: 0.1, h: 0.1 }], [{ t: 'b', x: 0, y: 0, w: 0.1, h: 0.1 }]] }]);
  await ob.readAll([{ id: 'a' }, new Error('bad')]);
  assert.deepEqual(calls.at(-1), ['lensResult', { error: 'Could not open image 2. Your board is unchanged.' }]);
  await ob.readAll(new Array(11).fill({ id: 'x' }));
  assert.match(calls.at(-1)[1].error, /one to ten/);
});

test('picker lists visible windows, phone mirrors first, never Lens itself', () => {
  const native = createFake()
    .add(1, { rect: { x: 0, y: 0, w: 400, h: 800 }, process: 'scrcpy.exe' })
    .add(2, { rect: { x: 0, y: 0, w: 900, h: 700 }, process: 'notepad.exe' })
    .add(3, { rect: { x: 0, y: 0, w: 900, h: 700 }, process: 'chalk lens.exe' })
    .add(4, { rect: { x: 0, y: 0, w: 900, h: 700 }, process: 'excel.exe', minimized: true });
  const src = (id, name) => ({ id: `window:${id}:0`, name, thumbnail: null });
  const list = listWindows([src(2, 'Notes'), src(1, 'Pixel 8'), src(3, 'Chalk Lens'), src(4, 'Book1'), { id: 'screen:0:0', name: 'Screen' }], native, new Set(['window:3:0']));
  assert.deepEqual(list.map(w => w.name), ['Pixel 8', 'Notes']);
  assert.equal(list[0].mirror, true);
  assert.equal(hwndOf('window:1324:0'), 1324);
  assert.equal(hwndOf('screen:0:0'), null);
});
