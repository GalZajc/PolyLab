const { contextBridge, ipcRenderer } = require('electron');

// Calls the listener for every message and returns the function that ends this.
const listen = (channel, listener) => {
  const handler = (_event, message) => listener(message);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('polylab', {
  printSvg: job => ipcRenderer.invoke('print-svg', job),
  exportExact: job => ipcRenderer.invoke('export-exact', job),
  cancelExportExact: () => ipcRenderer.invoke('cancel-export-exact'),
  onExportExactProgress: listener => listen('export-exact-progress', listener),
  openExpressionNotebook: texts => ipcRenderer.invoke('open-expression-notebook', texts),
  closeExpressionNotebook: () => ipcRenderer.invoke('close-expression-notebook'),
  onExpression: listener => listen('expression', listener)
});
