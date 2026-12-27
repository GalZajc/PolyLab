const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('polylab', {
  printSvg: job => ipcRenderer.invoke('print-svg', job)
});
