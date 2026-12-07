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

function attachWheelZoom(contents) {
  contents.on("zoom-changed", (_event, direction) => {
    const level = contents.getZoomLevel();
    const next = zoomStep(level, direction);
    if (next !== level) contents.setZoomLevel(next);
  });
}

module.exports = { zoomStep, attachWheelZoom, ZOOM_STEP, ZOOM_MIN, ZOOM_MAX };
