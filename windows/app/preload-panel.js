'use strict';
// The panel page talks to the host exactly as on the Mac
// (window.webkit.messageHandlers.lens.postMessage), so the Mac panel.js runs
// unchanged. window.lensBridge is the same function under a plain name.
// Only plain JSON objects cross; the page gets no Node or Electron API.
const { contextBridge, ipcRenderer } = require('electron');

function postMessage(body) {
  if (!body || typeof body !== 'object' || typeof body.action !== 'string') return;
  let copy;
  try { copy = JSON.parse(JSON.stringify(body)); } catch { return; }
  ipcRenderer.send('lens', copy);
}
const lens = { postMessage };
contextBridge.exposeInMainWorld('webkit', { messageHandlers: { lens } });
contextBridge.exposeInMainWorld('lensBridge', lens);
contextBridge.exposeInMainWorld('lensPlatform', 'windows');
