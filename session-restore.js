// Where the app starts again (flowplan-desktop#15): with the setting
// "Fenster und Tabs wiederherstellen" / "Restore windows and tabs" on (the
// default), the main window opens the address it showed last – its page,
// record and split view (?split=<id>) – and the pages in windows of their
// own come back (page-windows.js); the web app brings back its tabs itself
// (flowplan lib/tab-store.ts) unless the bridge says restoreLayout: false.
// Switched off, the app starts on the instance's start page alone.
//
// The last address per profile is kept in config.json (`lastPage`).
// Plain functions without Electron (test/features.mjs): what comes from the
// file is checked again – only pages of the profile's own instance
// (guards.instancePageUrl), only profiles that still exist.
const { instancePageUrl } = require("./guards");

// The address the main window opens with, or null for the start page.
function startAddress(config, profile, { restore = true } = {}) {
  if (!restore || !profile) return null;
  const all = config && typeof config.lastPage === "object" && config.lastPage ? config.lastPage : {};
  const url = instancePageUrl(all[profile.id], profile.server);
  if (!url) return null;
  // The start page needs no restoring.
  const { pathname, search, hash } = new URL(url);
  return pathname === "/" && !search && !hash ? null : url;
}
// config.json's lastPage with this profile's address; other profiles' stay
// while they exist. An address not of the instance leaves it as it was.
function withLastPage(config, state, profileId, url) {
  const all = config && typeof config.lastPage === "object" && config.lastPage ? config.lastPage : {};
  const profiles = new Map((state?.profiles || []).map((p) => [p.id, p]));
  const next = {};
  for (const [id, value] of Object.entries(all)) {
    const profile = profiles.get(id);
    const own = profile && instancePageUrl(value, profile.server);
    if (own) next[id] = own;
  }
  const profile = profiles.get(profileId);
  const own = profile && instancePageUrl(url, profile.server);
  if (own) next[profileId] = own;
  return next;
}

module.exports = { startAddress, withLastPage };
