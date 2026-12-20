'use strict';
// Capture page preload: hands the MessagePort from main to the page's main
// world. Nothing else crosses: the page gets no Node or Electron API.
const { ipcRenderer } = require('electron');

ipcRenderer.once('lens-capture-port', event => {
  const [port] = event.ports;
  if (port) window.postMessage({ type: 'lens-capture-port' }, '*', [port]);
});
