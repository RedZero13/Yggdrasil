// The only bridge between the interface and the browser process. Loaded solely by ygg://ui.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ygg', {
  call: (method, ...args) => ipcRenderer.invoke('ui', method, args),
  on: (name, fn) => { ipcRenderer.on(`ui:${name}`, (_e, data) => fn(data)); },
  mac: process.platform === 'darwin',
});
