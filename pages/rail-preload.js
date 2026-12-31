// The bridge of the instance rail (pages/rail.html, instance-views.js): its
// words, the rail's state and the few things a click on it does. Only on
// the app's own page; main.js answers only the rail of its own window.
const { contextBridge, ipcRenderer } = require("electron");

if (location.protocol === "file:") {
  contextBridge.exposeInMainWorld("flowplanDesktop", {
    platform: process.platform,
    strings: ipcRenderer.sendSync("flowplan:strings") || {},
  });
  contextBridge.exposeInMainWorld("flowplanRail", {
    items: () => ipcRenderer.invoke("flowplan:rail-items"),
    onState: (callback) => {
      if (typeof callback === "function") ipcRenderer.on("flowplan:rail-state", (_event, items) => callback(items));
    },
    // F6 brought the keyboard here (blur: as onFocusPane in preload.js).
    onFocus: (callback) => void ipcRenderer.on("flowplan:rail-focus", () => (document.activeElement?.blur(), callback())),
    select: (id) => ipcRenderer.invoke("flowplan:rail-select", String(id)),
    reorder: (id, index) => ipcRenderer.invoke("flowplan:rail-reorder", String(id), Number.isInteger(index) ? index : -1),
    menu: (id) => ipcRenderer.invoke("flowplan:rail-menu", String(id)),
    add: () => ipcRenderer.invoke("flowplan:rail-add"),
  });
}
