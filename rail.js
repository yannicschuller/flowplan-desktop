// The instance rail (#12): with two profiles or more, a narrow strip on the
// left of the main window shows every instance (profile) as its initials
// with its unread count. Each instance has a view of its own in the main
// window (instance-views.js), kept loaded in the background, so switching
// is instant; one that has not been in front for a while is unloaded and
// loads again when it is picked.
//
// The decisions as plain functions without Electron, so test/features.mjs
// can run them with Node alone: when the rail shows, which views to unload,
// which profile a shortcut picks, the order after a drag, what the rail
// page gets to draw.

// The rail's width in the window (pages/rail.css draws to it).
const RAIL_WIDTH = 64;
// "Inaktive Instanzen entladen nach": minutes; 0 keeps them loaded.
const UNLOAD_CHOICES = [10, 30, 60, 240, 0];
const DEFAULT_UNLOAD = 30;
// Instances loaded in the background at the start besides the one in front
// (the others load when first picked): enough for an instant switch between
// the profiles one uses, without a dozen pages in memory.
const PRELOAD_MAX = 3;
// The renderers of the background views together (MB, app.getAppMetrics):
// above it the longest unused ones are unloaded first, before their time.
const MEMORY_BUDGET_MB = 1200;
// How often the rail asks an instance the active notifier does not watch.
const UNREAD_INTERVAL = 3 * 60_000;
const MAX_SHORTCUTS = 9;
// FLOWPLAN_RAIL_TIME_SCALE=<0.0001–1> shortens every wait of the rail in
// proportion (unloading, asking for unread counts) – for test/rail-app.mjs.
function timeScale(env = process.env) {
  const value = Number(env.FLOWPLAN_RAIL_TIME_SCALE);
  return Number.isFinite(value) && value >= 0.0001 && value <= 1 ? value : 1;
}

// Shown from the second profile on, unless switched off in the settings.
function railVisible(state, settings = {}) {
  return !!state && Array.isArray(state.profiles) && state.profiles.length >= 2 && settings.instanceRail !== false;
}
const unloadMinutes = (value) => (UNLOAD_CHOICES.includes(value) ? value : DEFAULT_UNLOAD);

// Which background views go now. `views`: [{ id, lastActive (ms), memoryMb? }]
// – loaded ones only; the active one never goes. First those idle longer
// than the setting, then (longest unused first) while the background views
// together are above the memory budget.
function viewsToUnload({ views = [], active = null, now = Date.now(), minutes = DEFAULT_UNLOAD, budgetMb = MEMORY_BUDGET_MB } = {}) {
  const background = views.filter((v) => v && v.id !== active);
  const idle = minutes > 0 ? background.filter((v) => now - (Number(v.lastActive) || 0) >= minutes * 60_000).map((v) => v.id) : [];
  const gone = new Set(idle);
  let total = background.filter((v) => !gone.has(v.id)).reduce((sum, v) => sum + (Number(v.memoryMb) || 0), 0);
  const oldestFirst = background.filter((v) => !gone.has(v.id)).sort((a, b) => (Number(a.lastActive) || 0) - (Number(b.lastActive) || 0));
  for (const v of oldestFirst) {
    if (total <= budgetMb) break;
    gone.add(v.id);
    total -= Number(v.memoryMb) || 0;
  }
  return [...gone];
}
// When the next unload check is due (ms from now): the soonest idle limit,
// at least a minute, at most ten minutes (memory is checked then too).
function nextUnloadCheck({ views = [], active = null, now = Date.now(), minutes = DEFAULT_UNLOAD } = {}) {
  let soonest = 10 * 60_000;
  if (minutes > 0)
    for (const v of views) if (v && v.id !== active) soonest = Math.min(soonest, (Number(v.lastActive) || 0) + minutes * 60_000 - now);
  return Math.max(60_000, soonest);
}

// ⌘⌥1–9 (macOS) / Ctrl+Alt+1–9: the nth profile of the rail.
function shortcutAccelerator(index) {
  return Number.isInteger(index) && index >= 0 && index < MAX_SHORTCUTS ? `CmdOrCtrl+Alt+${index + 1}` : null;
}
// The digit row of AZERTY keyboards, unshifted: & é " ' ( - è _ ç.
const AZERTY = ["&", "é", '"', "'", "(", "-", "è", "_", "ç"];
// A key press (Electron's before-input-event `input`) → the index 0–8, or
// null. On macOS by the key's place (⌥ turns 1 into ¡); elsewhere by the
// character typed, so AltGr – which Windows reports as Ctrl+Alt – keeps
// typing { [ ] } ² ³ on German, Polish and other layouts.
function shortcutIndex(input, platform = process.platform) {
  if (!input || input.type !== "keyDown" || input.shift || input.isAutoRepeat) return null;
  const digit = /^Digit([1-9])$/.exec(input.code || "");
  if (platform === "darwin") {
    if (!input.meta || !input.alt || input.control) return null;
    return digit ? Number(digit[1]) - 1 : null;
  }
  if (!input.control || !input.alt || input.meta) return null;
  if (/^[1-9]$/.test(input.key || "")) return Number(input.key) - 1;
  const azerty = AZERTY.indexOf(input.key);
  return azerty >= 0 && digit && Number(digit[1]) - 1 === azerty ? azerty : null;
}
function profileForShortcut(state, index) {
  if (!state || !Number.isInteger(index) || index < 0 || index >= MAX_SHORTCUTS) return null;
  return state.profiles[index] || null;
}

