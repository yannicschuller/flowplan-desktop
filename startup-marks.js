// How long the start takes (flowplan-desktop#15): a few marks in
// milliseconds since the process started – the app ready, the main window
// made and shown, the instance's first paint (reported by its page, the
// preload's PerformanceObserver) and the start cover gone. Kept in memory
// only; scripts/startup-time.mjs reads them from the running app
// (globalThis.flowplanStartup) to compare builds. Nothing is sent anywhere.
const started = Date.now() - Math.round(process.uptime() * 1000);
const marks = {};

// The first time only: later windows (another profile) do not count.
function mark(name, at = Date.now()) {
  if (typeof name !== "string" || name in marks || !Number.isFinite(at)) return;
  marks[name] = Math.max(0, Math.round(at - started));
}
const snapshot = () => ({ ...marks });

globalThis.flowplanStartup = snapshot;
module.exports = { mark, snapshot, started };
