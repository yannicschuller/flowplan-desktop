// New mail while Flowplan is closed (mail-watch*.js, mail-watcher.js): the
// hand-over's checks, the encrypted store, the watcher against a local fake
// IMAP server (test/fake-imap.mjs, TLS with a throwaway certificate) and
// the bridge's glue – with Node alone, no Electron, no network.
// Usage: node test/mail-watch.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { FakeImap } from "./fake-imap.mjs";
import { hasOpenssl, selfSigned } from "./certificate-fixtures.mjs";

const require = createRequire(import.meta.url);
const root = new URL("..", import.meta.url).pathname;
const rules = require("../mail-watch-rules.js");
const { createMailWatchStore } = require("../mail-watch-store.js");
const { createMailWatcher } = require("../mail-watcher.js");
const { setupMailWatch } = require("../mail-watch.js");
const { ImapFlow } = require("imapflow");
const strings = require("../strings.js");

const USER = "0b6f3c1e-8d2a-4c55-9a77-2f1e0c3d4b5a";
const OTHER = "7d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const HOST = "imap.mail.example.com";
const t = (key, ...args) => strings.t(key, ...args);
strings.setLocale("en");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await wait(20);
  }
  assert.fail(`timed out: ${what}`);
}
const handover = (patch = {}) => ({
  version: 1,
  userId: USER,
  accountId: "abc123",
  label: "Work",
  email: "me@example.com",
  imap: { host: HOST, port: 993, user: "me@example.com" },
  auth: { kind: "password", password: "app-password-1" },
  ...patch,
});
// A stand-in for safeStorage: reversible, and never the plain text.
const cipher = {
  available: true,
  encrypt: (text) => Buffer.from(Buffer.from(text, "utf8").map((b) => b ^ 0x5a)),
  decrypt: (buffer) => Buffer.from(Buffer.from(buffer).map((b) => b ^ 0x5a)).toString("utf8"),
};

