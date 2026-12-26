// For the browser's own pages out of sight or over a page: the studio, which listens and records, and captions. Loaded solely by ygg://ui.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('helper', {
  on: (fn) => { ipcRenderer.on('helper', (_e, data) => fn(data)); },
  send: (name, data) => ipcRenderer.send('helper', name, data),
});
