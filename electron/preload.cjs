const { contextBridge, ipcRenderer } = require('electron');

// Expose narrow named operations only; never expose ipcRenderer itself.
contextBridge.exposeInMainWorld('gwen', {
  getStatus: () => ipcRenderer.invoke('gwen:get-status'),
  getSettings: () => ipcRenderer.invoke('gwen:get-settings'),
  getHistory: () => ipcRenderer.invoke('gwen:get-history'),
  clearHistory: () => ipcRenderer.invoke('gwen:clear-history'),
  saveSettings: (settings) => ipcRenderer.invoke('gwen:save-settings', settings),
  chat: (text) => ipcRenderer.invoke('gwen:chat', text),
  quickAction: (action) => ipcRenderer.invoke('gwen:quick-action', action),
  onApproval: (callback) => { const handler = (_event, request) => callback(request); ipcRenderer.on('gwen:approval', handler); return () => ipcRenderer.removeListener('gwen:approval', handler); },
  onProgress: (callback) => { const handler = (_event, update) => callback(update); ipcRenderer.on('gwen:progress', handler); return () => ipcRenderer.removeListener('gwen:progress', handler); },
  respondApproval: (response) => ipcRenderer.send('gwen:approval-response', response)
});
