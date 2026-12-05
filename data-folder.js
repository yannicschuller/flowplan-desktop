// Where the app keeps its data (#7): Chromium's profile data (the offline
// copies in Cache Storage, IndexedDB, cookies), config.json, the device keys,
// custom headers and quick capture's files – by default the system's folder
// for app data (%APPDATA%\Flowplan, ~/Library/Application Support/Flowplan,
// ~/.config/Flowplan), or one the person chose in the settings, e.g. on
// another drive.
//
// The choice lives in a small file OUTSIDE the chosen folder, in the default
// folder: data-location.json (next to the executable as
// Flowplan-data-location.json only for electron-builder's portable target,
// which sets PORTABLE_EXECUTABLE_DIR; the Windows ZIP keeps its data in
// %APPDATA%\Flowplan like the setup and finds the file there). The app reads
// it at start, before app.setPath("userData", …), which has to come before
// `ready`. After a move the default folder holds this file alone.
//
// Moving never happens while Chromium has the profile open: the settings
// write the move into the file (`pending`) and restart the app; the next
// start copies before `ready`, holding the single instance lock of the old
// folder (another copy of the app still using it: nothing is moved). The
// copy is checked file by file (every file there with its size); only then
// does the file name the new folder. A copy that fails is removed again and
// the app keeps the old folder. The old folder's entries go only after the
// app has run from the new folder for a while (`cleanup`, see removeOld):
// a start that crashes before keeps the old copy, and the next successful
// start removes it.
//
// Chromium's caches that it fills again by itself (HTTP cache, code cache,
// GPU shader caches) are not copied. Everything else is, "Local State" too:
// on Windows it holds the key (protected with DPAPI for this user account)
// that safeStorage uses for the encrypted device keys, custom headers and
// quick capture's queue, and Chromium for the cookies – the copies decrypt
// as before. On macOS (the keychain) and Linux (libsecret, KWallet) the key
// does not live in the folder at all.
//
// Plain functions with the file system passed in, so test/features.mjs runs
// them with Node alone; start() also takes the app (getPath, setPath and the
// single instance lock).
const nodePath = require("node:path");

const LOCATION_FILE = "data-location.json";
const PORTABLE_LOCATION_FILE = "Flowplan-data-location.json";
// Chromium fills these again by itself: never copied (any depth).
const SKIP_DIRS = new Set(["Cache", "Code Cache", "GPUCache", "DawnCache", "DawnGraphiteCache", "DawnWebGPUCache", "GraphiteDawnCache", "GrShaderCache", "ShaderCache"]);
// The running Chromium's locks: never copied.
const SKIP_FILES = new Set(["SingletonLock", "SingletonCookie", "SingletonSocket", "lockfile", LOCATION_FILE, PORTABLE_LOCATION_FILE]);
// What a fresh folder may contain and still count as empty.
const IGNORABLE = new Set([".DS_Store", ".localized", "desktop.ini", "Thumbs.db", LOCATION_FILE]);
// Room left over after the copy: 5 % and 100 MB.
const MARGIN_BYTES = 100 * 1024 * 1024;
const marginFor = (bytes) => MARGIN_BYTES + Math.ceil(bytes * 0.05);

const isLocationFile = (name) => name === LOCATION_FILE || name === PORTABLE_LOCATION_FILE || name.startsWith(`${LOCATION_FILE}.`);
const skipFile = (name) => SKIP_FILES.has(name) || isLocationFile(name);

// The file with the choice.
function locationFile({ defaultDir, env = {}, path = nodePath }) {
  const portable = typeof env.PORTABLE_EXECUTABLE_DIR === "string" && env.PORTABLE_EXECUTABLE_DIR.trim();
  return portable && path.isAbsolute(portable) ? path.join(portable, PORTABLE_LOCATION_FILE) : path.join(defaultDir, LOCATION_FILE);
}

const absolute = (value, path) => (typeof value === "string" && value.length < 4096 && path.isAbsolute(value) && !value.includes("\0") ? path.normalize(value) : null);
const EMPTY = { path: null, pending: null, cleanup: null };