// Drag to reorder: the profile `id` moves to `index` (of the list without
// it); the active profile stays. An unknown id changes nothing.
function moveProfile(state, id, index) {
  const from = state.profiles.findIndex((p) => p.id === id);
  if (from < 0 || !Number.isInteger(index)) return state;
  const rest = state.profiles.filter((p) => p.id !== id);
  const to = Math.max(0, Math.min(rest.length, index));
  if (to === from) return state;
  return { ...state, profiles: [...rest.slice(0, to), state.profiles[from], ...rest.slice(to)] };
}

// Up to two letters for the rail: "Work" → "W", "Flowplan Team" → "FT",
// "notes.me" → "N"; the host when the name is empty.
function initials(name) {
  const words = String(name || "")
    .replace(/^https?:\/\//i, "")
    .split(/[\s._\-–/:]+/u)
    .filter((w) => /\p{L}|\p{N}/u.test(w));
  if (!words.length) return "?";
  const first = (w) => [...w.replace(/[^\p{L}\p{N}]/gu, "")][0] || "";
  const letters = words.length > 1 && words[0].length <= 24 && !/\./.test(String(name)) ? first(words[0]) + first(words[1]) : first(words[0]);
  return letters.toLocaleUpperCase() || "?";
}
// One of eight tile colours per profile, from its id (stable across names).
function hueOf(id) {
  let h = 0;
  for (const ch of String(id || "")) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % 8;
}
const unreadLabel = (n) => (Number.isInteger(n) && n > 0 ? (n > 99 ? "99+" : String(n)) : "");

// What the rail page draws: in profile order, with the shortcut's label.
// `unread`: Map id → count; `loaded`: Set of ids with a loaded view;
// `signedOut`: Set of ids whose instance answered 401/403.
function railItems(state, { unread = new Map(), loaded = new Set(), signedOut = new Set(), platform = process.platform } = {}) {
  const host = (server) => {
    try {
      return new URL(server).host;
    } catch {
      return "";
    }
  };
  return state.profiles.map((p, i) => ({
    id: p.id,
    name: p.name,
    host: host(p.server),
    initials: initials(p.name),
    hue: hueOf(p.id),
    // Signed out: no count (the instance does not say).
    unread: signedOut.has(p.id) ? "" : unreadLabel(unread.get(p.id)),
    count: !signedOut.has(p.id) && Number.isInteger(unread.get(p.id)) ? Math.max(0, unread.get(p.id)) : 0,
    active: p.id === state.activeProfile,
    loaded: loaded.has(p.id) || p.id === state.activeProfile,
    signedOut: signedOut.has(p.id),
    shortcut: i < MAX_SHORTCUTS ? (platform === "darwin" ? `⌘⌥${i + 1}` : `Ctrl+Alt+${i + 1}`) : "",
  }));
}
// The rail page's state from main.js, checked again on the page's side.
function cleanItems(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 20).map((item) => ({
    id: String(item?.id || "").slice(0, 32),
    name: String(item?.name || "").slice(0, 60),
    host: String(item?.host || "").slice(0, 253),
    initials: String(item?.initials || "?").slice(0, 4),
    hue: Number.isInteger(item?.hue) && item.hue >= 0 && item.hue < 8 ? item.hue : 0,
    unread: String(item?.unread || "").slice(0, 3),
    count: Number.isInteger(item?.count) && item.count > 0 ? item.count : 0,
    active: item?.active === true,
    loaded: item?.loaded === true,
    signedOut: item?.signedOut === true,
    shortcut: String(item?.shortcut || "").slice(0, 12),
  }));
}

// The view's place beside the rail in a window of `width` × `height`.
function layout(width, height, visible = true) {
  const rail = visible ? Math.min(RAIL_WIDTH, Math.max(0, width)) : 0;
  return { rail: { x: 0, y: 0, width: rail, height }, view: { x: rail, y: 0, width: Math.max(0, width - rail), height } };
}

// Memory per view: app.getAppMetrics() (KB) by the views' renderer pids.
// → { [profile id]: MB } and the total.
function memoryOf(metrics, pidOf) {
  const byPid = new Map();
  for (const m of Array.isArray(metrics) ? metrics : []) if (m && Number.isInteger(m.pid)) byPid.set(m.pid, m);
  const perView = {};
  let total = 0;
  for (const [id, pid] of Object.entries(pidOf || {})) {
    const m = byPid.get(pid);
    const kb = Number(m?.memory?.privateBytes || m?.memory?.workingSetSize || 0);
    const mb = Math.round(kb / 1024);
    perView[id] = mb;
    total += mb;
  }
  return { perView, total };
}

module.exports = {
  RAIL_WIDTH,
  UNLOAD_CHOICES,
  DEFAULT_UNLOAD,
  PRELOAD_MAX,
  MEMORY_BUDGET_MB,
  UNREAD_INTERVAL,
  MAX_SHORTCUTS,
  timeScale,
  railVisible,
  unloadMinutes,
  viewsToUnload,
  nextUnloadCheck,
  shortcutAccelerator,
  shortcutIndex,
  profileForShortcut,
  moveProfile,
  initials,
  hueOf,
  unreadLabel,
  railItems,
  cleanItems,
  layout,
  memoryOf,
};
