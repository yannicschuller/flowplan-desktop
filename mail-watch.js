// New mail while Flowplan is closed (flowplan's docs/specs/mail.md "Desktop
// watch", README "Mail notifications"): the Electron side.
//
// - The bridge (FlowplanDesktop.mailWatch, preload.js; every call only from
//   the main frame of the profile's own instance, main.js `handle` with
//   `instance`): status, enable (one account's sign-in, checked by
//   mail-watch-rules.js cleanHandover), disable, reset (the vault deleted,
//   signing out) and active (the page has mail unlocked and announces new
//   mail itself). Nothing that was handed over ever goes back to a page.
// - The sign-ins are kept encrypted with safeStorage (mail-watch-store.js);
//   without a key store the watch cannot be switched on.
// - mail-watcher.js keeps one IMAP connection per account while the app
//   runs; new mail shows as a system notification with sender and subject
//   (a click opens the mail in the profile's window), the unread mails of
//   the watched inboxes add to the number on the app's icon.
// - Microsoft accounts: the refresh token is redeemed here at the token
//   endpoint the page named (login.microsoftonline.com only), as the
//   single-page application the instance registered – with the instance's
//   origin, as the browser would. A rotated refresh token is kept.
const path = require("node:path");
const dns = require("node:dns");
const rules = require("./mail-watch-rules");
const { createMailWatchStore } = require("./mail-watch-store");
const { createMailWatcher } = require("./mail-watcher");

