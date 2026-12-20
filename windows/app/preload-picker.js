'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lensPicker', {
  list: () => ipcRenderer.invoke('picker:list'),
  choose: id => ipcRenderer.send('picker:choose', String(id)),
  cancel: () => ipcRenderer.send('picker:choose', ''),
});
