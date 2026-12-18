'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('midi', {
  open: (xmOnly) => ipcRenderer.invoke('midi:open', xmOnly),
  loadPath: (path) => ipcRenderer.invoke('midi:drop', path),
  unload: (id) => ipcRenderer.invoke('midi:unload', id),
  pathForFile: (file) => webUtils.getPathForFile(file),
  demo: (xm) => ipcRenderer.invoke('midi:demo', xm),
  export: (options) => ipcRenderer.invoke('midi:export', options),
  reveal: () => ipcRenderer.invoke('midi:reveal'),
  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),
});
