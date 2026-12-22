const { contextBridge, ipcRenderer } = require('electron')

const listen = channel => fn => ipcRenderer.on(channel, (_, data) => fn(data))

contextBridge.exposeInMainWorld('assistant', {
  onSessions: listen('sessions'),
  onLayout: listen('layout'),
  onSettings: listen('settings'),
  onChime: listen('chime'),
  setView: view => ipcRenderer.send('view', view),
  setPassThrough: isOn => ipcRenderer.send('pass-through', isOn),
  openMenu: () => ipcRenderer.send('menu'),
  dragStart: () => ipcRenderer.send('drag-start'),
  dragEnd: () => ipcRenderer.send('drag-end'),
})