// The file's content, checked: anything unreadable counts as "the default".
function parseLocation(value, path = nodePath) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...EMPTY };
  const result = { path: absolute(value.path, path), pending: null, cleanup: null };
  const p = value.pending;
  if (p && typeof p === "object" && ["move", "switch"].includes(p.mode)) {
    const from = absolute(p.from, path);
    const to = absolute(p.to, path);
    if (to && (p.mode === "switch" || from)) result.pending = { mode: p.mode, from, to, toDefault: p.toDefault === true };
  }
  const c = value.cleanup;
  if (c && typeof c === "object") {
    const dir = absolute(c.path, path);
    const entries = Array.isArray(c.entries) ? c.entries.filter((e) => typeof e === "string" && e && !/[\\/\0]/.test(e) && e !== "." && e !== "..") : [];
    if (dir && entries.length) result.cleanup = { path: dir, entries };
  }
  return result;
}
function readLocation(file, { fs, path = nodePath }) {
  try {
    return parseLocation(JSON.parse(fs.readFileSync(file, "utf8")), path);
  } catch {
    return { ...EMPTY };
  }
}
// Written next to it and renamed; nothing to keep: the file goes.
function writeLocation(file, value, { fs, path = nodePath }) {
  const clean = parseLocation(value, path);
  if (!clean.path && !clean.pending && !clean.cleanup) {
    try {
      fs.rmSync(file, { force: true });
    } catch {}
    return clean;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(clean, null, 2));
  fs.renameSync(temporary, file);
  return clean;
}

