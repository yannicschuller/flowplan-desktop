// Global shortcuts compared and checked (#10): the search window's
// shortcut (⌥Space on macOS, Alt+Space on Windows and Linux) against the
// app's own shortcuts (quick capture, its quick actions, "Stummschalten im
// Anruf") and the combinations the system keeps for itself (Spotlight,
// switching windows, the input source …). A combination the system or
// another app holds anyway is reported when registering fails (desk.js);
// this file catches what can be known before. Plain functions without
// Electron, for test/desk.mjs.
const { isShortcut } = require("./settings");

const DEFAULT_SWITCHER_SHORTCUT = "Alt+Space";

// "CmdOrCtrl+Shift+K" on this platform: modifiers as one set of real keys
// (Command/Control/Alt/Shift/Super) and the key, both in one spelling.
function parse(accelerator, platform = process.platform) {
  if (!isShortcut(accelerator)) return null;
  const mac = platform === "darwin";
  const names = {
    CommandOrControl: mac ? "Command" : "Control",
    CmdOrCtrl: mac ? "Command" : "Control",
    Command: mac ? "Command" : "Super",
    Cmd: mac ? "Command" : "Super",
    Control: "Control",
    Ctrl: "Control",
    Alt: "Alt",
    Option: "Alt",
    AltGr: "Alt",
    Shift: "Shift",
    Super: mac ? "Command" : "Super",
    Meta: mac ? "Command" : "Super",
  };
  const keys = { Return: "Enter", Esc: "Escape" };
  const parts = accelerator.split("+");
  const key = parts.pop();
  const mods = [...new Set(parts.map((p) => names[p]))].sort();
  return { mods, key: keys[key] || (key.length === 1 ? key.toUpperCase() : key) };
}
// One spelling per combination: "Alt+Command+Space".
function canonical(accelerator, platform = process.platform) {
  const parsed = parse(accelerator, platform);
  return parsed ? [...parsed.mods, parsed.key].join("+") : null;
}
const same = (a, b, platform = process.platform) => !!a && !!b && canonical(a, platform) !== null && canonical(a, platform) === canonical(b, platform);

// What the systems keep for themselves (canonical spelling). Registering
// one either fails or takes it away from the system – both not wanted.
const SYSTEM = {
  darwin: {
    "Command+Space": "spotlight",
    "Alt+Command+Space": "finderSearch",
    "Control+Space": "inputSource",
    "Control+Alt+Space": "inputSource",
    "Command+Tab": "appSwitcher",
    "Command+Shift+Tab": "appSwitcher",
    "Command+Q": "quit",
    "Command+Shift+3": "screenshot",
    "Command+Shift+4": "screenshot",
    "Command+Shift+5": "screenshot",
    "Control+Up": "missionControl",
    "Control+Down": "missionControl",
    "Control+Command+Q": "lockScreen",
    "Control+Command+Space": "emoji",
  },
  win32: {
    "Alt+Tab": "appSwitcher",
    "Alt+Shift+Tab": "appSwitcher",
    "Alt+F4": "closeWindow",
    "Alt+Control+Delete": "securityScreen",
    "Control+Shift+Escape": "taskManager",
    "Control+Escape": "startMenu",
    "Super+Space": "inputSource",
    "Super+L": "lockScreen",
    "Super+D": "desktop",
    "Super+Tab": "appSwitcher",
    "Super+V": "clipboard",
    "Super+Shift+S": "screenshot",
    "Super+Period": "emoji",
  },
  linux: {
    "Alt+Tab": "appSwitcher",
    "Alt+Shift+Tab": "appSwitcher",
    "Alt+F4": "closeWindow",
    "Alt+F2": "runCommand",
    "Alt+Control+Delete": "logOut",
    "Alt+Control+T": "terminal",
    "Super+Space": "inputSource",
    "Super+L": "lockScreen",
    "Super+Tab": "appSwitcher",
  },
};
// Notes that do not block: on a Mac ⌥Space types a non-breaking space in
// some keyboard layouts; on Windows Alt+Space opens a window's system menu
// (the menu stays in reach through right-clicking the title bar); on Linux
// several desktops give Alt+Space the window menu – registering then fails
// and is reported.
const NOTES = {
  darwin: { "Alt+Space": "nbsp" },
  win32: { "Alt+Space": "windowMenu" },
  linux: { "Alt+Space": "windowMenu" },
};

// A wanted shortcut checked: { ok, problem, owner, note }.
//   problem "invalid"  – no shortcut at all (or a key without modifier)
//   problem "app"      – one of the app's own shortcuts (owner: its id)
//   problem "system"   – one the system keeps (owner: what for)
// `own`: [{ id, accelerator }] of the other shortcuts of the app.
function check(accelerator, { own = [], platform = process.platform } = {}) {
  if (!parse(accelerator, platform)) return { ok: false, problem: "invalid", owner: null, note: null };
  for (const other of own) if (other && other.accelerator && same(accelerator, other.accelerator, platform)) return { ok: false, problem: "app", owner: other.id, note: null };
  const key = canonical(accelerator, platform);
  const system = (SYSTEM[platform] || SYSTEM.linux)[key];
  if (system) return { ok: false, problem: "system", owner: system, note: null };
  return { ok: true, problem: null, owner: null, note: (NOTES[platform] || NOTES.linux)[key] || null };
}
// The app's own shortcuts besides `except`, from the settings.
function ownShortcuts(settings, except) {
  const list = [
    { id: "capture", accelerator: settings.captureShortcut },
    { id: "callMute", accelerator: settings.callMuteShortcut },
    { id: "switcher", accelerator: settings.switcherShortcut },
    ...(Array.isArray(settings.captureActions) ? settings.captureActions.map((a) => ({ id: `action:${a.id}`, accelerator: a.shortcut, name: a.name })) : []),
  ];
  return list.filter((s) => s.id !== except && s.accelerator);
}

// ⌘, going down, without another modifier.
const isMacSettingsKey = (input) => input.type === "keyDown" && input.key === "," && !!input.meta && !input.control && !input.alt && !input.shift;

module.exports = { isMacSettingsKey, DEFAULT_SWITCHER_SHORTCUT, parse, canonical, same, check, ownShortcuts, SYSTEM, NOTES };
