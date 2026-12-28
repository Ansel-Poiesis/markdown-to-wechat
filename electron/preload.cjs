const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  getMimoStatus: () => ipcRenderer.invoke('mimo:status'),
  formatMimo: async (request, onProgress) => {
    const requestId =
      request && typeof request.requestId === 'string' ? request.requestId : null
    const notify = typeof onProgress === 'function' ? onProgress : null
    const listener = (_event, payload) => {
      if (requestId && notify && payload?.requestId === requestId) {
        notify(payload.characters)
      }
    }
    ipcRenderer.on('mimo:progress', listener)
    try {
      return await ipcRenderer.invoke('mimo:format', request)
    } finally {
      ipcRenderer.removeListener('mimo:progress', listener)
    }
  },
  cancelMimo: (requestId) => {
    if (typeof requestId === 'string' && requestId) ipcRenderer.send('mimo:cancel', requestId)
  },
  openFeedbackEmail: (mailto) => ipcRenderer.invoke('feedback:open-email', mailto),
})
