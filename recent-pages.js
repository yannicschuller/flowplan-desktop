// Recently opened pages (flowplan-desktop#11) in the Dock menu (macOS) and
// the jump list of the taskbar button (Windows). The windows report what
// they show: a page of the instance (#page=<id>) that stayed open a moment,
// with the title the web app gives its window ("<page> · <workspace>",
// flowplan lib/tab-title.ts). Kept in config.json (`recentPages`, newest
// first, at most MAX_KEPT) and shown at most MAX_SHOWN at a time.
//
// Plain functions without Electron (test/features.mjs, test/security.mjs):
// what comes back from the file is checked again – only pages of a profile's
// own instance (guards.instancePageUrl), profiles that still exist, one line
// of title.
const { instancePageUrl } = require("./guards");
const { pageLink } = require("./deep-links");

const MAX_KEPT = 12;
const MAX_SHOWN = 8;
const MAX_TITLE = 80;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The page an address of the instance shows (#page=<id>, a record's
// #row=<id> with it), or null for the start page, a view (#inbox,
// #settings/…) or another origin.
function pageOf(url, origin) {
  const own = instancePageUrl(url, origin);
  if (!own) return null;
  const hash = new URLSearchParams(new URL(own).hash.slice(1));
  const page = hash.get("page");
  if (!page || !UUID.test(page)) return null;
  const row = hash.get("row");
  return { page: page.toLowerCase(), row: row && UUID.test(row) ? row.toLowerCase() : null };
}
// The address a recent page opens again: the page (and record) alone – no
// split view, thread or anything else the window had then.
function addressOf(origin, { page, row }) {
  const params = new URLSearchParams({ page });
  if (row) params.set("row", row);
  return `${new URL("/", origin).href}#${params}`;
}
// One line, without the workspace the web app adds (" · Flowplan", " · Team").
function cleanTitle(title) {
  let text = String(title || "")
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cut = text.lastIndexOf(" · ");
  if (cut > 0) text = text.slice(0, cut).trim();
  if (!text || text === "Flowplan") return "";
  const chars = [...text];
  return chars.length > MAX_TITLE ? `${chars.slice(0, MAX_TITLE - 1).join("")}…` : text;
}

// The kept list, checked: entries of existing profiles, pages of their own
// instance, one per page (the newest), newest first.
function recentOf(config, state) {
  const list = Array.isArray(config?.recentPages) ? config.recentPages : [];
  const profiles = new Map((state?.profiles || []).map((p) => [p.id, p]));
  const seen = new Set();
  const result = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const profile = profiles.get(entry.profile);
    const page = profile && pageOf(entry.url, profile.server);
    const title = cleanTitle(entry.title);
    if (!page || !title) continue;
    const key = `${profile.id} ${page.page} ${page.row || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ profile: profile.id, url: addressOf(profile.server, page), title, at: Number.isFinite(entry.at) ? entry.at : 0 });
    if (result.length >= MAX_KEPT) break;
  }
  return result;
}
// The list with a page just opened at the front (or the same list when it
// is no page of that profile's instance or has no title yet).
function addRecent(config, state, { profileId, url, title, at = Date.now() }) {
  const current = recentOf(config, state);
  const profile = (state?.profiles || []).find((p) => p.id === profileId);
  const page = profile && pageOf(url, profile.server);
  const clean = cleanTitle(title);
  if (!page || !clean) return current;
  const address = addressOf(profile.server, page);
  const rest = current.filter((e) => !(e.profile === profile.id && e.url === address));
  return [{ profile: profile.id, url: address, title: clean, at }, ...rest].slice(0, MAX_KEPT);
}
const forgetProfile = (config, state, profileId) => recentOf(config, state).filter((e) => e.profile !== profileId);

// What the Dock menu and the jump list show: the newest MAX_SHOWN, the
// profile's name after the title when there is more than one profile.
function shownRecent(config, state) {
  const many = (state?.profiles || []).length > 1;
  const names = new Map((state?.profiles || []).map((p) => [p.id, p.name || ""]));
  return recentOf(config, state)
    .slice(0, MAX_SHOWN)
    .map((e) => ({ ...e, label: many && names.get(e.profile) ? `${e.title} – ${names.get(e.profile)}` : e.title }));
}

// The jump list (Windows): "Zuletzt geöffnet" with the recent pages – each
// starts the app with its flowplan://open link, which a running app gets as
// second instance – and the profiles as tasks (--profile=<id>), as before.
// Items the person removed from the list are not offered again (Windows
// refuses the whole category otherwise).
function jumpList({ recent = [], profiles = [], execPath, t, removed = [] }) {
  const gone = new Set((removed || []).map((item) => `${item?.args ?? item?.arguments ?? ""}`));
  const pages = [];
  for (const e of recent) {
    const origin = new URL(e.url).origin;
    const page = pageOf(e.url, origin);
    if (!page) continue;
    const args = pageLink(origin, page.page, page.row || undefined);
    if (gone.has(args)) continue;
    pages.push({ type: "task", program: execPath, args, iconPath: execPath, iconIndex: 0, title: e.label || e.title, description: t("recent.openPage", e.title) });
  }
  const tasks = profiles.map((p) => ({
    type: "task",
    program: execPath,
    args: `--profile=${p.id}`,
    iconPath: execPath,
    iconIndex: 0,
    title: p.label,
    description: t("profiles.openProfile", p.name),
  }));
  return [...(pages.length ? [{ type: "custom", name: t("recent.title"), items: pages }] : []), ...(tasks.length ? [{ type: "tasks", items: tasks }] : [])];
}

module.exports = { MAX_KEPT, MAX_SHOWN, pageOf, addressOf, cleanTitle, recentOf, addRecent, forgetProfile, shownRecent, jumpList };
