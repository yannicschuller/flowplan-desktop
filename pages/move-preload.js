// The mover's window only (data-mover.js, #7): one channel in – the
// progress, with every word of the page – and the Cancel button out.
// Nothing else; the window runs sandboxed in a throwaway profile.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("flowplanMove", {
  onProgress: (callback) => void ipcRenderer.on("flowplan:move-progress", (_event, view) => callback(view)),
  cancel: () => ipcRenderer.send("flowplan:move-cancel"),
});
