// Touch ID for the mail vault (macOS): a secret the instance's page made is
// sealed by the helper native/touch-id for this Mac's Secure Enclave and
// comes back only after the system's Touch ID prompt. The page wraps the
// vault's key with it (flowplan's lib/app-biometric.ts, lib/mail-vault.ts);
// the instance never sees it. The iPhone and Android apps have the same
// (window.FlowplanApp.biometricUnlock). Passkeys can't do this here: the ones
// in Electron's window give no PRF output, and the iCloud Keychain is out of
// the window's reach.
//
// Kept per profile in the app's data folder (touch-id/<profile id>.json, mode
// 0600): only the sealed form, useless without this Mac and a finger enrolled
// when it was made. Removing the profile removes it. The helper asks every
// time, also when another program of the same person starts it.
//
// No Electron here: main.js hands in the helper's command and the folder;
// test/touch-id.mjs runs it with Node alone and a stand-in helper.
const path = require("node:path");
const nodeFs = require("node:fs");
const { spawn: nodeSpawn } = require("node:child_process");

const PROFILE = /^[A-Za-z0-9_-]{1,64}$/;
// 32 bytes, base64url without padding.
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const BASE64 = /^[A-Za-z0-9+/]{4,8192}={0,2}$/;
const SLOTS = ["mail"];
const CODES = ["cancelled", "unavailable", "missing", "busy", "refused", "failed"];
const QUICK_MS = 15_000;
const PROMPT_MS = 180_000;
// Its name stands in the system's prompt.
const HELPER = "Flowplan Touch ID";

const failure = (code) => Object.assign(new Error(code), { code: CODES.includes(code) ? code : "failed" });
const toBase64 = (secret) => Buffer.from(secret, "base64url").toString("base64");
const toSecret = (value) => Buffer.from(value, "base64").toString("base64url");

// The helper's command: Contents/MacOS/Flowplan Touch ID in the packaged Mac
// app; outside it FLOWPLAN_TOUCH_ID_HELPER (a stand-in for the tests, "off"
// for none) or the Swift build in native/.
function helperCommand({ platform, packaged, appDir, env = {}, execPath, exists }) {
  if (packaged) {
    if (platform !== "darwin" || !execPath) return null;
    const file = path.join(path.dirname(execPath), HELPER);
    return exists(file) ? { command: file, args: [], env: {} } : null;
  }
  const wanted = env.FLOWPLAN_TOUCH_ID_HELPER;
  if (wanted) {
    if (wanted === "off") return null;
    const file = path.resolve(appDir, wanted);
    if (!exists(file)) return null;
    if (/\.m?js$/.test(file)) return { command: execPath, args: [file], env: { ELECTRON_RUN_AS_NODE: "1" } };
    return { command: file, args: [], env: {} };
  }
  if (platform !== "darwin") return null;
  const built = path.join(appDir, "native", "touch-id", ".build", "release", "touch-id");
  return exists(built) ? { command: built, args: [], env: {} } : null;
}

function createTouchId({ helper, dir, fs = nodeFs, spawn = nodeSpawn, reason = () => "unlock Flowplan Mail" }) {
  let busy = false;
  const file = (profileId) => {
    if (!PROFILE.test(String(profileId))) throw failure("refused");
    return path.join(dir, `${profileId}.json`);
  };
  const slotOf = (slot) => {
    if (!SLOTS.includes(slot)) throw failure("refused");
    return slot;
  };
  const read = (profileId) => {
    const slots = {};
    try {
      const saved = JSON.parse(fs.readFileSync(file(profileId), "utf8"));
      for (const slot of SLOTS) {
        const entry = saved?.v === 1 ? saved.slots?.[slot] : null;
        if (entry && BASE64.test(entry.key) && BASE64.test(entry.sealed)) slots[slot] = { key: entry.key, sealed: entry.sealed };
      }
    } catch {}
    return slots;
  };
  const write = (profileId, slots) => {
    const target = file(profileId);
    if (!Object.keys(slots).length) return fs.rmSync(target, { force: true });
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temporary = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ v: 1, slots }), { mode: 0o600 });
    fs.renameSync(temporary, target);
  };
  // One command, its JSON in and out. Never logs what went through.
  const run = (command, request, ms) =>
    new Promise((resolve, reject) => {
      if (!helper) return reject(failure("unavailable"));
      let proc;
      try {
        proc = spawn(helper.command, [...helper.args, command], { stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, ...helper.env }, windowsHide: true });
      } catch {
        return reject(failure("failed"));
      }
      let out = "";
      const timer = setTimeout(() => {
        proc.kill();
        reject(failure("cancelled"));
      }, ms);
      proc.on("error", () => {
        clearTimeout(timer);
        reject(failure("failed"));
      });
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (chunk) => {
        if (out.length < 32_768) out += chunk;
      });
      proc.on("close", () => {
        clearTimeout(timer);
        let answer = null;
        try {
          answer = JSON.parse(out);
        } catch {}
        if (!answer || typeof answer !== "object") reject(failure("failed"));
        else if (answer.error) reject(failure(answer.error));
        else resolve(answer);
      });
      proc.stdin.on("error", () => {});
      proc.stdin.end(request ? JSON.stringify(request) : "");
    });
  // One prompt at a time, in the whole app.
  const alone = async (work) => {
    if (busy) throw failure("busy");
    busy = true;
    try {
      return await work();
    } finally {
      busy = false;
    }
  };
  return {
    present: !!helper,
    async status(profileId) {
      const { available } = await run("status", null, QUICK_MS).catch(() => ({ available: false }));
      return { available: available === true, kind: available === true ? "fingerprint" : null, slots: Object.keys(read(profileId)) };
    },
    // Setting up asks for the finger once too, so a finger that does not
    // work shows before the vault relies on it.
    async save(profileId, slot, secret) {
      slotOf(slot);
      file(profileId);
      if (typeof secret !== "string" || !SECRET.test(secret)) throw failure("refused");
      return alone(async () => {
        const { key, sealed } = await run("seal", { secret: toBase64(secret) }, QUICK_MS);
        if (!BASE64.test(key) || !BASE64.test(sealed)) throw failure("failed");
        const opened = await run("open", { key, sealed, reason: reason() }, PROMPT_MS);
        if (typeof opened.secret !== "string" || toSecret(opened.secret) !== secret) throw failure("failed");
        write(profileId, { ...read(profileId), [slot]: { key, sealed } });
      });
    },
    async read(profileId, slot) {
      slotOf(slot);
      const entry = read(profileId)[slot];
      if (!entry) throw failure("missing");
      return alone(async () => {
        try {
          const { secret } = await run("open", { ...entry, reason: reason() }, PROMPT_MS);
          const text = typeof secret === "string" ? toSecret(secret) : "";
          if (!SECRET.test(text)) throw failure("failed");
          return text;
        } catch (error) {
          // The fingers changed: it never opens again.
          if (error?.code === "missing") this.remove(profileId, slot);
          throw error;
        }
      });
    },
    remove(profileId, slot) {
      const slots = read(profileId);
      delete slots[slotOf(slot)];
      write(profileId, slots);
    },
    forget(profileId) {
      try {
        fs.rmSync(file(profileId), { force: true });
      } catch {}
    },
  };
}

module.exports = { createTouchId, helperCommand, CODES, SLOTS, HELPER };
