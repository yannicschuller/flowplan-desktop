// Watches the inbox of each account handed over by the web app
// (mail-watch.js) while the app runs – also with the window closed (tray /
// menu bar) or mail locked in the page. One IMAP connection per account
// over TLS 1.3 like the web app (port 993, the system's trusted
// certificates, the host name checked), with imapflow: the inbox opened
// read-only (EXAMINE, nothing is marked read), IDLE where the server has it
// (else imapflow's NOOP while idle, and a check every three minutes), a
// check every 15 minutes besides.
// Only ENVELOPE and FLAGS of new messages are fetched – never a body. A
// lost connection comes back after 5 s, 15 s, 30 s, 1, 2, 5, 10, then every
// 15 minutes; a refused sign-in waits for the page to hand over a new one
// (no retries that could lock the account at the provider).
//
// Plain Node: imapflow, the DNS lookup, the address check and the OAuth
// refresh are passed in, so test/mail-watch.mjs runs this against a local
// fake IMAP server.
const rules = require("./mail-watch-rules");

const CHECK_IDLE = 15 * 60_000;
const CHECK_POLL = 3 * 60_000;
// The newest new messages whose envelope is fetched per check.
const FETCH_MAX = 20;
const TLS_ERROR = /CERT|SELF_SIGNED|UNABLE_TO_|ERR_TLS|ERR_SSL|HOSTNAME|ALTNAME/;