// deps: app, Notification, powerMonitor, isOnline(), userData, cipher
// (main.js captureCipher), t, findProfile(id), open(profileId, url),
// gate(profile) → promise of { silenced, userId, signedOut } (GET
// /api/chat/status with the profile's session), appQuiet(), systemQuiet(),
// changed() (the badge, the tray), ImapFlow (tests: a stand-in), fetch,
// lookup, connectable, tls, timeScale.
function setupMailWatch(deps) {
  const store = createMailWatchStore({ file: path.join(deps.userData, "mail-watch.json"), cipher: deps.cipher });
  const active = new Map(); // profile id → Set of webContents ids whose page announces mail itself
  const alive = new Set(); // shown notifications, kept until closed (GC)
  const gates = new Map(); // profile id → { at, value }
  let started = false;

  async function refreshToken(entry) {
    const profile = deps.findProfile(entry.profileId);
    if (!profile) throw Object.assign(new Error("no-profile"), { code: "no-profile" });
    const body = new URLSearchParams({ grant_type: "refresh_token", client_id: entry.auth.clientId, refresh_token: entry.auth.refreshToken, scope: rules.MICROSOFT_SCOPE });
    const response = await (deps.fetch || fetch)(entry.auth.tokenUrl, {
      method: "POST",
      // The instance registered the client as a single-page application:
      // Microsoft redeems its tokens only for a request from that origin.
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", Origin: new URL(profile.server).origin },
      body: body.toString(),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    let data = {};
    try {
      data = await response.json();
    } catch {}
    // Only the error code is kept: the description may echo the request.
    if (!response.ok || typeof data.access_token !== "string") throw Object.assign(new Error("oauth"), { code: typeof data.error === "string" ? data.error : `http_${response.status}` });
    if (typeof data.refresh_token === "string" && data.refresh_token && data.refresh_token !== entry.auth.refreshToken && data.refresh_token.length <= 8192) {
      const auth = { ...entry.auth, refreshToken: data.refresh_token };
      entry.auth = auth;
      try {
        store.updateAuth(entry.profileId, entry.accountId, auth);
      } catch {}
    }
    return { accessToken: data.access_token };
  }

  const watcher = createMailWatcher({
    // Loaded only once an account is watched.
    ImapFlow:
      deps.ImapFlow ||
      function ImapFlow(options) {
        return new (require("imapflow").ImapFlow)(options);
      },
    lookup: deps.lookup || ((host) => dns.promises.lookup(host, { all: true, verbatim: true })),
    connectable: deps.connectable,
    tls: deps.tls,
    timeScale: deps.timeScale,
    store,
    refreshToken,
    onNew: (entry, fresh, total) => void announce(entry, fresh, total),
    onChange: () => deps.changed?.(),
  });

  const pageActive = (profileId) => (active.get(profileId)?.size || 0) > 0;
  // The person's "Nicht stören" (chat status) and who is signed in, asked
  // at most once a minute per profile; unknown counts as not silenced.
  async function gateOf(profile) {
    const cached = gates.get(profile.id);
    if (cached && Date.now() - cached.at < 60_000) return cached.value;
    let value = null;
    try {
      value = await deps.gate(profile);
    } catch {}
    gates.set(profile.id, { at: Date.now(), value });
    return value;
  }
  async function announce(entry, fresh, total) {
    const profile = deps.findProfile(entry.profileId);
    if (!profile) return;
    if (pageActive(profile.id)) return;
    const gate = await gateOf(profile);
    if (!rules.shouldNotify({ pageActive: pageActive(profile.id), appQuiet: !!deps.appQuiet?.(), systemQuiet: !!deps.systemQuiet?.(), gate, userId: entry.userId })) return;
    for (const item of rules.presentMail(entry, profile.server, fresh, deps.t, total)) show(profile, item);
  }
  function show(profile, item) {
    const open = () => deps.open(profile.id, item.url);
    if (deps.Notification?.isSupported?.()) {
      const note = new deps.Notification({ title: item.title, body: item.body });
      alive.add(note);
      note.on("click", open);
      note.on("close", () => alive.delete(note));
      note.show();
      if (alive.size > 20) alive.delete(alive.values().next().value);
    }
    // For test/mail-watch-app.mjs (Linux CI has no notification server).
    deps.app?.emit?.("flowplan-mail-notification", { profile: profile.id, title: item.title, body: item.body, url: item.url, click: open });
  }

  function start() {
    if (started) return;
    started = true;
    for (const entry of store.list()) if (deps.findProfile(entry.profileId)) watcher.watch(entry);
    deps.powerMonitor?.on("suspend", () => watcher.pause());
    deps.powerMonitor?.on("resume", () => watcher.resume());
    deps.changed?.();
  }

  // ---- The bridge (FlowplanDesktop.mailWatch) ----

  const own = (profile, userId) => store.list().filter((e) => e.profileId === profile.id && (!userId || e.userId === userId));
  function statusFor(profile, userId) {
    const clean = typeof userId === "string" ? userId.toLowerCase() : "";
    // Another person is signed in on this profile now: the accounts of
    // whoever was before are no longer watched.
    if (/^[0-9a-f-]{36}$/.test(clean))
      for (const gone of store.removeOthers(profile.id, clean)) watcher.stop(rules.keyOf(gone));
    return {
      version: rules.VERSION,
      available: store.available(),
      accounts: own(profile, clean).map((e) => rules.publicState(e, watcher.status(rules.keyOf(e)))),
    };
  }
  function enable(profile, payload) {
    if (!store.available()) return { ok: false, error: "no-keystore" };
    const checked = rules.cleanHandover(payload, profile.id);
    if (!checked.ok) return { ok: false, error: checked.error };
    const entry = checked.entry;
    for (const gone of store.removeOthers(profile.id, entry.userId)) watcher.stop(rules.keyOf(gone));
    const before = store.get(profile.id, entry.accountId);
    if (!before && own(profile).length >= rules.MAX_ACCOUNTS) return { ok: false, error: "too-many" };
    // The same sign-in again (the page hands it over after unlocking): the
    // connection stays as it is.
    if (before && JSON.stringify(before) === JSON.stringify(entry) && watcher.status(rules.keyOf(entry))) return { ok: true };
    try {
      store.put(entry);
    } catch {
      return { ok: false, error: "no-keystore" };
    }
    watcher.watch(entry);
    deps.changed?.();
    return { ok: true };
  }
  function disable(profile, accountId) {
    if (typeof accountId !== "string" || !/^[a-z0-9]{1,32}$/.test(accountId)) return false;
    watcher.stop(`${profile.id}:${accountId}`);
    store.remove(profile.id, accountId);
    deps.changed?.();
    return true;
  }
  function forgetProfile(profileId) {
    for (const entry of store.list()) if (entry.profileId === profileId) watcher.stop(rules.keyOf(entry));
    store.removeProfile(profileId);
    active.delete(profileId);
    gates.delete(profileId);
    deps.changed?.();
  }
  // The page has mail unlocked and announces new mail itself (true), or
  // no longer (false). Ends with the page.
  function setActive(profile, contents, on) {
    const set = active.get(profile.id) || new Set();
    if (on === true) {
      if (!set.has(contents.id)) {
        set.add(contents.id);
        // Another page loads (not a step within this one): it says again.
        const navigated = (_event, _url, inPlace, mainFrame) => {
          if (mainFrame !== false && !inPlace) drop();
        };
        const drop = () => {
          active.get(profile.id)?.delete(contents.id);
          contents.removeListener("did-start-navigation", navigated);
        };
        contents.once("destroyed", drop);
        contents.on("did-start-navigation", navigated);
      }
    } else set.delete(contents.id);
    active.set(profile.id, set);
  }

  return {
    start,
    stop: () => watcher.stopAll(),
    status: statusFor,
    enable,
    disable,
    reset: (profile) => (forgetProfile(profile.id), true),
    setActive,
    forgetProfile,
    // The unread mails of the watched inboxes (the icon's number), only
    // for profiles that still exist.
    unreadTotal: () => rules.unreadTotal(store.list().filter((e) => deps.findProfile(e.profileId)).map((e) => watcher.status(rules.keyOf(e)))),
    // Keeps the app running in the tray on Windows and Linux.
    any: () => watcher.any(),
  };
}

module.exports = { setupMailWatch };