// ---- The hand-over ----
{
  const good = rules.cleanHandover({ ...handover(), extra: "dropped" }, "p1");
  assert.equal(good.ok, true);
  assert.deepEqual(good.entry, { profileId: "p1", userId: USER, accountId: "abc123", label: "Work", imap: { host: HOST, port: 993, user: "me@example.com" }, auth: { kind: "password", password: "app-password-1" } });
  assert.equal(rules.cleanHandover({ ...handover(), imap: { host: "IMAP.Mail.Example.com.", port: 993, user: "me" } }, "p1").entry.imap.host, HOST, "lower case, no trailing dot");
  const oauth = rules.cleanHandover(
    handover({ auth: { kind: "oauth", provider: "microsoft", refreshToken: "rt-1", clientId: "0B6F3C1E-8D2A-4C55-9A77-2F1E0C3D4B5A", tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token" }, imap: { host: "outlook.office365.com", port: 993, user: "me@example.com" } }),
    "p1",
  );
  assert.equal(oauth.ok, true);
  assert.equal(oauth.entry.auth.clientId, "0b6f3c1e-8d2a-4c55-9a77-2f1e0c3d4b5a");
  const refused = (patch, error) => assert.equal(rules.cleanHandover(handover(patch), "p1").error, error, JSON.stringify(patch));
  refused({ version: 2 }, "version");
  refused({ userId: "nobody" }, "user");
  refused({ accountId: "all" }, "account");
  refused({ accountId: "ABC" }, "account");
  for (const host of ["localhost", "mail.local", "imap.internal", "box.lan", "127.0.0.1", "10.0.0.5", "[::1]", "nodot", "a..b.com", "1.2.3.4", ""]) refused({ imap: { host, port: 993, user: "me" } }, "host");
  refused({ imap: { host: HOST, port: 143, user: "me" } }, "port");
  refused({ imap: { host: HOST, port: 993, user: "me\r\nA1 LOGOUT" } }, "login");
  refused({ auth: { kind: "password", password: "" } }, "auth");
  refused({ auth: { kind: "password", password: "x\r\ny" } }, "auth");
  refused({ auth: { kind: "password", password: "x".repeat(9000) } }, "auth");
  refused({ auth: { kind: "oauth", provider: "google", refreshToken: "r", clientId: USER, tokenUrl: "https://oauth2.googleapis.com/token" } }, "auth");
  refused({ auth: { kind: "oauth", provider: "microsoft", refreshToken: "r", clientId: USER, tokenUrl: "https://evil.example/common/oauth2/v2.0/token" } }, "auth");
  refused({ auth: { kind: "oauth", provider: "microsoft", refreshToken: "r", clientId: USER, tokenUrl: "http://login.microsoftonline.com/common/oauth2/v2.0/token" } }, "auth");
  refused({ auth: { kind: "oauth", provider: "microsoft", refreshToken: "r", clientId: "x", tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token" } }, "auth");
  assert.equal(rules.cleanHandover(null, "p1").ok, false);
  assert.equal(rules.cleanHandover([], "p1").ok, false);
  // Addresses: only public ones, every one of them.
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "2001:db8::1", "224.0.0.1"]) assert.equal(rules.publicAddress(ip), null, ip);
  for (const ip of ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946", "::ffff:93.184.216.34"]) assert.ok(rules.publicAddress(ip), ip);
  assert.deepEqual(rules.connectable([{ address: "93.184.216.34" }]), { ok: true, addresses: ["93.184.216.34"] });
  assert.deepEqual(rules.connectable([{ address: "93.184.216.34" }, { address: "10.0.0.1" }]), { ok: false, reason: "address" }, "one private address refuses the host");
  assert.deepEqual(rules.connectable([]), { ok: false, reason: "dns" });
  // What the page may learn: never the sign-in.
  assert.deepEqual(rules.publicState(good.entry, { state: "watching", unread: 3 }), { accountId: "abc123", state: "watching", unread: 3 });
  console.log("✔ Übergabe geprüft: Felder, Host, Port, Anmeldung");
}

// ---- Notifications ----
{
  const entry = rules.cleanHandover(handover(), "p1").entry;
  const mail = (uid, name, subject, address = `${name.toLowerCase()}@example.com`) => ({ uid, flags: new Set(), envelope: { from: [{ name, address }], subject } });
  const items = rules.presentMail(entry, "https://flowplan.example.com", [mail(5, "Ada", "Hi"), mail(6, "Bob", ""), mail(7, "", "Third", "zed@example.com"), mail(8, "Cy", "Four")], t, 6);
  assert.equal(items.length, 4);
  assert.deepEqual(items[0], { title: "Bob", body: "(no subject)", url: "https://flowplan.example.com/#mail/abc123/INBOX/6" });
  assert.equal(items[1].title, "zed@example.com", "no name: the address");
  assert.deepEqual(items[3], { title: "Work", body: "3 more new mails", url: "https://flowplan.example.com/#mail/abc123/INBOX" });
  assert.equal(rules.presentMail(entry, "https://flowplan.example.com", [5, 6, 7, 8].map((uid) => mail(uid, "Ada", "Hi")), t).at(-1).body, "1 more new mail");
  assert.deepEqual(rules.freshOf([{ uid: 3, flags: new Set() }, { uid: 5, flags: new Set(["\\Seen"]) }, { uid: 6, flags: new Set() }], 3).map((m) => m.uid), [6]);
  assert.equal(rules.shouldNotify({}), true);
  assert.equal(rules.shouldNotify({ pageActive: true }), false, "the page announces it itself");
  assert.equal(rules.shouldNotify({ appQuiet: true }), false);
  assert.equal(rules.shouldNotify({ systemQuiet: true }), false);
  assert.equal(rules.shouldNotify({ gate: { silenced: true } }), false);
  assert.equal(rules.shouldNotify({ gate: null }), true, "unknown: not silenced");
  assert.equal(rules.shouldNotify({ gate: { signedOut: true } }), false);
  assert.equal(rules.shouldNotify({ gate: { silenced: false, userId: OTHER }, userId: USER }), false, "another person is signed in now");
  assert.equal(rules.shouldNotify({ gate: { silenced: false, userId: USER.toUpperCase() }, userId: USER }), true);
  assert.deepEqual(rules.gateOf({ silenced: true, userId: USER }), { silenced: true, userId: USER, signedOut: false });
  assert.equal(rules.gateOf({ dndUntil: Date.now() + 60_000 }).silenced, true);
  assert.equal(rules.gateOf({ userId: "x" }).userId, null);
  assert.equal(rules.unreadTotal([{ unread: 2 }, { unread: null }, { unread: 5 }, null]), 7);
  console.log("✔ Benachrichtigungen: drei und „weitere“, Nicht stören, andere Person");
}

// ---- The store ----
{
  const dir = mkdtempSync(join(tmpdir(), "flowplan-mail-watch-"));
  const file = join(dir, "mail-watch.json");
  const store = createMailWatchStore({ file, cipher });
  const entry = rules.cleanHandover(handover(), "p1").entry;
  store.put(entry);
  store.put({ ...entry, accountId: "def456" });
  store.put({ ...entry, profileId: "p2", userId: OTHER });
  const text = readFileSync(file, "utf8");
  assert.doesNotMatch(text, /app-password-1|me@example\.com|imap\.mail/, "nothing readable in the file");
  assert.equal(JSON.parse(text).encrypted, true);
  const again = createMailWatchStore({ file, cipher });
  assert.equal(again.list().length, 3);
  assert.equal(again.get("p1", "abc123").auth.password, "app-password-1");
  again.setMark("p1", "abc123", { uidValidity: "1", lastUid: 7 });
  assert.deepEqual(createMailWatchStore({ file, cipher }).mark("p1", "abc123"), { uidValidity: "1", lastUid: 7 });
  again.updateAuth("p1", "def456", { kind: "password", password: "new" });
  assert.equal(createMailWatchStore({ file, cipher }).get("p1", "def456").auth.password, "new");
  again.remove("p1", "abc123");
  assert.equal(again.get("p1", "abc123"), null);
  assert.equal(again.mark("p1", "abc123"), null, "its mark goes with it");
  assert.deepEqual(again.removeOthers("p2", USER).map((e) => e.userId), [OTHER]);
  assert.equal(again.list().length, 1);
  again.removeProfile("p1");
  assert.equal(again.list().length, 0);
  assert.equal(existsSync(file), false, "nothing left: no file");
  // Without a key store nothing is kept.
  const none = createMailWatchStore({ file, cipher: { available: false } });
  assert.equal(none.available(), false);
  assert.throws(() => none.put(entry), /no-keystore/);
  assert.equal(existsSync(file), false);
  // A file another key store wrote (or a damaged one) is removed.
  writeFileSync(file, JSON.stringify({ v: 1, encrypted: true, data: "AAAA" }));
  assert.deepEqual(createMailWatchStore({ file, cipher }).list(), []);
  assert.equal(existsSync(file), false);
  console.log("✔ Zugangsdaten nur verschlüsselt, entfernt beim Ausschalten, Abmelden, Löschen");
}

// ---- The watcher against a fake IMAP server ----
if (!hasOpenssl()) console.log("  (no openssl: the IMAP tests were skipped)");
else {
  const { key: tlsKey, cert } = selfSigned(HOST, [`DNS:${HOST}`]);
  const server = new FakeImap({ user: "me@example.com", password: "app-password-1", token: "access-1", key: tlsKey, cert });
  await server.start();
  server.deliver({ from: "Old <old@example.com>", subject: "Already there" });
  const dir = mkdtempSync(join(tmpdir(), "flowplan-mail-watch-"));
  const store = createMailWatchStore({ file: join(dir, "mail-watch.json"), cipher });
  const arrivals = [];
  const changes = [];
  const lookups = [];
  let refreshes = 0;
  // A small port of the test server: connect to it, whatever the address.
  const PortFlow = function (options) {
    assert.equal(options.host, "127.0.0.1", "exactly the checked address");
    assert.equal(options.servername, HOST, "the certificate checked against the host's name");
    assert.equal(options.tls.rejectUnauthorized, true);
    assert.equal(options.logger, false, "nothing logged");
    return new ImapFlow({ ...options, port: server.port });
  };
  const watcher = createMailWatcher({
    ImapFlow: PortFlow,
    lookup: async (host) => (lookups.push(host), [{ address: "127.0.0.1", family: 4 }]),
    // The tests' server is on loopback: allowed here only.
    connectable: (addresses) => ({ ok: true, addresses: addresses.map((a) => a.address) }),
    tls: { ca: cert },
    timeScale: 0.002,
    store,
    refreshToken: async (entry) => {
      refreshes++;
      if (entry.auth.refreshToken === "expired") throw Object.assign(new Error("oauth"), { code: "invalid_grant" });
      return { accessToken: "access-1" };
    },
    onNew: (entry, fresh, total) => arrivals.push({ account: entry.accountId, fresh, total }),
    onChange: (key) => changes.push(key),
  });
  const entry = rules.cleanHandover(handover(), "p1").entry;
  store.put(entry);
  watcher.watch(entry);
  const key = rules.keyOf(entry);
  await until(() => watcher.status(key)?.state === "watching", "watching");
  assert.deepEqual(lookups, [HOST]);
  assert.equal(watcher.status(key).unread, 1);
  assert.equal(arrivals.length, 0, "what was there is not news");
  assert.ok(server.log.includes("(EXAMINE INBOX)"), "read-only: nothing is marked read");
  server.deliver({ from: "Ada Lovelace <ada@example.com>", subject: "Engine notes" });
  await until(() => arrivals.length === 1, "the new mail announced");
  assert.equal(arrivals[0].fresh[0].envelope.subject, "Engine notes");
  assert.equal(rules.senderOf(arrivals[0].fresh[0].envelope), "Ada Lovelace");
  await until(() => watcher.status(key).unread === 2, "unread 2");
  // Read elsewhere: the count follows.
  server.markSeen(2);
  await until(() => watcher.status(key).unread === 1, "unread 1 after reading");
  // A lost connection comes back; what came meanwhile is announced once.
  server.dropAll();
  server.deliver({ from: "Bob <bob@example.com>", subject: "While away" });
  await until(() => arrivals.length === 2, "announced after the reconnect");
  assert.equal(arrivals[1].fresh[0].envelope.subject, "While away");
  await until(() => watcher.status(key).state === "watching", "watching again");
  // A seen one is no news.
  server.deliver({ from: "Cy <cy@example.com>", subject: "Read already", seen: true });
  server.deliver({ from: "Dee <dee@example.com>", subject: "Unread" });
  await until(() => arrivals.length === 3, "the unread one");
  assert.deepEqual(arrivals[2].fresh.map((m) => m.envelope.subject), ["Unread"]);
  assert.equal(server.log.includes("(BODY ASKED)"), false, "never a body");
  // A restart (the app quit and started): only mail since is news.
  watcher.stop(key);
  server.deliver({ from: "Eve <eve@example.com>", subject: "While closed" });
  watcher.watch(entry);
  await until(() => arrivals.length === 4, "announced after a restart");
  assert.equal(arrivals[3].fresh[0].envelope.subject, "While closed");
  watcher.stop(key);
  assert.equal(watcher.status(key), null);

  // A wrong password: no retries (the provider could lock the account).
  const wrong = { ...entry, accountId: "wrong1", auth: { kind: "password", password: "nope" } };
  store.put(wrong);
  server.authFailures = 0;
  watcher.watch(wrong);
  await until(() => watcher.status(rules.keyOf(wrong))?.state === "auth", "auth state");
  await wait(300);
  assert.equal(server.authFailures, 1, "asked once");
  watcher.stop(rules.keyOf(wrong));

  // OAuth: a fresh access token (XOAUTH2); a refused refresh token waits for the page.
  const oauth = { ...entry, accountId: "oauth1", auth: { kind: "oauth", provider: "microsoft", refreshToken: "rt", clientId: USER, tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token" } };
  store.put(oauth);
  watcher.watch(oauth);
  await until(() => watcher.status(rules.keyOf(oauth))?.state === "watching", "oauth watching");
  assert.ok(refreshes >= 1);
  watcher.stop(rules.keyOf(oauth));
  const expired = { ...oauth, accountId: "oauth2", auth: { ...oauth.auth, refreshToken: "expired" } };
  watcher.watch(expired);
  await until(() => watcher.status(rules.keyOf(expired))?.state === "auth", "oauth refused");
  watcher.stop(rules.keyOf(expired));

  // A certificate for another name: refused, tried again only after 15 minutes.
  const strange = selfSigned("other.example.com", ["DNS:other.example.com"]);
  const impostor = new FakeImap({ user: "me@example.com", password: "app-password-1", key: strange.key, cert: strange.cert });
  await impostor.start();
  const tlsWatcher = createMailWatcher({
    ImapFlow: function (options) {
      return new ImapFlow({ ...options, port: impostor.port });
    },
    lookup: async () => [{ address: "127.0.0.1" }],
    connectable: (addresses) => ({ ok: true, addresses: addresses.map((a) => a.address) }),
    tls: { ca: strange.cert },
    store,
    refreshToken: async () => ({}),
  });
  tlsWatcher.watch(entry);
  await until(() => tlsWatcher.status(key)?.state === "tls", "tls refused");
  assert.equal(impostor.logins, 0, "no password sent to it");
  tlsWatcher.stopAll();
  await impostor.close();

  // The real address check: loopback is no mail server on the internet.
  const strict = createMailWatcher({ ImapFlow: PortFlow, lookup: async () => [{ address: "127.0.0.1" }], store, refreshToken: async () => ({}) });
  strict.watch(entry);
  await until(() => strict.status(key)?.state === "host", "private address refused");
  strict.stopAll();

  // Sleep and wake: closed, then back.
  watcher.watch(entry);
  await until(() => watcher.status(key)?.state === "watching", "watching before sleep");
  watcher.pause();
  assert.equal(watcher.status(key).state, "paused");
  watcher.resume();
  await until(() => watcher.status(key)?.state === "watching", "watching after waking");
  watcher.stopAll();
  await server.close();
  console.log("✔ Posteingang per IMAP IDLE: neue Mails, ungelesen, Wiederverbindung, falsches Passwort, OAuth, Zertifikat, private Adressen");
}

// ---- The bridge's glue (mail-watch.js) ----
{
  const dir = mkdtempSync(join(tmpdir(), "flowplan-mail-watch-"));
  const app = new EventEmitter();
  const shown = [];
  app.on("flowplan-mail-notification", (n) => shown.push(n));
  const profile = { id: "p1", server: "https://flowplan.example.com" };
  const opened = [];
  let gate = { silenced: false, userId: USER, signedOut: false };
  let changed = 0;
  const fetched = [];
  const watch = setupMailWatch({
    app,
    userData: dir,
    cipher,
    t,
    findProfile: (id) => (id === "p1" ? profile : null),
    open: (id, url) => opened.push([id, url]),
    gate: async () => gate,
    changed: () => changed++,
    // No connection in this part: the lookup fails, the watcher waits.
    lookup: async () => {
      throw new Error("offline");
    },
    timeScale: 1000,
    fetch: async (url, init) => {
      fetched.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ access_token: "at", refresh_token: "rt-2" }) };
    },
  });
  watch.start();
  assert.deepEqual(watch.status(profile, USER), { version: 1, available: true, accounts: [] });
  assert.deepEqual(watch.enable(profile, { ...handover(), imap: { host: "localhost", port: 993, user: "me" } }), { ok: false, error: "host" });
  assert.deepEqual(watch.enable(profile, handover()), { ok: true });
  const state = watch.status(profile, USER);
  assert.equal(state.accounts.length, 1);
  assert.deepEqual(Object.keys(state.accounts[0]).sort(), ["accountId", "state", "unread"], "never the sign-in");
  assert.doesNotMatch(JSON.stringify(state), /app-password-1/);
  assert.ok(watch.any());
  assert.ok(changed > 0, "the tray and badge follow");
  // Another person signs in on this profile: the accounts of the one before go.
  assert.deepEqual(watch.status(profile, OTHER).accounts, []);
  assert.deepEqual(watch.status(profile, USER).accounts, []);
  assert.deepEqual(watch.enable(profile, handover()), { ok: true });
  assert.equal(watch.disable(profile, "abc123"), true);
  assert.deepEqual(watch.status(profile, USER).accounts, []);
  assert.equal(watch.disable(profile, "../x"), false);
  assert.deepEqual(watch.enable(profile, handover()), { ok: true });
  watch.reset(profile);
  assert.deepEqual(watch.status(profile, USER).accounts, []);
  assert.equal(existsSync(join(dir, "mail-watch.json")), false, "the vault deleted or signed out: nothing kept");
  // Without a key store it cannot be switched on.
  const plain = setupMailWatch({ app, userData: dir, cipher: { available: false }, t, findProfile: () => profile, open() {}, gate: async () => null });
  assert.deepEqual(plain.status(profile, USER).available, false);
  assert.deepEqual(plain.enable(profile, handover()), { ok: false, error: "no-keystore" });
  watch.stop();

  // Notifications through the glue, with a fake IMAP server.
  if (hasOpenssl()) {
    const { key: tlsKey, cert } = selfSigned(HOST, [`DNS:${HOST}`]);
    const server = new FakeImap({ user: "me@example.com", password: "app-password-1", key: tlsKey, cert });
    await server.start();
    const dir2 = mkdtempSync(join(tmpdir(), "flowplan-mail-watch-"));
    const contents = Object.assign(new EventEmitter(), { id: 7 });
    let appQuiet = false;
    const live = setupMailWatch({
      app,
      userData: dir2,
      cipher,
      t,
      findProfile: (id) => (id === "p1" ? profile : null),
      open: (id, url) => opened.push([id, url]),
      gate: async () => gate,
      appQuiet: () => appQuiet,
      ImapFlow: function (options) {
        return new ImapFlow({ ...options, port: server.port });
      },
      lookup: async () => [{ address: "127.0.0.1" }],
      connectable: (addresses) => ({ ok: true, addresses: addresses.map((a) => a.address) }),
      tls: { ca: cert },
      timeScale: 0.002,
    });
    live.start();
    assert.deepEqual(live.enable(profile, handover()), { ok: true });
    await until(() => live.status(profile, USER).accounts[0]?.state === "watching", "glue watching");
    // The same sign-in again (the page after unlocking): the connection stays.
    assert.deepEqual(live.enable(profile, handover()), { ok: true });
    assert.equal(live.status(profile, USER).accounts[0].state, "watching", "not restarted");
    server.deliver({ from: "Ada <ada@example.com>", subject: "Hello" });
    await until(() => shown.length === 1, "a notification");
    assert.equal(shown[0].title, "Ada");
    assert.equal(shown[0].body, "Hello");
    shown[0].click();
    assert.deepEqual(opened.at(-1), ["p1", "https://flowplan.example.com/#mail/abc123/INBOX/1"]);
    await until(() => live.unreadTotal() === 1, "the icon's number");
    // The page has mail unlocked and announces it itself: no duplicate.
    live.setActive(profile, contents, true);
    server.deliver({ from: "Bob <bob@example.com>", subject: "Second" });
    await until(() => live.unreadTotal() === 2, "counted");
    await wait(100);
    assert.equal(shown.length, 1, "not while the page announces mail");
    // The page went: the app announces again.
    contents.emit("destroyed");
    server.deliver({ from: "Cy <cy@example.com>", subject: "Third" });
    await until(() => shown.length === 2, "announced again");
    // The app's own "Nicht stören": held (the chat status' is rules.shouldNotify's, above).
    appQuiet = true;
    server.deliver({ from: "Dee <dee@example.com>", subject: "Quiet" });
    await until(() => live.unreadTotal() === 4, "counted while quiet");
    await wait(100);
    assert.equal(shown.length, 2, "not during Do Not Disturb");
    live.stop();
    await server.close();
  }
  // Microsoft: the refresh token redeemed with the instance's origin, the rotated one kept.
  {
    const dir3 = mkdtempSync(join(tmpdir(), "flowplan-mail-watch-"));
    let lookedUp = false;
    const oauthWatch = setupMailWatch({
      app,
      userData: dir3,
      cipher,
      t,
      findProfile: () => profile,
      open() {},
      gate: async () => null,
      lookup: async () => ((lookedUp = true), [{ address: "93.184.216.34" }]),
      // Stops before connecting: only the token request is looked at here.
      ImapFlow: function () {
        return Object.assign(new EventEmitter(), { connect: () => Promise.reject(new Error("stop")), close() {}, usable: false });
      },
      timeScale: 1000,
      fetch: async (url, init) => {
        fetched.push({ url, init });
        return { ok: true, status: 200, json: async () => ({ access_token: "at", refresh_token: "rt-2" }) };
      },
    });
    oauthWatch.start();
    const tokenUrl = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
    assert.deepEqual(oauthWatch.enable(profile, handover({ imap: { host: "outlook.office365.com", port: 993, user: "me@example.com" }, auth: { kind: "oauth", provider: "microsoft", refreshToken: "rt-1", clientId: USER, tokenUrl } })), { ok: true });
    await until(() => fetched.length === 1, "token asked");
    assert.ok(lookedUp);
    assert.equal(fetched[0].url, tokenUrl);
    assert.equal(fetched[0].init.headers.Origin, "https://flowplan.example.com", "as the single-page application");
    const body = new URLSearchParams(fetched[0].init.body);
    assert.equal(body.get("grant_type"), "refresh_token");
    assert.equal(body.get("refresh_token"), "rt-1");
    assert.equal(body.get("client_id"), USER);
    await until(() => createMailWatchStore({ file: join(dir3, "mail-watch.json"), cipher }).list()[0]?.auth.refreshToken === "rt-2", "rotated token kept");
    oauthWatch.stop();
  }
  console.log("✔ Brücke: Status ohne Zugangsdaten, Ein/Aus, andere Person, Zurücksetzen, keine Doppelten, Nicht stören, Microsoft-Token");
}

// ---- The bridge's guard (main.js, preload.js) ----
{
  const main = readFileSync(join(root, "main.js"), "utf8");
  const preload = readFileSync(join(root, "preload.js"), "utf8");
  for (const channel of ["status", "enable", "disable", "reset", "active"]) {
    assert.match(main, new RegExp(`handle\\("flowplan:mail-watch-${channel}", [^\\n]+\\{ instance: true \\}\\);`), `${channel}: only the profile's own instance`);
    assert.match(preload, new RegExp(`"flowplan:mail-watch-${channel}"`));
  }
  // Only in the instance's bridge, never on the app's own pages.
  assert.ok(preload.indexOf("mailWatch:") > preload.indexOf("else if (instance"), "FlowplanDesktop only");
  // The packaged app has the files.
  const files = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).build.files;
  for (const file of ["mail-watch.js", "mail-watch-rules.js", "mail-watch-store.js", "mail-watcher.js"]) assert.ok(files.includes(file), `build.files: ${file}`);
  console.log("✔ Brücke nur für die eigene Instanz");
}
process.exit(0);
