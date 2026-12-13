// The Electron side of "Available offline" (#14, offline-pages.js holds the
// decisions): remembers the pages each profile opens, answers the page's
// questions through the bridge (window.FlowplanDesktop.offline in
// preload.js), keeps the File menu's "Available offline" in step with the
// page in front, and picks the address a profile starts with.
//
// deps: readConfig(), writeConfig(patch), settings(), isOnline(),
// frontContents() → { contents, profile } of the window in front,
// getMenu() → the application menu.
const rules = require("./offline-pages");

function setupOfflineCopy(deps) {
  const reports = new Map(); // profile id → the page's last report (cleanReport)
  const pending = new Map(); // profile id → entry waiting to be saved
  let timer = null;

  const saved = () => rules.stateOf(deps.readConfig());
  const entryOf = (id) => pending.get(id) || saved()[id] || { last: null, recent: [], copy: null };
  function save(id, entry) {
    pending.set(id, entry);
    clearTimeout(timer);
    // Navigation is frequent: written together a moment later.
    timer = setTimeout(flush, 1500);
  }
  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!pending.size) return;
    const all = { ...saved() };
    for (const [id, entry] of pending) all[id] = entry;
    pending.clear();
    try {
      deps.writeConfig({ offlinePages: all });
    } catch {}
  }
  const limitBytes = () => rules.limitMb(deps.settings().offlineLimitMb) * rules.MB;

  // The menu item of the page in front: enabled only when its instance said
  // it keeps an offline copy and a page is open; checked when it is kept.
  function refreshMenu() {
    const item = deps.getMenu()?.getMenuItemById("offline-keep");
    if (!item) return;
    const front = deps.frontContents();
    const report = front ? reports.get(front.profile.id) : null;
    const page = front ? rules.pageIdOf(front.contents.getURL(), front.profile.server) : null;
    item.enabled = !!(report?.enabled && page);
    item.checked = !!(page && report?.keep.some((k) => k.kind === "page" && k.id === page));
  }

  return {
    // The main window of a profile (or a view of the rail): its pages count.
    track(w, profile) {
      const contents = w.webContents;
      const seen = (_event, url) => {
        const id = profile.id;
        const next = rules.visited(entryOf(id), url, profile.server);
        if (next !== entryOf(id)) save(id, next);
        refreshMenu();
      };
      contents.on("did-navigate", seen);
      contents.on("did-navigate-in-page", seen);
    },
    // The page's report: its copy is on (or off), what it keeps, sizes.
    report(profile, value) {
      if (!profile) return false;
      const report = rules.cleanReport(value);
      reports.set(profile.id, report);
      const entry = entryOf(profile.id);
      if (entry.copy !== report.enabled) save(profile.id, { ...entry, copy: report.enabled });
      refreshMenu();
      return true;
    },
    // What the page asks: the limit (bytes) and the pages the app wants kept
    // besides the person's own choice, most important first.
    pages(profile) {
      if (!profile) return { version: 1, limit: limitBytes(), pages: [] };
      const report = reports.get(profile.id);
      const pinned = (report?.keep || []).filter((k) => k.kind === "page").map((k) => k.id);
      const chosen = rules.selectOffline({ pinned, recent: entryOf(profile.id).recent, sizes: report?.sizes || {}, limit: limitBytes() });
      return { version: 1, limit: limitBytes(), pages: chosen.pages.filter((id) => !pinned.includes(id)) };
    },
    limit: limitBytes,
    // File → "Available offline": the page in front kept or released – the
    // page does it (its "Keep offline"), told by a window event.
    toggleFront(on) {
      const front = deps.frontContents();
      if (!front) return false;
      const page = rules.pageIdOf(front.contents.getURL(), front.profile.server);
      if (!page) return false;
      front.contents.send("flowplan:offline-keep", JSON.stringify({ kind: "page", id: page, on: on === true }));
      return true;
    },
    startUrl(profile, target) {
      if (!profile) return null;
      return rules.startUrl({ origin: profile.server, target, online: deps.isOnline(), entry: entryOf(profile.id) });
    },
    forgetProfile(id) {
      pending.delete(id);
      reports.delete(id);
      const all = saved();
      delete all[id];
      try {
        deps.writeConfig({ offlinePages: all });
      } catch {}
    },
    refreshMenu,
    flush,
  };
}

module.exports = { setupOfflineCopy };
