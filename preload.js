'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('ink', {
  info: () => ipcRenderer.invoke('app:info'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  testConnection: (payload) => ipcRenderer.invoke('settings:test', payload),

  listBooks: () => ipcRenderer.invoke('books:list'),
  pickBooks: () => ipcRenderer.invoke('books:pick'),
  importBuffers: (files) => ipcRenderer.invoke('books:importBuffers', files),
  getBook: (id) => ipcRenderer.invoke('books:get', id),
  deleteBook: (id) => ipcRenderer.invoke('books:delete', id),
  saveProgress: (payload) => ipcRenderer.invoke('books:progress', payload),

  translate: (payload) => ipcRenderer.invoke('translate', payload),

  listVocab: () => ipcRenderer.invoke('vocab:list'),
  addVocab: (entry) => ipcRenderer.invoke('vocab:add', entry),
  removeVocab: (id) => ipcRenderer.invoke('vocab:remove', id),
  exportVocab: () => ipcRenderer.invoke('vocab:export'),

  clearCache: () => ipcRenderer.invoke('cache:clear'),
  pickBackground: () => ipcRenderer.invoke('background:pick'),
  loadBackground: () => ipcRenderer.invoke('background:load'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  openDataDir: () => ipcRenderer.invoke('app:openDataDir'),
  dataInfo: () => ipcRenderer.invoke('app:dataInfo'),

  minimize: () => ipcRenderer.invoke('win:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('win:toggleMaximize'),
  close: () => ipcRenderer.invoke('win:close'),
  isMaximized: () => ipcRenderer.invoke('win:isMaximized'),

  onImportProgress: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('import:progress', listener);
    return () => ipcRenderer.removeListener('import:progress', listener);
  },
  onWindowState: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('win:state', listener);
    return () => ipcRenderer.removeListener('win:state', listener);
  },
  getFilePath: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
});
