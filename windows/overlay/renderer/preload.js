'use strict';
// Sandboxed preload of the overlay window: scenes in, acknowledgements out.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('chalkOverlay', {
  onScene: callback => ipcRenderer.on('chalk-overlay:scene', (_event, scene, seq) => callback(scene, seq)),
  drawn: (seq, placed) => ipcRenderer.send('chalk-overlay:drawn', seq, placed),
  presented: seq => ipcRenderer.send('chalk-overlay:presented', seq),
});
