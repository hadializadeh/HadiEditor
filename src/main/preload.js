'use strict';
// The only bridge between the editor UI and the system. Nothing else of Node/Electron is exposed to the page.
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, cb) => {
  const fn = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld('hadi', {
  isElectron: true,
  appInfo: () => ipcRenderer.invoke('hadi:appInfo'),
  pickFolder: opts => ipcRenderer.invoke('hadi:pickFolder', opts || {}),
  openPath: p => ipcRenderer.invoke('hadi:openPath', String(p || '')),
  showInFolder: p => ipcRenderer.invoke('hadi:showInFolder', String(p || '')),
  openExternal: url => ipcRenderer.invoke('hadi:openExternal', String(url || '')),
  openPreview: url => ipcRenderer.invoke('hadi:openPreview', String(url || '')),
  releases: () => ipcRenderer.invoke('hadi:releases'),
  updates: {
    state: () => ipcRenderer.invoke('hadi:update:state'),
    check: () => ipcRenderer.invoke('hadi:update:check'),
    download: () => ipcRenderer.invoke('hadi:update:download'),
    install: () => ipcRenderer.invoke('hadi:update:install'),
    skip: v => ipcRenderer.invoke('hadi:update:skip', String(v || '')),
    onEvent: cb => on('hadi:update', cb)
  },
  onMenu: cb => on('hadi:menu', cb)
});
