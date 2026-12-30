const { contextBridge, ipcRenderer } = require('electron');

// Calls the listener for every message and returns the function that ends this.
const listen = (channel, listener) => {
  const handler = (_event, message) => listener(message);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('polylab', {
  toggleFullScreen: () => ipcRenderer.invoke('toggle-full-screen'),
  setTitleBar: style => ipcRenderer.invoke('set-title-bar', style),
  printPage: job => ipcRenderer.invoke('print-page', job),
  mathematica: {
    exportExact: job => ipcRenderer.invoke('export-exact', job),
    cancelExport: () => ipcRenderer.invoke('cancel-export-exact'),
    onExportProgress: listener => listen('export-exact-progress', listener),
    openNotebook: texts => ipcRenderer.invoke('open-expression-notebook', texts),
    closeNotebook: () => ipcRenderer.invoke('close-expression-notebook'),
    onExpression: listener => listen('expression', listener)
  }
});
