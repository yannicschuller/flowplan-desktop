// The Start menu shortcut of the Windows ZIP (flowplan#1241). Windows shows
// an app's notifications only when a shortcut in the Start menu carries its
// AppUserModelId (main.js sets "app.flowplan.desktop"); without one it drops
// them without a word. The setup (NSIS) makes that shortcut; the ZIP, unpacked
// anywhere, has none. So a ZIP copy makes it itself on start:
// %APPDATA%\Microsoft\Windows\Start Menu\Programs\Flowplan.lnk – the place
// and name the per-user setup uses – when it is missing or points to a copy
// that is gone or to another ZIP copy (a newer version unpacked elsewhere: the
// copy started last is the one the Start menu opens). A shortcut of an
// installed copy that is still there stays as it is: it carries the same id,
// so this copy's notifications show too. The setup's own copy never touches
// the shortcut. Windows may take a moment to notice a new shortcut: the very
// first notifications after it was made can still be missing.
//
// The decision is a plain function without Electron (test/features.mjs);
// apply() reads and writes the shortcut.
const fs = require("node:fs");
const path = require("node:path");

const APP_ID = "app.flowplan.desktop";
const NAME = "Flowplan.lnk";

// The shortcut's path, or null without a usable %APPDATA%.
function shortcutPath(env = process.env) {
  const base = String(env.APPDATA || "");
  if (!base || !path.win32.isAbsolute(base)) return null;
  return path.win32.join(base, "Microsoft", "Windows", "Start Menu", "Programs", NAME);
}

const samePath = (a, b) => path.win32.normalize(String(a || "")).toLowerCase() === path.win32.normalize(String(b || "")).toLowerCase();

// What to do: "create" (missing), "replace" (points elsewhere or lacks the
// id) or null (fine as it is, or someone else's to keep). existing: the
// shortcut as shell.readShortcutLink reads it, null when there is none, or
// "unreadable". installed(target): whether that target is a copy of the
// setup that is still there.
function shortcutAction({ existing, execPath, installed = () => false, exists = () => true }) {
  if (existing === null || existing === undefined) return "create";
  if (existing === "unreadable" || typeof existing !== "object") return null;
  if (samePath(existing.target, execPath)) return existing.appUserModelId === APP_ID ? null : "replace";
  if (existing.target && exists(existing.target) && installed(existing.target)) return null;
  return "replace";
}

function shortcutOptions(execPath) {
  return {
    target: execPath,
    cwd: path.win32.dirname(execPath),
    description: "Flowplan",
    icon: execPath,
    iconIndex: 0,
    appUserModelId: APP_ID,
  };
}

// Makes or fixes the shortcut; the action taken, or null. Never throws.
function apply({ shell, execPath = process.execPath, env = process.env, installed, existsSync = fs.existsSync }) {
  try {
    const file = shortcutPath(env);
    if (!file) return null;
    let existing = null;
    if (existsSync(file)) {
      try {
        existing = shell.readShortcutLink(file);
      } catch {
        existing = "unreadable";
      }
    }
    const action = shortcutAction({ existing, execPath, installed, exists: existsSync });
    if (!action) return null;
    if (action === "create") fs.mkdirSync(path.win32.dirname(file), { recursive: true });
    return shell.writeShortcutLink(file, action, shortcutOptions(execPath)) ? action : null;
  } catch {
    return null;
  }
}

module.exports = { APP_ID, shortcutPath, shortcutAction, shortcutOptions, apply };
