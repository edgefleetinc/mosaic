const { contextBridge, ipcRenderer } = require('electron')

// No raw IPC object, file access, tokens or dynamic channel names.
contextBridge.exposeInMainWorld('editor', {
  readMaya: () => ipcRenderer.invoke('mosaic:maya'),
  readLeo: () => ipcRenderer.invoke('mosaic:leo'),
  demoControl: action => ipcRenderer.invoke('demo:control', action),
})
