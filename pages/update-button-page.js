// The green "Update" button in the top right corner of the window
// (updates.js): there once an update is ready (a click restarts and
// installs) or a new version is there to download by hand (a click opens
// the download). Its tooltip names the version. It shows what updates.js
// sends and never takes the focus by itself; after a click the main process
// gives the focus back to the page.
const desktop = window.flowplanDesktop;
const button = document.getElementById("update");

function render(view) {
  button.hidden = !view;
  if (!view) return;
  button.title = view.tooltip || "";
  button.setAttribute("aria-label", view.tooltip || view.label || "");
  button.dataset.action = view.action === "download" ? "download" : "restart";
}
button.addEventListener("click", () => void desktop.update.act("update"));
desktop.update.onState(render);
desktop.update.state().then(render);
