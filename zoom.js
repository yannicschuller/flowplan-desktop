// Ctrl + mouse wheel (and a touchpad pinch, which Chromium sends the same
// way on Windows and Linux) zooms the window like the View menu's "Zoom in"
// and "Zoom out" (#980). Electron doesn't zoom on the wheel by itself: it
// only reports `zoom-changed` with the direction. A page that handles the
// wheel itself (a whiteboard, a timeline) prevents the event, so it never
// gets here. Same step as the menu roles, within Chromium's zoom range.
const ZOOM_STEP = 0.5;
const ZOOM_MIN = -7.5; // about 25 %
const ZOOM_MAX = 8.5; // about 470 %

function zoomStep(level, direction) {
  const next = level + (direction === "in" ? ZOOM_STEP : direction === "out" ? -ZOOM_STEP : 0);
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
}

// The zoom shortcuts by the character typed, not the key: Electron's role
// accelerators (Ctrl + Plus …) did nothing on some Linux layouts, e.g. the
// Swiss German one under Wayland, where + is Shift + 1 (#980). Ctrl/⌘ with
// "+" or "=" zooms in, "-" or "_" out, "0" back to 100 %; with Alt never
// (Flowplan's own shortcuts use Ctrl + Alt). preload.js applies the same rule
// to keydown events (a sandboxed preload cannot load this file) and asks
// only when the page did not use the key itself – the whiteboard zooms its
// canvas with Ctrl + = and Ctrl + -.
function zoomKey(event, mac = process.platform === "darwin") {
  if (!event || event.altKey) return null;
  if (!(mac ? event.metaKey : event.ctrlKey)) return null;
  if (event.key === "+" || event.key === "=") return "in";
  if (event.key === "-" || event.key === "_") return "out";
  if (event.key === "0" && !event.shiftKey) return "reset";
  return null;
}

// One zoom step of a window's contents: "in", "out" or "reset" (100 %).
function stepZoom(contents, direction) {
  if (direction !== "in" && direction !== "out" && direction !== "reset") return;
  const level = contents.getZoomLevel();
  const next = direction === "reset" ? 0 : zoomStep(level, direction);
  if (next !== level) contents.setZoomLevel(next);
}

function attachWheelZoom(contents) {
  contents.on("zoom-changed", (_event, direction) => stepZoom(contents, direction));
}

module.exports = { zoomStep, zoomKey, stepZoom, attachWheelZoom, ZOOM_STEP, ZOOM_MIN, ZOOM_MAX };