// deps: ImapFlow, lookup(host) → addresses, store (mail-watch-store.js),
// refreshToken(entry) → { accessToken, refreshToken? } (OAuth), onNew(entry,
// envelopes, total), onChange(key), connectable(addresses) (default: public
// addresses only), tls (extra TLS options – the tests' CA; never
// rejectUnauthorized), timeScale (tests), setTimeout/clearTimeout.
function createMailWatcher(deps) {
  const watchers = new Map(); // key → watcher
  const scale = deps.timeScale || 1;
  const later = deps.setTimeout || setTimeout;
  const cancel = deps.clearTimeout || clearTimeout;
  const connectable = deps.connectable || rules.connectable;
  let paused = false;

  const changed = (w) => deps.onChange?.(w.key);
  function setState(w, state) {
    if (w.state === state) return;
    w.state = state;
    changed(w);
  }
  function schedule(w, delay) {
    cancel(w.timer);
    if (w.stopped || paused) return;
    w.timer = later(() => void connect(w), Math.max(0, delay * scale));
  }
  function closeClient(w) {
    cancel(w.checkTimer);
    cancel(w.countTimer);
    cancel(w.pollTimer);
    const client = w.client;
    w.client = null;
    if (!client) return;
    try {
      client.removeAllListeners("exists");
      client.removeAllListeners("flags");
      client.removeAllListeners("expunge");
    } catch {}
    Promise.resolve()
      .then(() => (client.usable ? client.logout() : client.close()))
      .catch(() => {
        try {
          client.close();
        } catch {}
      });
  }
  // A lost connection (or a failed attempt): again after the backoff.
  function lost(w, state = "offline") {
    closeClient(w);
    if (w.stopped) return;
    w.failures++;
    setState(w, state);
    schedule(w, state === "tls" ? rules.BACKOFF[rules.BACKOFF.length - 1] : rules.backoff(w.failures));
  }

  async function connect(w) {
    if (w.stopped || paused || w.client) return;
    const generation = ++w.generation;
    const current = () => !w.stopped && !paused && w.generation === generation;
    const entry = w.entry;
    setState(w, w.failures ? w.state : "connecting");
    let addresses;
    try {
      addresses = await deps.lookup(entry.imap.host);
    } catch {
      return current() && lost(w);
    }
    if (!current()) return;
    const checked = connectable(addresses);
    if (!checked.ok) {
      if (checked.reason === "dns") return lost(w);
      // A private or special-purpose address: never, until a new hand-over.
      return setState(w, "host");
    }
    let auth;
    if (entry.auth.kind === "password") auth = { user: entry.imap.user, pass: entry.auth.password };
    else {
      try {
        const tokens = await deps.refreshToken(entry);
        if (!current()) return;
        auth = { user: entry.imap.user, accessToken: tokens.accessToken };
      } catch (error) {
        if (!current()) return;
        // The refresh token is no longer good: the page signs in again.
        if (error?.code === "invalid_grant" || error?.code === "unauthorized_client" || error?.code === "invalid_client") return setState(w, "auth");
        return lost(w);
      }
    }
    const client = new deps.ImapFlow({
      // Exactly the checked address; the certificate is checked against
      // the host's name (SNI and the subject).
      host: checked.addresses[0],
      servername: entry.imap.host,
      port: rules.IMAP_PORT,
      secure: true,
      auth,
      tls: { ...(deps.tls || {}), rejectUnauthorized: true, minVersion: "TLSv1.3" },
      // Nothing of the conversation is logged (sign-in included).
      logger: false,
      emitLogs: false,
      disableCompression: true,
      maxIdleTime: 5 * 60_000 * scale,
      missingIdleCommand: "NOOP",
      connectionTimeout: 30_000,
      greetingTimeout: 15_000,
    });
    w.client = client;
    // Until the inbox is open, a failure is the attempt's own (below).
    let open = false;
    client.on("error", () => {});
    client.on("close", () => {
      if (open && w.client === client) lost(w);
    });
    try {
      await client.connect();
      if (w.client !== client) return;
      await client.mailboxOpen("INBOX", { readOnly: true });
      if (w.client !== client) return;
      open = true;
      client.on("exists", () => later(() => void check(w, client), 0));
      const recount = () => {
        cancel(w.countTimer);
        w.countTimer = later(() => void count(w, client), 1000 * Math.min(1, scale));
      };
      client.on("flags", recount);
      client.on("expunge", recount);
      await check(w, client);
      if (w.client !== client) return;
      w.failures = 0;
      setState(w, "watching");
      const every = client.capabilities?.has?.("IDLE") ? CHECK_IDLE : CHECK_POLL;
      const poll = () => {
        w.pollTimer = later(() => {
          if (w.client !== client) return;
          void check(w, client).finally(poll);
        }, every * scale);
      };
      poll();
    } catch (error) {
      if (w.client !== client) return;
      if (error?.authenticationFailed) {
        closeClient(w);
        return setState(w, "auth");
      }
      lost(w, TLS_ERROR.test(String(error?.code || "")) ? "tls" : "offline");
    }
  }

  // New messages since the last UID seen: their envelopes (the newest 20),
  // then the unread count. One check at a time per account.
  function check(w, client) {
    w.checking = (w.checking || Promise.resolve()).then(() => checkNow(w, client)).catch(() => {});
    return w.checking;
  }
  async function checkNow(w, client) {
    if (w.client !== client || !client.mailbox) return;
    const { profileId, accountId } = w.entry;
    const validity = String(client.mailbox.uidValidity ?? "");
    const mark = deps.store.mark(profileId, accountId);
    if (!mark || mark.uidValidity !== validity) {
      // The first look (or the folder was rebuilt): what is there now is not news.
      const next = Number(client.mailbox.uidNext) || 1;
      deps.store.setMark(profileId, accountId, { uidValidity: validity, lastUid: Math.max(0, next - 1) });
      return count(w, client);
    }
    const range = `${mark.lastUid + 1}:*`;
    const all = ((await client.search({ uid: range }, { uid: true })) || []).filter((uid) => uid > mark.lastUid);
    if (w.client !== client) return;
    if (all.length) {
      const unseen = ((await client.search({ uid: range, seen: false }, { uid: true })) || []).filter((uid) => uid > mark.lastUid).sort((a, b) => a - b);
      const newest = unseen.slice(-FETCH_MAX);
      const messages = [];
      if (newest.length)
        for await (const message of client.fetch(newest.join(","), { uid: true, envelope: true, flags: true }, { uid: true })) messages.push({ uid: message.uid, flags: message.flags, envelope: message.envelope });
      if (w.client !== client) return;
      deps.store.setMark(profileId, accountId, { uidValidity: validity, lastUid: Math.max(mark.lastUid, ...all) });
      const fresh = rules.freshOf(messages, mark.lastUid);
      if (fresh.length) deps.onNew?.(w.entry, fresh, Math.max(fresh.length, unseen.length));
    }
    return count(w, client);
  }
  async function count(w, client) {
    if (w.client !== client || !client.mailbox) return;
    try {
      const unseen = await client.search({ seen: false }, { uid: true });
      if (w.client !== client) return;
      const unread = Array.isArray(unseen) ? unseen.length : 0;
      if (unread !== w.unread) {
        w.unread = unread;
        changed(w);
      }
    } catch {}
  }

  function stop(key) {
    const w = watchers.get(key);
    if (!w) return;
    w.stopped = true;
    cancel(w.timer);
    closeClient(w);
    watchers.delete(key);
    deps.onChange?.(key);
  }
  return {
    // Starts (or restarts, with a new sign-in) the watch of one account.
    watch(entry) {
      const key = rules.keyOf(entry);
      stop(key);
      const w = { key, entry, client: null, timer: null, checkTimer: null, countTimer: null, pollTimer: null, failures: 0, state: "starting", unread: null, stopped: false, generation: 0, checking: null };
      watchers.set(key, w);
      void connect(w);
    },
    stop,
    stopAll() {
      for (const key of [...watchers.keys()]) stop(key);
    },
    // The computer sleeps or went offline: every connection closes; back,
    // they open again at once.
    pause() {
      if (paused) return;
      paused = true;
      for (const w of watchers.values()) {
        cancel(w.timer);
        w.generation++;
        closeClient(w);
        setState(w, "paused");
      }
    },
    resume() {
      if (!paused) return;
      paused = false;
      for (const w of watchers.values()) {
        w.failures = 0;
        if (w.state !== "auth" && w.state !== "host") schedule(w, 1000);
      }
    },
    // Ask again now (the page reported new mail, a click on the tray …).
    checkNow(key) {
      const w = watchers.get(key);
      if (w?.client) void check(w, w.client);
    },
    status(key) {
      const w = watchers.get(key);
      return w ? { state: w.state, unread: w.unread } : null;
    },
    keys: () => [...watchers.keys()],
    any: () => watchers.size > 0,
  };
}

module.exports = { createMailWatcher };
