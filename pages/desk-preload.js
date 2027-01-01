// The search window and the "Heute" window only (desk.js, #10): their
// words and their own channels – main.js answers each only to its own
// window. Nothing else; both run sandboxed in a session of their own.
const { contextBridge, ipcRenderer } = require("electron");

if (location.protocol === "file:")
  contextBridge.exposeInMainWorld("flowplanDesktop", {
    platform: process.platform,
    // The catalogues of locales/ for strings.js (main.js answers the app's own pages only).
    strings: ipcRenderer.sendSync("flowplan:strings") || {},
    switcher: {
      search: (query) => ipcRenderer.invoke("flowplan:switcher-search", String(query ?? "")),
      open: (ref, newWindow) => ipcRenderer.invoke("flowplan:switcher-open", String(ref), { newWindow: newWindow === true }),
      // A hit's uploaded icon as a data: URL (or null), by its reference.
      image: (ref) => ipcRenderer.invoke("flowplan:switcher-image", String(ref)),
      close: () => ipcRenderer.invoke("flowplan:switcher-close"),
      info: () => ipcRenderer.invoke("flowplan:switcher-info"),
      onShown: (callback) => void ipcRenderer.on("flowplan:switcher-shown", () => callback()),
    },
    today: {
      load: () => ipcRenderer.invoke("flowplan:today-load"),
      tick: (ref) => ipcRenderer.invoke("flowplan:today-tick", String(ref)),
      untick: (ref) => ipcRenderer.invoke("flowplan:today-untick", String(ref)),
      open: (ref) => ipcRenderer.invoke("flowplan:today-open", String(ref)),
      note: (text) => ipcRenderer.invoke("flowplan:today-note", String(text ?? "")),
      close: () => ipcRenderer.invoke("flowplan:today-close"),
      onShown: (callback) => void ipcRenderer.on("flowplan:today-shown", () => callback()),
    },
  });
