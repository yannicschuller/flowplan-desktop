// What the window lets through: which pages may use the preload bridges, which
// addresses may open inside the window, which permissions the instance gets
// and which update source counts. Plain functions without Electron, so
// test/security.mjs can run them with Node alone.
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

// file:///…/pages/ – the app's own pages (setup, offline, sign-in).
function pagesUrl(pagesDir) {
  const href = pathToFileURL(pagesDir).href;
  return href.endsWith("/") ? href : `${href}/`;
}
// Only a page from the app's own pages directory may call the bridge
// (ipcMain handlers check the sender frame with this).
function isOwnPage(url, pagesDir) {
  if (typeof url !== "string" || !url.startsWith("file:")) return false;
  let target;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  // Compare the normalised address: "..", "%2e%2e" and the like fall away.
  const base = new URL(pagesUrl(pagesDir));
  return target.protocol === "file:" && target.pathname.startsWith(base.pathname) && target.pathname.length > base.pathname.length;
}
function sameOrigin(url, origin) {
  if (!origin) return false;
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}
// A page of the profile's own instance (http/https, same origin). The small
// bridge window.FlowplanDesktop (notifications on/off) exists only there, and
// main.js checks every call from it with this once more.
function isInstancePage(url, origin) {
  if (typeof url !== "string" || !/^https?:/i.test(url)) return false;
  return sameOrigin(url, origin);
}
// A frame (Electron's WebFrameMain) that shows a page of the instance and
// also has the instance's origin: a document the instance serves with a
// sandbox policy keeps the instance's address but has an opaque origin
// ("null"), and gets none of the bridge.
function instanceFrame(frame, origin) {
  return !!frame && isInstancePage(frame.url, origin) && frame.origin === origin;
}
// Whether a navigation may stay in the window: the app's own pages, the
// instance itself (its sign-in flow included) and the identity provider the
// instance's sign-in redirected to – everything else opens in the browser.
function allowedInWindow(url, { server, pagesDir, identityHosts = new Set() }) {
  if (isOwnPage(url, pagesDir)) return true;
  if (sameOrigin(url, server)) return true;
  try {
    return identityHosts.has(new URL(url).host);
  } catch {
    return false;
  }
}
// The instance's sign-in (/api/auth/…) is the only place that may hand over
// to another host: redirects from there (and onwards) are remembered.
function isSignInRedirect(url, server) {
  return sameOrigin(url, server) && /\/api\/auth\//.test(url);
}
// Permissions for the instance: notifications, clipboard, fullscreen,
// persistent storage (#417: navigator.storage.persist() for the offline
// copy, so Chromium does not clear it when the disk runs low) and the
// microphone (voice notes, meeting notes, calls). The camera only for the
// instance's main frame (its calls, flowplan#955) – never a frame inside a
// page. The screen ("display-capture", getDisplayMedia): for a window the
// page armed for system audio a moment before (#199, system-audio.js) – that
// one request, answered by main.js with the system's audio – or for the
// main frame's call, where main.js asks the person which screen or window
// to share (screen-picker.js); nothing is shared without that choice.
const PLAIN_PERMISSIONS = ["notifications", "clipboard-read", "clipboard-sanitized-write", "fullscreen", "persistent-storage"];
function permissionAllowed(permission, details, fromInstance, { systemAudioArmed = false } = {}) {
  if (!fromInstance) return false;
  if (PLAIN_PERMISSIONS.includes(permission)) return true;
  const mainFrame = !!details && details.isMainFrame === true;
  if (permission === "display-capture") return systemAudioArmed === true || mainFrame;
  if (permission === "media") {
    const types = details && details.mediaTypes;
    if (!Array.isArray(types) || !types.length || types.length > 2 || !types.every((type) => type === "audio" || type === "video")) return false;
    if (types.length === 1 && types[0] === "audio") return true;
    return mainFrame;
  }
  return false;
}
// Permission checks of the main sessions (navigator.permissions.query and
// Chromium's own check before a request): persistent storage only for the
// active profile's own instance, like its request. Every other check keeps
// the answer Electron gives without a check handler (true) – their requests
// still go through permissionAllowed.
function permissionCheckAllowed(permission, fromInstance) {
  if (permission === "persistent-storage") return fromInstance === true;
  return true;
}
// The capture window's own session: the microphone alone (a voice note),
// only for the capture page itself – nothing else, never a camera or screen.
function capturePermissionAllowed(permission, details, fromCaptureWindow) {
  if (!fromCaptureWindow) return false;
  if (permission !== "media") return false;
  const types = details && details.mediaTypes;
  return Array.isArray(types) && types.length === 1 && types[0] === "audio";
}
// Channels of one window of the app (the capture window, the screen region
// overlay): only that window's own page may call them.
function fromWindow(sender, senderUrl, window, pagesDir) {
  return !!window && !window.isDestroyed?.() && sender === window.webContents && isOwnPage(senderUrl, pagesDir);
}
// FLOWPLAN_UPDATE_URL: only https (http only for loopback addresses, used by
// test/update.mjs) – an update source is trusted with the whole app.
function updateFeedUrl(value) {
  if (!value) return null;
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return null;
  }
  if (url.protocol === "https:") return url.href;
  if (url.protocol === "http:" && LOOPBACK.includes(url.hostname)) return url.href;
  return null;
}
// What the health check of an address says about it.
//   ok          – a Flowplan instance
//   proxy-auth  – something in front asks for a sign-in first (401/403/407)
//   error       – a server error (5xx, 404 …)
//   html        – a web page, but not Flowplan
//   other       – no Flowplan
function classifyHealth({ status, contentType = "", data }) {
  const flowplan =
    data?.service === "flowplan" ||
    (data && typeof data.checks === "object" && data.checks !== null && "database" in data.checks && "searchBacklog" in data);
  if (flowplan) return "ok";
  if ([401, 403, 407].includes(status)) return "proxy-auth";
  if (status >= 400) return "error";
  if (/text\/html/i.test(contentType)) return "html";
  return "other";
}
// The address of an instance: an https origin (http only for loopback
// addresses, local tests), nothing else – no path, no credentials.
function instanceOrigin(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === "https:") return url.origin;
  if (url.protocol === "http:" && LOOPBACK.includes(url.hostname)) return url.origin;
  return null;
}
// What the app hands to the system browser, mail program or phone app:
// http(s), mailto and tel (digits and a leading + only) – never file:,
// javascript:, a custom scheme or the like.
function externalUrl(value) {
  if (typeof value !== "string" || !value || value.length > 8000) return null;
  if (/^tel:/i.test(value)) return /^tel:\+?\d{3,32}$/i.test(value) ? `tel:${value.slice(4)}` : null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol === "mailto:") return url.href;
  if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url.href;
  return null;
}
// A page of the profile's instance that may open in a window of its own
// (or be remembered for one): same origin, no credentials, no endpoint.
function instancePageUrl(value, origin) {
  if (!origin || typeof value !== "string" || value.length > 4000) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.origin !== origin || url.username || url.password || url.pathname.startsWith("/api/")) return null;
  return url.href;
}
// An uploaded file of the profile's instance (/api/files/<id>, also through
// a share, /api/share/<token>/files/<id>), with or without a query
// (?crop=…), and its HTML preview (…/html). Opened as a link or with
// window.open, it never replaces the window – an image there was a dead end
// without Escape or a way back (flowplan#928); it gets a file window of its
// own (file-window.js), without JavaScript and without the bridge.
const INSTANCE_FILE_PATH = /^\/api\/(files\/[\w-]+|share\/[\w-]+\/files\/[\w-]+)(\/html)?\/?$/;
function instanceFileUrl(value, origin) {
  if (!origin || typeof value !== "string" || value.length > 4000) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.origin !== origin || url.username || url.password || !INSTANCE_FILE_PATH.test(url.pathname)) return null;
  return url.href;
}
// Shift-click (new-window), middle- or Ctrl-click (background-tab) and
// window.open (foreground-tab) ask for another window; a plain link does not.
const OWN_WINDOW_DISPOSITIONS = ["new-window", "background-tab", "foreground-tab"];
const opensOwnWindow = (disposition) => OWN_WINDOW_DISPOSITIONS.includes(disposition);
// A word for the spell checker's own dictionary (from the right-click menu
// or the web app's text menu): one word, letters with apostrophes or
// hyphens inside, at most 64 characters.
function dictionaryWord(value) {
  return typeof value === "string" && /^\p{L}[\p{L}\p{M}'’-]{0,63}$/u.test(value) && !/['’-]$/.test(value);
}
// "Passkey hinzufügen" → "Im Schlüsselbund (iCloud)" (Flowplan's
// lib/app-passkey.ts): the one-time link the page got from its instance,
// opened in the default browser so the passkey lands in the iCloud Keychain
// (or the browser's password manager). Only /passkey-add?token=… of the
// profile's own instance – https, or http on loopback like the instance
// itself (instanceOrigin) – and nothing else in it: no other path, no
// callback, no user info, no fragment. Returns the address to open, or null.
function passkeyLinkUrl(value, origin) {
  const own = instanceOrigin(origin);
  if (!own || typeof value !== "string" || value.length > 500) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.origin !== own || url.username || url.password || url.hash || url.pathname !== "/passkey-add") return null;
  const keys = [...url.searchParams.keys()];
  const token = url.searchParams.get("token") || "";
  if (keys.length !== 1 || keys[0] !== "token" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return `${own}/passkey-add?token=${token}`;
}
module.exports = {
  instanceFrame,
  passkeyLinkUrl,
  instanceOrigin,
  externalUrl,
  instancePageUrl,
  instanceFileUrl,
  opensOwnWindow,
  dictionaryWord,
  pagesUrl,
  isOwnPage,
  sameOrigin,
  isInstancePage,
  allowedInWindow,
  isSignInRedirect,
  permissionAllowed,
  permissionCheckAllowed,
  capturePermissionAllowed,
  fromWindow,
  updateFeedUrl,
  classifyHealth,
  defaultPagesDir: path.join(__dirname, "pages"),
};