function isDir(dir, fs) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}
const same = (a, b, path, platform) => {
  const norm = (p) => path.resolve(p).replace(/[\\/]+$/, "");
  return platform === "win32" || platform === "darwin" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
};
// Is `inner` inside `outer` (or the same)?
function inside(inner, outer, path = nodePath, platform = process.platform) {
  if (same(inner, outer, path, platform)) return true;
  const relative = path.relative(platform === "win32" || platform === "darwin" ? outer.toLowerCase() : outer, platform === "win32" || platform === "darwin" ? inner.toLowerCase() : inner);
  return !!relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

// The folder this start uses: the chosen one, or the default; a chosen one
// that is not there (a drive unplugged) is reported, never quietly replaced.
function resolve({ defaultDir, location, fs }) {
  if (!location.path) return { dir: defaultDir, custom: false, missing: null };
  if (!isDir(location.path, fs)) return { dir: defaultDir, custom: true, missing: location.path };
  return { dir: location.path, custom: true, missing: null };
}

// Every file to copy: relative path and size; caches, locks and links left out.
function listData(dir, { fs, path = nodePath }) {
  const files = [];
  const dirs = [];
  const walk = (relative) => {
    for (const entry of fs.readdirSync(path.join(dir, relative), { withFileTypes: true })) {
      const rel = relative ? path.join(relative, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        dirs.push(rel);
        walk(rel);
      } else if (entry.isFile()) {
        if (!relative && skipFile(entry.name)) continue;
        if (SKIP_FILES.has(entry.name)) continue;
        files.push({ path: rel, size: fs.statSync(path.join(dir, rel)).size });
      }
      // Links and anything else (sockets): Chromium's own, never copied.
    }
  };
  walk("");
  return { files, dirs, bytes: files.reduce((sum, f) => sum + f.size, 0) };
}
// Bytes free for this user on the drive of `dir`; null when unknown.
function freeSpace(dir, fs) {
  try {
    const s = fs.statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}
// Does the folder hold an earlier Flowplan data folder (config.json and
// Chromium's "Local State")?
function isDataFolder(dir, { fs, path = nodePath }) {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(dir, "config.json"), "utf8"));
    return !!config && typeof config === "object" && !Array.isArray(config) && fs.statSync(path.join(dir, "Local State")).isFile();
  } catch {
    return false;
  }
}
function writable(dir, { fs, path = nodePath }) {
  const probe = path.join(dir, `.flowplan-write-test-${process.pid}`);
  try {
    fs.writeFileSync(probe, "");
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

// The checks before a move to `target`, from the settings:
// { ok: true, kind: "move", to, needed, free } – copy the data there;
// { ok: true, kind: "switch", to } – the folder already holds Flowplan data:
//   use that, the current folder stays as it is;
// { ok: false, reason, to, needed?, free? } – reason one of "same",
//   "inside", "root", "not-folder", "not-writable", "not-empty", "space".
function planMove({ from, target, defaultDir, fs, path = nodePath, platform = process.platform, home = "" }) {
  const to = path.resolve(String(target || ""));
  if (!target || !path.isAbsolute(String(target))) return { ok: false, reason: "not-folder", to };
  const toDefault = same(to, defaultDir, path, platform);
  if (same(to, from, path, platform)) return { ok: false, reason: "same", to };
  // A drive's root or the home folder: other things live there.
  if (path.parse(to).root === to || (home && same(to, home, path, platform))) return { ok: false, reason: "root", to };
  // Not inside the current folder or the default one (which keeps the
  // choice), nor around either: a copy into itself, or the default folder
  // emptied by a cleanup.
  if (inside(to, from, path, platform) || inside(from, to, path, platform)) return { ok: false, reason: "inside", to };
  if (!toDefault && (inside(to, defaultDir, path, platform) || inside(defaultDir, to, path, platform))) return { ok: false, reason: "inside", to };
  if (!isDir(to, fs)) return { ok: false, reason: "not-folder", to };
  if (!writable(to, { fs, path })) return { ok: false, reason: "not-writable", to };
  let entries;
  try {
    entries = fs.readdirSync(to).filter((name) => !IGNORABLE.has(name) && !name.startsWith(`${LOCATION_FILE}.`));
  } catch {
    return { ok: false, reason: "not-writable", to };
  }
  if (entries.length) {
    if (isDataFolder(to, { fs, path })) return { ok: true, kind: "switch", to };
    return { ok: false, reason: "not-empty", to };
  }
  const needed = listData(from, { fs, path }).bytes;
  const free = freeSpace(to, fs);
  if (free !== null && free < needed + marginFor(needed)) return { ok: false, reason: "space", to, needed, free };
  return { ok: true, kind: "move", to, needed, free };
}

// What the settings write before the restart.
function requestMove(location, plan, from, defaultDir, { path = nodePath, platform = process.platform } = {}) {
  const toDefault = same(plan.to, defaultDir, path, platform);
  return { ...location, pending: { mode: plan.kind === "switch" ? "switch" : "move", from, to: plan.to, toDefault } };
}

// Copies `from` into `to` (empty, or the default folder with only the
// choice in it), checks every copy, and removes what it made when anything
// fails. { ok, files, bytes, entries } or { ok: false, reason }.
function copyData(from, to, { fs, path = nodePath, platform = process.platform }) {
  // Everything this copy made, in order: removed backwards on failure –
  // never anything that was there before.
  const made = [];
  try {
    if (!isDir(from, fs)) return { ok: false, reason: "source-missing" };
    if (!isDir(to, fs)) return { ok: false, reason: "target-missing" };
    const list = listData(from, { fs, path });
    const free = freeSpace(to, fs);
    if (free !== null && free < list.bytes + marginFor(list.bytes)) return { ok: false, reason: "space", needed: list.bytes, free };
    for (const rel of list.dirs) {
      const target = path.join(to, rel);
      if (isDir(target, fs)) continue;
      let mode = 0o700;
      try {
        mode = fs.statSync(path.join(from, rel)).mode & 0o777;
      } catch {}
      fs.mkdirSync(target, { mode });
      made.push({ dir: true, path: target });
    }
    for (const file of list.files) {
      const target = path.join(to, file.path);
      // Never over a file that is there already.
      fs.copyFileSync(path.join(from, file.path), target, fs.constants.COPYFILE_EXCL);
      made.push({ dir: false, path: target });
    }
    for (const file of list.files) {
      const size = fs.statSync(path.join(to, file.path)).size;
      if (size !== file.size) throw Object.assign(new Error(`size of ${file.path}`), { code: "verify" });
    }
    // Readable by this user alone, like the default folder (not on Windows,
    // where the folder's ACL decides).
    if (platform !== "win32")
      try {
        fs.chmodSync(to, 0o700);
      } catch {}
    const entries = fs.readdirSync(from).filter((name) => !isLocationFile(name));
    return { ok: true, files: list.files.length, bytes: list.bytes, entries };
  } catch (error) {
    for (const item of made.reverse())
      try {
        if (item.dir) fs.rmdirSync(item.path);
        else fs.rmSync(item.path, { force: true });
      } catch {}
    const code = error && error.code;
    return { ok: false, reason: code === "ENOSPC" ? "space" : code === "verify" ? "verify" : code === "EACCES" || code === "EPERM" || code === "EROFS" ? "not-writable" : "copy" };
  }
}

const setUserData = (app, dir) => {
  app.setPath("userData", dir);
  // Cookies, caches and storage follow (by default the same folder).
  app.setPath("sessionData", dir);
};

// At start, before `ready`: a move asked for by the settings, then the
// folder of this start. Returns { dir, defaultDir, file, location, missing,
// notice, abort }. `abort`: another copy of the app uses the old folder –
// this one quits (that one shows its window), the move waits for the next
// start. `notice`: { kind: "moved" | "switched" | "move-failed", … } for
// the person once the app is ready.
function start({ app, fs, env = process.env, path = nodePath, platform = process.platform }) {
  const defaultDir = app.getPath("userData");
  const file = locationFile({ defaultDir, env, path });
  let location = readLocation(file, { fs, path });
  let notice = null;
  const pending = location.pending;
  if (pending) {
    if (pending.mode === "switch") {
      if (isDir(pending.to, fs)) {
        location = { ...location, path: pending.toDefault ? null : pending.to, pending: null };
        notice = { kind: "switched", dir: pending.to };
      } else {
        location = { ...location, pending: null };
        notice = { kind: "move-failed", reason: "target-missing", dir: pending.to };
      }
    } else {
      // The old folder's lock: no other copy of the app may use it meanwhile.
      if (!same(pending.from, defaultDir, path, platform) && isDir(pending.from, fs)) setUserData(app, pending.from);
      if (!app.requestSingleInstanceLock()) return { abort: true, dir: pending.from, defaultDir, file, location, missing: null, notice: null };
      const result = copyData(pending.from, pending.to, { fs, path, platform });
      app.releaseSingleInstanceLock();
      if (result.ok) {
        location = { path: pending.toDefault ? null : pending.to, pending: null, cleanup: result.entries.length ? { path: pending.from, entries: result.entries } : null };
        notice = { kind: "moved", dir: pending.to, bytes: result.bytes, from: pending.from };
      } else {
        location = { ...location, pending: null };
        notice = { kind: "move-failed", reason: result.reason, dir: pending.to, needed: result.needed, free: result.free };
      }
    }
    try {
      location = writeLocation(file, location, { fs, path });
    } catch {
      // The choice could not be written: this start uses what it found.
      notice = { kind: "move-failed", reason: "not-writable", dir: pending.to };
      location = readLocation(file, { fs, path });
      location = { ...location, pending: null };
    }
  }
  const where = resolve({ defaultDir, location, fs });
  setUserData(app, where.dir);
  return { abort: false, dir: where.dir, defaultDir, file, location, missing: where.missing, notice };
}

// After the app ran from the new folder for a while: the old folder's
// entries the copy took (and only those) go, the folder too when it is empty
// then (never the default folder, which keeps the choice). Only when the old
// folder still looks like Flowplan's and is neither the current nor the
// default one nor around them. Async; returns "removed", "kept" (refused)
// or "failed" (try again at the next start).
async function removeOld(cleanup, { current, defaultDir, fs, path = nodePath, platform = process.platform, home = "" }) {
  const dir = cleanup.path;
  if (!isDir(dir, fs)) return "removed";
  const defaultOne = same(dir, defaultDir, path, platform);
  if (inside(current, dir, path, platform) || inside(dir, current, path, platform)) return "kept";
  if (!defaultOne && (inside(defaultDir, dir, path, platform) || inside(dir, defaultDir, path, platform))) return "kept";
  if (path.parse(dir).root === dir || (home && same(dir, home, path, platform))) return "kept";
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return "failed";
  }
  if (!names.includes("Local State") && !names.includes("config.json")) return "kept";
  let failed = false;
  for (const name of cleanup.entries) {
    if (isLocationFile(name)) continue;
    try {
      await fs.promises.rm(path.join(dir, name), { recursive: true, force: true, maxRetries: 3 });
    } catch {
      failed = true;
    }
  }
  if (!defaultOne)
    try {
      if (!fs.readdirSync(dir).filter((n) => !IGNORABLE.has(n)).length) fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  return failed ? "failed" : "removed";
}

// 1.5 GB, 320 MB in the person's language.
function formatBytes(bytes, locale = "en") {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = Math.max(0, Number(bytes) || 0);
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  let text;
  try {
    text = value.toLocaleString(locale, { maximumFractionDigits: unit >= 3 ? 1 : 0 });
  } catch {
    text = String(Math.round(value));
  }
  return `${text} ${units[unit]}`;
}

module.exports = { LOCATION_FILE, PORTABLE_LOCATION_FILE, SKIP_DIRS, locationFile, parseLocation, readLocation, writeLocation, resolve, listData, freeSpace, isDataFolder, planMove, requestMove, copyData, start, removeOld, inside, formatBytes, marginFor };
