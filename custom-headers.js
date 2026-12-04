// Custom HTTP headers per profile (flowplan#860): an instance behind
// Cloudflare Access or Pangolin with authentication answers the app with the
// proxy's sign-in page. With the headers the proxy expects – a Cloudflare
// Access service token (CF-Access-Client-Id, CF-Access-Client-Secret), a
// Pangolin access token (P-Access-Token-Id, P-Access-Token) – it lets the app
// through. main.js adds them in the profile's session
// (session.webRequest.onBeforeSendHeaders) to every request whose origin is
// exactly the profile's instance – the window, its fetches and WebSockets,
// quick capture, the tray, notifications, signing out – and to the health
// check while adding it. Never to another host: update checks (GitHub), the
// sign-in's identity provider and other profiles' instances get nothing.
//
// The values are secrets: kept in the app's user data folder
// (custom-headers/<profile id>.json), encrypted with the system's key store
// where there is one (Electron safeStorage, like device-key.js and quick
// capture; otherwise readable only by the user, mode 0600), never in
// config.json, never logged, never sent to the app's pages – the pages get
// the names only and keep a saved value unless a new one is typed.
//
// Used by the main process (require) and by the app's own pages (<script>,
// the checks for the form) – pure functions, the file system and the cipher
// are passed in, so test/security.mjs and test/features.mjs run it with Node.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.flowplanHeaders = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const MAX_HEADERS = 10;
  const MAX_NAME_LENGTH = 64;
  const MAX_VALUE_LENGTH = 4096;
  // An HTTP field name (RFC 9110 token).
  const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
  // Visible ASCII, spaces and tabs inside; no line breaks – a value never
  // adds a header of its own.
  const VALUE = /^[\x21-\x7e](?:[\x20-\x7e\t]*[\x21-\x7e])?$/;
  // Names a profile cannot set: what Chromium and the network stack decide
  // (Host, Cookie, Content-Length, Connection, Transfer-Encoding, Origin,
  // Referer, User-Agent – the instance recognises the app by it –, Sec-*),
  // what the app's own requests send (Content-Type, Accept, Idempotency-Key,
  // Cache-Control), what proxies set for the instance (Forwarded,
  // X-Forwarded-*, X-Real-IP) – and Authorization: Flowplan reads it itself
  // (API tokens, CalDAV, the mobile app's device token), so a proxy's Basic
  // auth there would be read by the instance too and the same header cannot
  // serve both. Cloudflare Access and Pangolin have headers of their own.
  // The same list as the mobile app's (flowplan-app src/custom-headers.ts).
  const RESERVED = new Set([
    "accept",
    "accept-charset",
    "accept-encoding",
    "authorization",
    "cache-control",
    "connection",
    "content-length",
    "content-type",
    "cookie",
    "cookie2",
    "date",
    "dnt",
    "expect",
    "forwarded",
    "host",
    "http2-settings",
    "idempotency-key",
    "keep-alive",
    "origin",
    "referer",
    "set-cookie",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "user-agent",
    "via",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-proto",
    "x-real-ip",
  ]);
  const RESERVED_PREFIXES = ["sec-", "proxy-", "access-control-"];
  const PROFILE = /^[A-Za-z0-9_-]{1,64}$/;

  function reservedName(name) {
    const lower = String(name).toLowerCase();
    return RESERVED.has(lower) || RESERVED_PREFIXES.some((prefix) => lower.startsWith(prefix));
  }
  // What is wrong with one header (null: nothing): "nameEmpty",
  // "nameInvalid", "nameReserved", "valueEmpty", "valueInvalid".
  function headerProblem(name, value) {
    if (!name) return "nameEmpty";
    if (name.length > MAX_NAME_LENGTH || !TOKEN.test(name)) return "nameInvalid";
    if (reservedName(name)) return "nameReserved";
    if (!value) return "valueEmpty";
    if (value.length > MAX_VALUE_LENGTH || !VALUE.test(value)) return "valueInvalid";
    return null;
  }
  // The form's rows, checked: trimmed, empty rows dropped. A row with `keep`
  // and no value keeps the saved value of that name (`saved`, the main
  // process's – the pages never see it). `problems`: one per row (null:
  // fine, also "nameDuplicate" and "tooMany"); `headers` only when no row
  // has a problem.
  function checkHeaders(rows, saved = []) {
    const seen = new Set();
    const headers = [];
    const problems = [];
    let count = 0;
    for (const row of Array.isArray(rows) ? rows : []) {
      const name = String(row?.name ?? "").trim();
      let value = String(row?.value ?? "").trim();
      if (!value && row?.keep === true) value = saved.find((header) => header.name.toLowerCase() === name.toLowerCase())?.value || "";
      if (!name && !value) {
        problems.push(null);
        continue;
      }
      let problem = headerProblem(name, value);
      if (!problem && seen.has(name.toLowerCase())) problem = "nameDuplicate";
      if (!problem && ++count > MAX_HEADERS) problem = "tooMany";
      problems.push(problem);
      if (!problem) {
        seen.add(name.toLowerCase());
        headers.push({ name, value });
      }
    }
    return { headers: problems.some(Boolean) ? [] : headers, problems };
  }
  // What a stored file held, checked again: bad entries are dropped.
  function cleanHeaders(list) {
    const headers = [];
    for (const entry of Array.isArray(list) ? list : []) {
      if (!entry || typeof entry.name !== "string" || typeof entry.value !== "string") continue;
      const name = entry.name.trim(),
        value = entry.value.trim();
      if (headerProblem(name, value) || headers.some((header) => header.name.toLowerCase() === name.toLowerCase())) continue;
      headers.push({ name, value });
      if (headers.length >= MAX_HEADERS) break;
    }
    return headers;
  }

  // The origin a request goes to; a WebSocket (ws:, wss:) counts as its
  // http(s) origin, the way the instance's page opens it.
  function requestOrigin(url) {
    try {
      const parsed = new URL(String(url));
      const scheme = { "https:": "https:", "http:": "http:", "wss:": "https:", "ws:": "http:" }[parsed.protocol];
      if (!scheme) return null;
      return new URL(`${scheme}//${parsed.host}`).origin;
    } catch {
      return null;
    }
  }
  // Whether a request goes to exactly the instance (scheme, host and port).
  function sameInstance(url, origin) {
    const target = requestOrigin(url);
    const own = requestOrigin(origin);
    return !!target && !!own && target === own;
  }
  // The request's headers with the profile's ones for a request to exactly
  // its instance (onBeforeSendHeaders); unchanged otherwise. The request's
  // own headers win.
  function withHeaders(requestHeaders, url, origin, headers) {
    const out = { ...(requestHeaders || {}) };
    if (!headers || !headers.length || !sameInstance(url, origin)) return out;
    const taken = new Set(Object.keys(out).map((name) => name.toLowerCase()));
    for (const { name, value } of headers) if (!taken.has(name.toLowerCase())) out[name] = value;
    return out;
  }
  // For texts: which headers are set, never their values.
  const headerNames = (headers) => (headers || []).map((header) => header.name).join(", ");

  // The headers of each profile, kept like device-key.js keeps its keys.
  function createHeaderStore({ dir, cipher, fs, path = require("node:path") }) {
    fs ||= require("node:fs");
    const cache = new Map();
    const file = (profileId) => {
      if (!PROFILE.test(String(profileId))) throw new Error("invalid profile id");
      return path.join(dir, `${profileId}.json`);
    };
    const read = (target) => {
      try {
        const outer = JSON.parse(fs.readFileSync(target, "utf8"));
        if (!outer || typeof outer.data !== "string") return [];
        if (!outer.encrypted) return cleanHeaders(JSON.parse(outer.data));
        if (!cipher || !cipher.available) return [];
        return cleanHeaders(JSON.parse(cipher.decrypt(Buffer.from(outer.data, "base64"))));
      } catch {
        return [];
      }
    };
    return {
      // Whether the values are encrypted with the system's key store.
      encrypted: () => !!(cipher && cipher.available),
      get(profileId) {
        let target;
        try {
          target = file(profileId);
        } catch {
          return [];
        }
        if (!cache.has(profileId)) cache.set(profileId, read(target));
        return cache.get(profileId);
      },
      // Saves a checked list (an empty one removes the file).
      set(profileId, headers) {
        const target = file(profileId);
        const clean = cleanHeaders(headers);
        if (clean.length !== (headers || []).length) throw new Error("invalid headers");
        cache.delete(profileId);
        if (!clean.length) return void fs.rmSync(target, { force: true });
        const json = JSON.stringify(clean);
        const encrypted = !!(cipher && cipher.available);
        const data = encrypted ? Buffer.from(cipher.encrypt(json)).toString("base64") : json;
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const temporary = `${target}.${process.pid}.tmp`;
        fs.writeFileSync(temporary, JSON.stringify({ v: 1, encrypted, data }), { mode: 0o600 });
        fs.renameSync(temporary, target);
      },
      forget(profileId) {
        cache.delete(profileId);
        try {
          fs.rmSync(file(profileId), { force: true });
        } catch {}
      },
    };
  }

  return { MAX_HEADERS, reservedName, headerProblem, checkHeaders, cleanHeaders, requestOrigin, sameInstance, withHeaders, headerNames, createHeaderStore };
});
