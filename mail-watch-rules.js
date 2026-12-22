// New mail while Flowplan is closed (flowplan's docs/specs/mail.md "Desktop
// watch"): the decisions, without Electron or the network, for
// test/mail-watch.mjs.
//
// The web app keeps the mail accounts end-to-end encrypted in its vault; the
// server never sees a password or token. With "Neue Mails auch melden, wenn
// Flowplan geschlossen ist" switched on for an account, the page (mail
// unlocked) hands that one account's IMAP sign-in to this app over the
// bridge (FlowplanDesktop.mailWatch.enable). Everything it sends is checked
// here field by field: unknown fields are dropped, anything out of shape
// refuses the whole hand-over. The host must be a public mail server –
// local names and private, loopback or other special-purpose addresses are
// refused, as the instance's mail relay refuses them
// (flowplan's lib/mail-relay-filter.ts: the web app can only reach public
// servers, so a watch of anything else would be no account the page knows).
const net = require("node:net");

const VERSION = 1;
const IMAP_PORT = 993;
const ACCOUNT_ID = /^[a-z0-9]{1,32}$/;
const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The only OAuth provider of the mail client (Microsoft, a public client
// with PKCE): its token endpoint, for "common", "organizations",
// "consumers" or a tenant (a GUID or a domain).
const MICROSOFT_TOKEN_URL = /^https:\/\/login\.microsoftonline\.com\/([A-Za-z0-9.-]{1,64})\/oauth2\/v2\.0\/token$/;
const MICROSOFT_SCOPE = "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access";
const MAX_SECRET = 8192;
// At most this many watched accounts per profile (the mail client allows 20).
const MAX_ACCOUNTS = 20;
// Waits after a lost connection: 5 s, 15 s, 30 s, 1, 2, 5, 10 min, then
// every 15 minutes.
const BACKOFF = [5_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000];
// Notifications per arrival: three, then "… more".
const SHOWN = 3;

const CONTROL = /[\u0000-\u001f\u007f]/;
const clean = (value, max) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");

// ---- Hosts (the rules of flowplan's lib/mail-relay-filter.ts) ----

function v4(text) {
  const parts = text.split(".").map(Number);
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}
const V4_BLOCKED = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.31.196.0", 24],
  ["192.52.193.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["192.175.48.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
].map(([base, bits]) => [v4(base), bits]);
const v4Blocked = (value) => V4_BLOCKED.some(([base, bits]) => value >>> (32 - bits) === base >>> (32 - bits));

// The 16 bytes of an IPv6 address, or null (zone ids refused).
function ipv6Bytes(text) {
  if (!text || text.includes("%") || net.isIP(text) !== 6) return null;
  let s = text.toLowerCase();
  const tail = [];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    if (net.isIP(dotted[1]) !== 4) return null;
    const n = v4(dotted[1]);
    tail.push((n >>> 16) & 0xffff, n & 0xffff);
    s = s.slice(0, -dotted[1].length);
    if (s.endsWith(":") && !s.endsWith("::")) s = s.slice(0, -1);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const groups = (part) => (part ? part.split(":").map((g) => parseInt(g, 16)) : []);
  const head = groups(halves[0]);
  const rest = halves.length === 2 ? groups(halves[1]) : [];
  const known = head.length + rest.length + tail.length;
  if (halves.length === 1 ? known !== 8 : known > 7) return null;
  const all = [...head, ...Array(halves.length === 2 ? 8 - known : 0).fill(0), ...rest, ...tail];
  if (all.length !== 8 || all.some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) return null;
  const bytes = new Uint8Array(16);
  all.forEach((g, i) => {
    bytes[i * 2] = g >> 8;
    bytes[i * 2 + 1] = g & 0xff;
  });
  return bytes;
}
function prefix(bytes, hex, bits) {
  const want = ipv6Bytes(hex);
  for (let i = 0; i < bits; i++) {
    const mask = 0x80 >> (i & 7);
    if ((bytes[i >> 3] & mask) !== (want[i >> 3] & mask)) return false;
  }
  return true;
}
const V6_BLOCKED = [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
];
function mappedIPv4(ip) {
  const b = ipv6Bytes(ip);
  if (!b) return null;
  for (let i = 0; i < 10; i++) if (b[i] !== 0) return null;
  if (b[10] !== 0xff || b[11] !== 0xff) return null;
  return `${b[12]}.${b[13]}.${b[14]}.${b[15]}`;
}
// The address to connect to when it is a public unicast address, else null.
function publicAddress(ip) {
  const family = net.isIP(ip);
  if (family === 4) return v4Blocked(v4(ip)) ? null : ip;
  if (family !== 6) return null;
  const mapped = mappedIPv4(ip);
  if (mapped) return publicAddress(mapped);
  const bytes = ipv6Bytes(ip);
  if (!bytes || !prefix(bytes, "2000::", 3)) return null;
  if (V6_BLOCKED.some(([base, bits]) => prefix(bytes, base, bits))) return null;
  return ip.toLowerCase();
}
// A DNS name with at least one dot, lower case, without a trailing dot –
// never an IP address (the mail client names its servers) – or null.
function normalHost(raw) {
  if (typeof raw !== "string") return null;
  let host = raw.trim().toLowerCase();
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (!host || host.length > 253 || !host.includes(".") || net.isIP(host)) return null;
  const labels = host.split(".");
  if (!labels.every((l) => /^[a-z0-9_]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null;
  if (/^\d+$/.test(labels[labels.length - 1])) return null;
  return host;
}
const LOCAL_SUFFIXES = ["localhost", "local", "internal", "intranet", "lan", "home.arpa", "localdomain", "corp", "home"];
const localName = (host) => LOCAL_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
// The resolved addresses a connection may use: every one must be public
// (one private address among them refuses the host, as the relay does).
function connectable(addresses) {
  const list = (addresses || []).map((a) => (typeof a === "string" ? a : a?.address)).filter(Boolean);
  if (!list.length) return { ok: false, reason: "dns" };
  const out = [];
  for (const ip of list) {
    const ok = publicAddress(ip);
    if (!ok) return { ok: false, reason: "address" };
    out.push(ok);
  }
  return { ok: true, addresses: out };
}

// ---- The hand-over ----

// The page's hand-over of one account, checked: { ok: true, entry } or
// { ok: false, error }. error: "version", "user", "account", "host",
// "port", "login", "auth".
function cleanHandover(raw, profileId) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "shape" };
  if (raw.version !== VERSION) return { ok: false, error: "version" };
  if (typeof raw.userId !== "string" || !USER_ID.test(raw.userId)) return { ok: false, error: "user" };
  if (typeof raw.accountId !== "string" || !ACCOUNT_ID.test(raw.accountId) || raw.accountId === "all") return { ok: false, error: "account" };
  const imap = raw.imap;
  if (!imap || typeof imap !== "object") return { ok: false, error: "host" };
  const host = normalHost(imap.host);
  if (!host || localName(host)) return { ok: false, error: "host" };
  if (imap.port !== IMAP_PORT) return { ok: false, error: "port" };
  if (typeof imap.user !== "string" || !imap.user || imap.user.length > 320 || CONTROL.test(imap.user)) return { ok: false, error: "login" };
  const a = raw.auth;
  let auth = null;
  if (a && a.kind === "password" && typeof a.password === "string" && a.password.length > 0 && a.password.length <= MAX_SECRET && !/[\u0000\r\n]/.test(a.password))
    auth = { kind: "password", password: a.password };
  else if (
    a &&
    a.kind === "oauth" &&
    a.provider === "microsoft" &&
    typeof a.refreshToken === "string" &&
    a.refreshToken.length > 0 &&
    a.refreshToken.length <= MAX_SECRET &&
    !CONTROL.test(a.refreshToken) &&
    typeof a.clientId === "string" &&
    GUID.test(a.clientId) &&
    typeof a.tokenUrl === "string" &&
    MICROSOFT_TOKEN_URL.test(a.tokenUrl)
  )
    auth = { kind: "oauth", provider: "microsoft", refreshToken: a.refreshToken, clientId: a.clientId.toLowerCase(), tokenUrl: a.tokenUrl };
  if (!auth) return { ok: false, error: "auth" };
  return {
    ok: true,
    entry: {
      profileId,
      userId: raw.userId.toLowerCase(),
      accountId: raw.accountId,
      // What the notification names: the account's own label or address.
      label: clean(raw.label, 100) || clean(raw.email, 320) || host,
      imap: { host, port: IMAP_PORT, user: imap.user },
      auth,
    },
  };
}
const keyOf = (entry) => `${entry.profileId}:${entry.accountId}`;
// What the page may learn about a watched account: never its sign-in.
const publicState = (entry, status) => ({ accountId: entry.accountId, state: status?.state || "starting", unread: Number.isInteger(status?.unread) ? status.unread : null });

// ---- Arrivals ----

// The envelopes that are news: above the last UID seen, not read yet.
function freshOf(messages, lastUid) {
  return (messages || []).filter((m) => Number.isInteger(m?.uid) && m.uid > lastUid && !(m.flags instanceof Set ? m.flags.has("\\Seen") : Array.isArray(m.flags) && m.flags.includes("\\Seen")));
}
// The sender as a notification's title: the name, else the address.
function senderOf(envelope) {
  const from = Array.isArray(envelope?.from) ? envelope.from[0] : null;
  return clean(from?.name, 120) || clean(from?.address, 320);
}
// The notifications for new mail of one account: up to three with sender
// and subject, then one "{n} more new mails". Each with where its click
// leads (the mail screen at that message, flowplan's lib/mail-app/route.ts).
// `total`: how many new unread ones there are (only the newest are fetched).
function presentMail(entry, server, fresh, t, total = fresh.length) {
  const sorted = [...fresh].sort((a, b) => a.uid - b.uid);
  const shown = sorted.slice(-SHOWN);
  const items = shown.map((m) => ({
    title: senderOf(m.envelope) || entry.label,
    body: clean(m.envelope?.subject, 300) || t("mailWatch.noSubject"),
    url: mailUrl(server, entry.accountId, m.uid),
  }));
  const more = Math.max(sorted.length, total) - shown.length;
  if (more > 0) items.push({ title: entry.label, body: t("mailWatch.more", more), url: mailUrl(server, entry.accountId) });
  return items;
}
function mailUrl(server, accountId, uid) {
  const base = `${new URL(server).origin}/#mail/${accountId}/INBOX`;
  return Number.isInteger(uid) && uid > 0 ? `${base}/${uid}` : base;
}
// Whether new mail of a profile shows now. Not while a page of that
// profile's instance has mail unlocked and announces it itself (no
// duplicates), not during the app's "Nicht stören", the person's chat
// status "Nicht stören" or quiet hours (`silenced`, unknown counts as not
// silenced) or the system's Do Not Disturb where the app can read it, and
// not when the instance says another person is signed in on the profile
// now or none (signed out).
function shouldNotify({ pageActive = false, appQuiet = false, systemQuiet = false, gate = null, userId = "" } = {}) {
  if (pageActive || appQuiet || systemQuiet) return false;
  if (!gate) return true;
  if (gate.signedOut) return false;
  if (gate.userId && userId && gate.userId.toLowerCase() !== userId.toLowerCase()) return false;
  return gate.silenced !== true;
}
// GET /api/chat/status, read for the gate: { silenced, userId } (userId
// only from Flowplan 0.16.0 on).
function gateOf(data) {
  if (!data || typeof data !== "object") return { silenced: false, userId: null, signedOut: false };
  const userId = typeof data.userId === "string" && USER_ID.test(data.userId) ? data.userId.toLowerCase() : null;
  return { silenced: data.silenced === true || (Number(data.dndUntil) > Date.now()), userId, signedOut: false };
}
const backoff = (failures) => BACKOFF[Math.min(Math.max(0, failures - 1), BACKOFF.length - 1)];
// The number on the icon: the unread mails of the watched inboxes.
function unreadTotal(states) {
  let total = 0;
  for (const s of states) if (Number.isInteger(s?.unread) && s.unread > 0 && !s.hidden) total += s.unread;
  return total;
}

module.exports = {
  VERSION,
  IMAP_PORT,
  MAX_ACCOUNTS,
  BACKOFF,
  MICROSOFT_SCOPE,
  publicAddress,
  normalHost,
  localName,
  connectable,
  cleanHandover,
  keyOf,
  publicState,
  freshOf,
  senderOf,
  presentMail,
  mailUrl,
  shouldNotify,
  gateOf,
  backoff,
  unreadTotal,
};
