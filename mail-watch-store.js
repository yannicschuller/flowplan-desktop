// The sign-ins of the mail accounts watched while Flowplan is closed
// (mail-watch.js): one file in the app's user data folder
// (mail-watch.json), always encrypted with the system's key store
// (Electron safeStorage: the macOS Keychain, DPAPI on Windows, the Secret
// Service / KWallet on Linux). Without a key store nothing is kept – unlike
// quick capture, a mail password never lies in a plain file – and the
// watch cannot be switched on (`available()` false).
//
// Besides the sign-ins, the file keeps per account the last UID seen and
// the folder's UIDVALIDITY, so a restart announces only mail that came
// since. Never a sender, subject or message.
//
// Plain functions: the cipher and the file system are passed in, so
// test/mail-watch.mjs runs this with Node alone. A file that cannot be
// decrypted (another computer's key store, a damaged file) is removed: it
// only ever held copies of what the vault keeps, and the page hands the
// sign-in over again when the person switches the watch on.
const path = require("node:path");

const VERSION = 1;

// cipher: { available: bool, encrypt(string) → Buffer, decrypt(Buffer) → string }
function createMailWatchStore({ file, cipher, fs = require("node:fs") }) {
  const available = () => !!(cipher && cipher.available);
  let cache = null;
  function read() {
    if (cache) return cache;
    cache = { entries: [], marks: {} };
    if (!available()) return cache;
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      return cache;
    }
    try {
      const outer = JSON.parse(text);
      if (!outer || outer.v !== VERSION || outer.encrypted !== true || typeof outer.data !== "string") throw new Error("format");
      const data = JSON.parse(cipher.decrypt(Buffer.from(outer.data, "base64")));
      cache = {
        entries: Array.isArray(data.entries) ? data.entries.filter((e) => e && typeof e.profileId === "string" && typeof e.accountId === "string") : [],
        marks: data.marks && typeof data.marks === "object" ? data.marks : {},
      };
    } catch {
      try {
        fs.unlinkSync(file);
      } catch {}
    }
    return cache;
  }
  function write(next) {
    cache = next;
    if (!next.entries.length) {
      try {
        fs.unlinkSync(file);
      } catch {}
      return;
    }
    if (!available()) throw new Error("no-keystore");
    const data = Buffer.from(cipher.encrypt(JSON.stringify(next))).toString("base64");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ v: VERSION, encrypted: true, data }), { mode: 0o600 });
    fs.renameSync(temporary, file);
  }
  const key = (profileId, accountId) => `${profileId}:${accountId}`;
  const without = (state, keep) => {
    const entries = state.entries.filter(keep);
    const keys = new Set(entries.map((e) => key(e.profileId, e.accountId)));
    const marks = Object.fromEntries(Object.entries(state.marks).filter(([k]) => keys.has(k)));
    return { entries, marks };
  };
  return {
    available,
    // Every watched account (with its sign-in: for the main process only).
    list: () => read().entries.slice(),
    get: (profileId, accountId) => read().entries.find((e) => e.profileId === profileId && e.accountId === accountId) || null,
    // Adds or replaces one account's sign-in. A new sign-in keeps the
    // account's marks (the same mailbox).
    put(entry) {
      if (!available()) throw new Error("no-keystore");
      const state = read();
      const entries = state.entries.filter((e) => !(e.profileId === entry.profileId && e.accountId === entry.accountId));
      entries.push(entry);
      write({ entries, marks: state.marks });
    },
    // A rotated OAuth refresh token (Microsoft sends a new one with each
    // access token).
    updateAuth(profileId, accountId, auth) {
      const state = read();
      const entries = state.entries.map((e) => (e.profileId === profileId && e.accountId === accountId ? { ...e, auth } : e));
      write({ entries, marks: state.marks });
    },
    remove(profileId, accountId) {
      write(without(read(), (e) => !(e.profileId === profileId && e.accountId === accountId)));
    },
    // Every account of a profile (the profile removed, signed out there,
    // the vault deleted).
    removeProfile(profileId) {
      write(without(read(), (e) => e.profileId !== profileId));
    },
    // Another person signed in on the profile: the accounts of anyone else go.
    removeOthers(profileId, userId) {
      const removed = read().entries.filter((e) => e.profileId === profileId && e.userId !== userId);
      if (removed.length) write(without(read(), (e) => !(e.profileId === profileId && e.userId !== userId)));
      return removed;
    },
    mark: (profileId, accountId) => read().marks[key(profileId, accountId)] || null,
    setMark(profileId, accountId, mark) {
      const state = read();
      if (!state.entries.some((e) => e.profileId === profileId && e.accountId === accountId)) return;
      const k = key(profileId, accountId);
      const before = state.marks[k];
      if (before && before.uidValidity === mark.uidValidity && before.lastUid === mark.lastUid) return;
      write({ entries: state.entries, marks: { ...state.marks, [k]: { uidValidity: mark.uidValidity, lastUid: mark.lastUid } } });
    },
  };
}

module.exports = { createMailWatchStore };
