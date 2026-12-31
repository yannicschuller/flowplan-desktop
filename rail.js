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
// `tiles`: Map id → { own, look } (rail-tiles.js); `presence`: Map id →
// { call, dnd } (the instance's last report); `offline`: Set of ids that
// cannot be reached now.
function railItems(state, { unread = new Map(), loaded = new Set(), signedOut = new Set(), tiles = new Map(), presence = new Map(), offline = new Set(), platform = process.platform } = {}) {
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
    tile: tileOf({ ...tiles.get(p.id), initials: initials(p.name), hue: hueOf(p.id) }),
    // The workspace in front there (its report), for the tooltip.
    workspace: typeof tiles.get(p.id)?.look?.name === "string" ? tiles.get(p.id).look.name.slice(0, 80) : "",
    status: statusOf({ offline: offline.has(p.id), signedOut: signedOut.has(p.id), call: presence.get(p.id)?.call === true, dnd: presence.get(p.id)?.dnd === true }),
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
    tile: cleanTile(item?.tile, String(item?.initials || "?").slice(0, 4), Number.isInteger(item?.hue) && item.hue >= 0 && item.hue < 8 ? item.hue : 0),
    status: STATUSES.includes(item?.status) ? item.status : "",
    workspace: String(item?.workspace || "").slice(0, 80),
    unread: String(item?.unread || "").slice(0, 3),
    count: Number.isInteger(item?.count) && item.count > 0 ? item.count : 0,
    active: item?.active === true,
    loaded: item?.loaded === true,
    signedOut: item?.signedOut === true,
    shortcut: String(item?.shortcut || "").slice(0, 12),
  }));
}

// ---- The tiles' look ----
// Each tile shows, first found: the profile's own choice (the profile
// settings: an emoji, a colour, an own image – kept on this computer), the
// look the instance reports through FlowplanDesktop.identity (Flowplan
// server 0.14.3+: the workspace's symbol on its accent), else the initials
// in the stable colour of hueOf. Status dots by the unread badge: offline
// (this computer's connection or the instance unreachable), in a call, do
// not disturb – about the signed-in person only.

// The eight colours of hueOf, as pages/rail.css draws them.
const HUES = ["#4146e6", "#0b7a6f", "#b4441f", "#7c3fd0", "#1d6fb8", "#a8336e", "#4d7a1a", "#5b5868"];
// The colours offered for an own tile (the same eight; their names in this
// order: COLOR_NAMES in pages/profiles-page.js).
const TILE_COLORS = HUES;
const HEX = /^#[0-9a-f]{6}$/;
const INK = "#1d1c22";
const MAX_SVG = 8_000; // characters of a symbol's data URL
const MAX_LOOK_IMAGE = 200_000; // bytes of a workspace image fetched from the instance
const MAX_OWN_IMAGE = 90_000; // characters of an own image's data URL (96 px, from the profile settings)
const MAX_PATH = 300;
// An emoji (with joiners, skin tones, flags, keycaps), at most 16 UTF-16
// units – the web app's own limit for symbols.
function isEmoji(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 16 &&
    /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[0-9#*]️?⃣|‍|️)+$/u.test(value) &&
    /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|⃣/u.test(value)
  );
}
const cleanColor = (value) => (typeof value === "string" && HEX.test(value.toLowerCase()) ? value.toLowerCase() : null);
// WCAG relative luminance; dark ink where it reads better than white.
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(((n >> 16) & 255) / 255) + 0.7152 * lin(((n >> 8) & 255) / 255) + 0.0722 * lin((n & 255) / 255);
}
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const inkOn = (hex) => (contrast(hex, "#ffffff") >= contrast(hex, INK) ? "light" : "dark");

