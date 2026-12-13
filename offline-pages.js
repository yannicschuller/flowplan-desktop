// "Offline verfügbar" / "Available offline" (#14): what the desktop keeps of
// an instance beyond what is open. The copy itself is the web app's own
// offline copy (its service worker, Cache Storage and IndexedDB in the
// profile's session – Settings → Offline & devices in Flowplan); the app
// adds to it:
//
// - the pages and spaces marked „Offline behalten“ / "Keep offline" in the
//   web app (or "Available offline" in the app's File menu for the page in
//   front) and the 20 most recently used pages of each profile, with their
//   documents and images, up to a limit (Settings → Offline, 500 MB by
//   default) – handed to the page through window.FlowplanDesktop.offline;
// - a start without a network opens the last open page from that copy
//   instead of the start page (and the app's offline page only when there is
//   no copy); what was changed meanwhile the web app sends once the
//   connection is back (its offline queue).
//
// Remembered per profile in config.json (`offlinePages`): the last open
// address of its instance and the ids of the recently used pages – never
// titles or contents. Plain functions without Electron (test/features.mjs).

const MAX_RECENT = 20;
const LIMIT_CHOICES = [200, 500, 1000, 2000, 5000]; // MB
const DEFAULT_LIMIT = 500;
const MB = 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[a-z0-9]{1,32}$/;

const limitMb = (value) => (LIMIT_CHOICES.includes(value) ? value : DEFAULT_LIMIT);

// The page an address of the instance shows ("/#page=<id>&row=…"), or null.
function pageIdOf(url, origin) {
  try {
    const target = new URL(String(url));
    if (!origin || target.origin !== new URL(origin).origin || target.pathname !== "/") return null;
    const id = new URLSearchParams(target.hash.replace(/^#/, "")).get("page");
    return id && UUID.test(id) ? id.toLowerCase() : null;
  } catch {
    return null;
  }
}
// A page address worth starting with: the instance's own "/" with a page,
// nothing else (no sign-in, no API, no other site).
function startableUrl(url, origin) {
  const id = pageIdOf(url, origin);
  if (!id) return null;
  const target = new URL(url);
  return `${target.origin}/#page=${id}`;
}

// config.json's offlinePages, checked: { [profile id]: { last, recent: [ids], copy } }.
function stateOf(config = {}) {
  const saved = config && typeof config.offlinePages === "object" && config.offlinePages ? config.offlinePages : {};
  const result = {};
  for (const [id, entry] of Object.entries(saved)) {
    if (!ID.test(id) || !entry || typeof entry !== "object") continue;
    const recent = Array.isArray(entry.recent) ? [...new Set(entry.recent.filter((p) => typeof p === "string" && UUID.test(p)).map((p) => p.toLowerCase()))].slice(0, MAX_RECENT) : [];
    const last = typeof entry.last === "string" && entry.last.length <= 200 ? entry.last : null;
    result[id] = { last, recent, copy: entry.copy === true ? true : entry.copy === false ? false : null };
  }
  return result;
}
// A page was opened: newest first, at most 20, the last address remembered.
function visited(entry = {}, url, origin) {
  const id = pageIdOf(url, origin);
  if (!id) return entry;
  const recent = [id, ...(entry.recent || []).filter((p) => p !== id)].slice(0, MAX_RECENT);
  return { ...entry, recent, last: startableUrl(url, origin) };
}

// Which pages the copy keeps beyond the web app's own (pinned first, then
// the most recently used), within the limit: `sizes` are the bytes the page
// reported for a page's documents and images (unknown counts as 0 – the web
// app's own budget still holds). A page that does not fit is left out, a
// smaller one after it may still fit. → { pages, left, bytes }
function selectOffline({ pinned = [], recent = [], sizes = {}, limit = DEFAULT_LIMIT * MB, maxRecent = MAX_RECENT } = {}) {
  const size = (id) => {
    const n = Number(sizes[id]);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const pages = [];
  const left = [];
  const seen = new Set();
  let bytes = 0;
  const take = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    if (bytes + size(id) > limit) return void left.push(id);
    bytes += size(id);
    pages.push(id);
  };
  for (const id of pinned) take(String(id).toLowerCase());
  for (const id of recent.slice(0, maxRecent)) take(String(id).toLowerCase());
  return { pages, left, bytes };
}

// What the window loads at the start of a profile:
// - an address asked for (a notification, a link) wins;
// - without a network, the last open page – the web app's offline copy
//   answers it (the service worker answers "/" and the page draws from its
//   stored data); without a copy the load fails and the app's offline page
//   comes as before (fallback.js);
// - otherwise the instance's start page, as always.
function startUrl({ origin, target = null, online = true, entry = null } = {}) {
  if (!origin) return null;
  if (target) return target;
  if (!online && entry && entry.copy !== false) {
    const last = startableUrl(entry.last, origin);
    if (last) return last;
  }
  return origin;
}

// What the page reports about its copy (window.FlowplanDesktop.offline
// .report): checked, only flags, ids and numbers.
function cleanReport(value) {
  const v = value && typeof value === "object" ? value : {};
  const keep = Array.isArray(v.keep)
    ? v.keep
        .filter((k) => k && (k.kind === "page" || k.kind === "space") && typeof k.id === "string" && UUID.test(k.id))
        .slice(0, 500)
        .map((k) => ({ kind: k.kind, id: k.id.toLowerCase() }))
    : [];
  const sizes = {};
  if (v.sizes && typeof v.sizes === "object")
    for (const [id, n] of Object.entries(v.sizes).slice(0, 2000)) if (UUID.test(id) && Number.isFinite(n) && n >= 0) sizes[id.toLowerCase()] = Math.round(n);
  return { enabled: v.enabled === true, keep, sizes };
}

module.exports = { MAX_RECENT, LIMIT_CHOICES, DEFAULT_LIMIT, MB, limitMb, pageIdOf, startableUrl, stateOf, visited, selectOffline, startUrl, cleanReport };