// A symbol of the icon library as the web app draws it: an SVG data URL,
// small, without script, links, styles from elsewhere or embedded content.
// It is shown in an <img> only (where nothing in it runs or loads); checked
// anyway.
function cleanSvg(value) {
  if (typeof value !== "string" || value.length > MAX_SVG) return null;
  const m = /^data:image\/svg\+xml;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!m) return null;
  let text;
  try {
    text = Buffer.from(m[1], "base64").toString("utf8");
  } catch {
    return null;
  }
  if (!/^<svg[\s>]/.test(text) || !/<\/svg>\s*$/.test(text)) return null;
  if (/<(?:script|foreignObject|iframe|image|use|style|a)\b|<!|\bon[a-z]+\s*=|href|url\s*\(|@import|javascript:/i.test(text)) return null;
  return value;
}
// A path on the profile's own instance (the uploaded workspace image):
// absolute, nothing that leaves its origin. → the full address, or null.
function sameOriginPath(path, server) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > MAX_PATH || /[\\\s\u0000-\u001f]/.test(path)) return null;
  try {
    const origin = new URL(server).origin;
    const url = new URL(path, origin);
    return url.origin === origin && (url.protocol === "https:" || url.protocol === "http:") ? url.href : null;
  } catch {
    return null;
  }
}
// The instance's report (FlowplanDesktop.identity.report, contract version
// 1) checked field by field; null when it is not one.
function cleanIdentity(report, server) {
  if (!report || typeof report !== "object" || report.version !== 1) return null;
  const w = report.workspace;
  if (!w || typeof w !== "object") return null;
  const name = typeof w.name === "string" ? [...w.name.replace(/[\u0000-\u001f\u007f]/g, "")].slice(0, 80).join("") : "";
  const symbol = typeof w.icon === "string" && /^icon:[A-Za-z]{1,40}:#[0-9a-f]{6}$/.test(w.icon) ? w.icon : null;
  const look = {
    name,
    emoji: isEmoji(w.icon) ? w.icon : null,
    svg: symbol ? cleanSvg(w.iconSvg) : null,
    imageUrl: w.iconImage === undefined || w.iconImage === null ? null : sameOriginPath(w.iconImage, server),
    accent: cleanColor(w.accent),
  };
  if (w.iconImage !== undefined && w.iconImage !== null && !look.imageUrl) return null;
  return { look, call: report.call === true, dnd: report.dnd === true };
}
// The kind of image by its first bytes (never by what a server says).
function sniffImage(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(0);
  const at = (i, ...values) => values.every((v, j) => b[i + j] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  return null;
}
// A workspace image as fetched (bytes and Content-Type) → a data URL for
// the cache, or null: a raster type, by header and by its bytes, not too big.
function lookImage(bytes, contentType) {
  const type = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (!/^image\/(png|jpeg|webp|gif)$/.test(type) || !bytes || bytes.length === 0 || bytes.length > MAX_LOOK_IMAGE) return null;
  const sniffed = sniffImage(bytes);
  if (sniffed !== type) return null;
  return `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
}
// A data URL from the cache or the own choice, checked again (raster only).
function cleanImageUrl(value, max = MAX_LOOK_IMAGE * 1.4) {
  if (typeof value !== "string" || value.length > max) return null;
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!m) return null;
  return sniffImage(new Uint8Array(Buffer.from(m[2].slice(0, 24), "base64"))) === m[1] ? value : null;
}
// The own choice of a profile (profile settings): an emoji and/or a colour,
// or an image (PNG or JPEG, 96 px, made by the page). null: automatic.
function cleanOwnTile(choice) {
  if (!choice || typeof choice !== "object") return null;
  const own = {};
  if (isEmoji(choice.emoji)) own.emoji = choice.emoji;
  const color = cleanColor(choice.color);
  if (color) own.color = color;
  const image = typeof choice.image === "string" && /^data:image\/(png|jpeg);/.test(choice.image) ? cleanImageUrl(choice.image, MAX_OWN_IMAGE) : null;
  if (image) return { image };
  return Object.keys(own).length ? own : null;
}
// The tile: { kind: "image" | "emoji" | "symbol" | "initials", text, src,
// color (#rrggbb, the background), ink ("light" | "dark"), source ("own" |
// "workspace" | "auto") }. An own choice replaces the reported look as a
// whole; "Reset" goes back to the reported look, then the initials.
function tileOf({ own = null, look = null, initials: letters = "?", hue = 0 } = {}) {
  const base = HUES[hue] || HUES[0];
  const make = (kind, extra, color, source) => ({ kind, text: "", src: "", ...extra, color, ink: inkOn(color), source });
  const mine = cleanOwnTile(own);
  if (mine?.image) return make("image", { src: mine.image }, base, "own");
  if (mine) return mine.emoji ? make("emoji", { text: mine.emoji }, mine.color || base, "own") : make("initials", { text: letters }, mine.color, "own");
  if (look && typeof look === "object") {
    const color = cleanColor(look.accent) || base;
    const image = cleanImageUrl(look.image);
    if (image) return make("image", { src: image }, color, "workspace");
    if (isEmoji(look.emoji)) return make("emoji", { text: look.emoji }, color, "workspace");
    const svg = cleanSvg(look.svg);
    if (svg) return make("symbol", { src: svg }, color, "workspace");
    if (cleanColor(look.accent)) return make("initials", { text: letters }, color, "workspace");
  }
  return make("initials", { text: letters }, base, "auto");
}
// The one dot a tile shows: offline before a call before do not disturb.
// Signed out: no call or do-not-disturb (the instance says nothing).
function statusOf({ offline = false, call = false, dnd = false, signedOut = false } = {}) {
  if (offline) return "offline";
  if (signedOut) return "";
  if (call) return "call";
  return dnd ? "dnd" : "";
}
const STATUSES = ["", "offline", "call", "dnd"];
const TILE_KINDS = ["initials", "emoji", "symbol", "image"];
// A tile as the rail page gets it, checked again on its side.
function cleanTile(tile, letters = "?", hue = 0) {
  if (!tile || typeof tile !== "object" || !TILE_KINDS.includes(tile.kind)) return tileOf({ initials: letters, hue });
  const color = cleanColor(tile.color) || HUES[hue] || HUES[0];
  const out = { kind: tile.kind, text: "", src: "", color, ink: tile.ink === "dark" ? "dark" : "light", source: ["own", "workspace", "auto"].includes(tile.source) ? tile.source : "auto" };
  if (tile.kind === "initials") out.text = String(tile.text || letters).slice(0, 4) || "?";
  else if (tile.kind === "emoji") {
    if (!isEmoji(tile.text)) return tileOf({ initials: letters, hue });
    out.text = tile.text;
  } else {
    out.src = tile.kind === "symbol" ? cleanSvg(tile.src) : cleanImageUrl(tile.src);
    if (!out.src) return tileOf({ initials: letters, hue });
  }
  return out;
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
  HUES,
  TILE_COLORS,
  MAX_OWN_IMAGE,
  MAX_LOOK_IMAGE,
  isEmoji,
  inkOn,
  cleanSvg,
  sameOriginPath,
  cleanIdentity,
  sniffImage,
  lookImage,
  cleanImageUrl,
  cleanOwnTile,
  tileOf,
  statusOf,
  cleanTile,
  layout,
  memoryOf,
};
