// The app's own settings beyond profiles and notifications, in one place:
// the tray / menu bar icon, launch at login, the quick capture shortcut,
// the spell checker's languages, Apple's on-device model (deviceAi) and
// the quick actions (more shortcuts for the capture window, capture-actions.js),
// "Stummschalten im Anruf" (callMuteShortcut, call-mute.js), the search
// window's shortcut and the "Heute" window (switcherShortcut, todayWindow,
// desk.js), "Erwähnungen durchlassen" (mentionsBreakThrough), "Fenster und
// Tabs wiederherstellen" (restoreWindows, session-restore.js), "Titelleiste
// des Systems verwenden" (nativeTitleBar, window-chrome.js), the instance
// rail (instanceRail, railUnloadMinutes, rail.js), the room for pages kept
// offline (offlineLimitMb, offline-pages.js)
// "Neuigkeiten nach Updates" (updateNotes: what "Was ist neu?" in the
// card shows after an update, updates.js) and "Beta-Versionen erhalten"
// (betaUpdates: the updater also offers pre-releases, updates.js).
// They live in config.json (`settings`), are changed from the menu and from
// pages/settings.html, and are checked here –
// plain functions without Electron, so test/security.mjs and
// test/features.mjs can run them with Node alone. Whatever comes from the
// file or from the settings page is checked again: unknown keys fall away,
// wrong types fall back to the default.

// Spell checking: German, English, Spanish, French, Hindi, Polish, European
// and Brazilian Portuguese and Russian (Chromium's Hunspell dictionaries; "es" is the one
// Spanish dictionary Chromium also serves for es-ES, es-419 and es-MX, "hi"
// the Hindi one for hi-IN), any of them (at least one).
// Unless chosen otherwise (#989) the languages follow the app's language and
// the system's (automaticSpellLanguages), English when none of them is one
// of these – before 1.4.5 German, English and French for everyone, and an
// English writer got German and French suggestions. macOS ignores the list:
// its own spell checker picks the languages (setSpellCheckerLanguages does
// nothing there).
const SPELL_LANGUAGES = ["de-DE", "en-US", "es", "fr-FR", "hi", "pl", "pt-PT", "pt-BR", "ru"];
const FALLBACK_SPELL_LANGUAGE = "en-US";
// The fixed default up to 1.4.4. Every change of any setting wrote it into
// config.json (`spellLanguages`), so a stored list equal to it counts as
// "never chosen" and becomes the automatic one; a choice made from 1.4.5 on
// is kept under its own key (`spellLanguagesChosen`), whatever it holds.
const OLD_DEFAULT_SPELL_LANGUAGES = ["de-DE", "en-US", "fr-FR"];
// The automatic languages: those of the app's and the system's preferred
// languages ("en-GB" → en-US, "de-CH" → de-DE, "es-MX" → es, "hi-IN" → hi,
// "pt-AO" → pt-PT; of Portuguese only the first one named, as Linux adds a
// bare "pt" to "pt-BR") that the spell checker has (`available`, the session's
// availableSpellCheckerLanguages, when known), else English.
function automaticSpellLanguages(preferred = [], available = null) {
  const has = (language) => !Array.isArray(available) || !available.length || available.includes(language);
  const wanted = new Set();
  let portuguese = false;
  for (const tag of Array.isArray(preferred) ? preferred : []) {
    const [short, ...rest] = String(tag || "").toLowerCase().split(/[-_]/);
    if (short === "pt") {
      if (portuguese) continue;
      portuguese = true;
    }
    const language = short === "pt" && rest.includes("br") ? "pt-BR" : SPELL_LANGUAGES.find((l) => l.toLowerCase().split("-")[0] === short);
    if (language && has(language)) wanted.add(language);
  }
  const list = SPELL_LANGUAGES.filter((l) => wanted.has(l));
  return list.length ? list : [FALLBACK_SPELL_LANGUAGE];
}
// The person's own choice of languages in config.json's settings, or null
// for the automatic ones.
function chosenSpellLanguages(saved = {}) {
  if ("spellLanguagesChosen" in saved) return cleanLanguages(saved.spellLanguagesChosen, null);
  const old = cleanLanguages(saved.spellLanguages, null);
  return old && old.join() !== OLD_DEFAULT_SPELL_LANGUAGES.join() ? old : null;
}
const DEFAULT_SHORTCUT = "CommandOrControl+Shift+Space";
// "Neuigkeiten nach Updates": every release's notes, only breaking changes, none.
const UPDATE_NOTES = ["all", "breaking", "never"];

// Electron accelerators: modifiers joined with "+", then one key. Only what
// a global shortcut can use, at least one modifier (a single key would
// swallow typing in every other app), at most 60 characters.
const MODIFIERS = ["Command", "Cmd", "Control", "Ctrl", "CommandOrControl", "CmdOrCtrl", "Alt", "Option", "AltGr", "Shift", "Super", "Meta"];
const KEY = /^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Tab|Backspace|Delete|Insert|Return|Enter|Up|Down|Left|Right|Home|End|PageUp|PageDown|Escape|Esc|Plus|[)!@#$%^&*(:;<=>?_~{}|"',./\\`[\]-])$/;
function isShortcut(value) {
  if (typeof value !== "string" || !value || value.length > 60) return false;
  const parts = value.split("+");
  // "Plus" is the key for "+"; a trailing "+" would leave an empty part.
  if (parts.some((part) => !part)) return false;
  const key = parts.pop();
  if (!parts.length || !KEY.test(key)) return false;
  const seen = new Set();
  for (const part of parts) {
    if (!MODIFIERS.includes(part) || seen.has(part)) return false;
    seen.add(part);
  }
  // Shift alone is no modifier for a shortcut (it only types capitals).
  return !(parts.length === 1 && parts[0] === "Shift");
}

// The tray / menu bar icon is on by default on macOS (the menu bar), off on
// Windows and Linux (behaves differently on every Linux desktop, and with
// it closing the window keeps the app running).
function defaults(platform = process.platform, system = {}) {
  return {
    tray: platform === "darwin",
    launchAtLogin: false,
    startHidden: false,
    captureShortcut: DEFAULT_SHORTCUT,
    spellLanguages: automaticSpellLanguages(system.preferred, system.available),
    // Apple Intelligence on this Mac (device-ai.js): optional, on by default
    // where the helper exists – it only starts when a page asks. Off, the
    // helper never runs and the instance has no window.FlowplanDesktop.ai.
    deviceAi: true,
    // Quick actions (capture-actions.js): none until the person adds one.
    captureActions: [],
    // "Aufnahme behalten" (#941): a transcribed voice note keeps its
    // recording as an attachment beside the text.
    captureKeepVoice: true,
    // "Neuigkeiten nach Updates" (#223, updates.js): all, breaking, never.
    updateNotes: "all",
    // "Beta-Versionen erhalten" (updates.js): off – only regular releases.
    // On, the updater also offers the betas (GitHub pre-releases); off again,
    // an installed beta stays until the next release replaces it.
    betaUpdates: false,
    // "Stummschalten im Anruf" (call-mute.js): a global shortcut for the
    // microphone, active only during a call – off until chosen.
    callMuteShortcut: null,
    // The search window (#10, desk.js): ⌥Space / Alt+Space, changeable;
    // null is off.
    switcherShortcut: "Alt+Space",
    // The "Heute" / "Today" window at the tray icon (#10): off by default.
    todayWindow: false,
    // Notifications (#13): mentions still show during Flowplan's quiet
    // hours, "Nicht stören" and the system's Do Not Disturb where the app
    // can tell (desk.js).
    mentionsBreakThrough: false,
    // Windows, tabs and split views back at the start (session-restore.js).
    restoreWindows: true,
    // "Titelleiste des Systems verwenden" (flowplan#1374, window-chrome.js):
    // off – Flowplan's top bar is the title bar (the overlay's buttons on
    // Windows and Linux, the inset traffic lights on macOS); on, the
    // system's own title bar, from the next window on.
    nativeTitleBar: false,
    // The instance rail (#12, rail.js): shown from the second profile on;
    // views not in front for this long are unloaded (0: never).
    instanceRail: true,
    railUnloadMinutes: require("./rail").DEFAULT_UNLOAD,
    // "Offline verfügbar" (#14, offline-pages.js): MB for documents and
    // images of the pages kept offline.
    offlineLimitMb: require("./offline-pages").DEFAULT_LIMIT,
  };
}

function cleanLanguages(value, fallback) {
  if (!Array.isArray(value)) return fallback;
  const list = SPELL_LANGUAGES.filter((language) => value.includes(language));
  return list.length ? list : fallback;
}
// One value checked against its default; null for the shortcut means "off".
function cleanValue(key, value, base) {
  switch (key) {
    case "tray":
    case "launchAtLogin":
    case "startHidden":
    case "deviceAi":
    case "captureKeepVoice":
    case "todayWindow":
    case "mentionsBreakThrough":
    case "restoreWindows":
    case "nativeTitleBar":
    case "instanceRail":
    case "betaUpdates":
      return typeof value === "boolean" ? value : base[key];
    // Never one of the app's other shortcuts (shortcuts.js).
    case "switcherShortcut":
      if (value === null || value === false || value === "") return null;
      return isShortcut(value) && !["captureShortcut", "callMuteShortcut"].some((other) => require("./shortcuts").same(value, base[other])) ? value : base[key];
    case "railUnloadMinutes":
      return require("./rail").UNLOAD_CHOICES.includes(value) ? value : base[key];
    case "offlineLimitMb":
      return require("./offline-pages").LIMIT_CHOICES.includes(value) ? value : base[key];
    case "captureShortcut":
      if (value === null || value === false || value === "") return null;
      return isShortcut(value) ? value : base[key];
    // Never the quick capture's own combination.
    case "callMuteShortcut":
      if (value === null || value === false || value === "") return null;
      return isShortcut(value) && value !== base.captureShortcut ? value : base[key];
    case "updateNotes":
      return UPDATE_NOTES.includes(value) ? value : base[key];
    case "spellLanguages":
      return cleanLanguages(value, base[key]);
    case "captureActions":
      return Array.isArray(value) ? require("./capture-actions").cleanActions(value, base.captureShortcut) : base[key];
    default:
      return undefined;
  }
}
const savedOf = (config) => (config && typeof config.settings === "object" && config.settings ? config.settings : {});
// config.json → the settings, every value checked. `system` ({ preferred,
// available }, main.js) decides the automatic spell checking languages.
function settingsOf(config = {}, platform = process.platform, system = {}) {
  const base = defaults(platform, system);
  const saved = savedOf(config);
  const result = {};
  for (const key of Object.keys(base)) {
    if (key === "spellLanguages") result[key] = chosenSpellLanguages(saved) || base[key];
    else result[key] = key in saved ? cleanValue(key, saved[key], { ...base, ...result }) : base[key];
  }
  return result;
}
// A change from the menu or the settings page: only known keys with valid
// values; everything else is dropped. Returns what config.json keeps: the
// settings, with the spell checking languages as `spellLanguagesChosen` (the
// person's choice, or null while they follow the automatic ones).
function applyPatch(config = {}, patch = {}, platform = process.platform, system = {}) {
  const current = settingsOf(config, platform, system);
  const next = { ...current };
  let chosen = chosenSpellLanguages(savedOf(config));
  if (patch && typeof patch === "object")
    for (const key of Object.keys(current)) {
      if (!(key in patch)) continue;
      const value = cleanValue(key, patch[key], current);
      if (value === undefined) continue;
      next[key] = value;
      // Only a valid list is a choice (an invalid one keeps what was there).
      if (key === "spellLanguages" && cleanLanguages(patch[key], null)) chosen = value;
    }
  // Hidden at login only means something when the app starts at login.
  if (!next.launchAtLogin) next.startHidden = false;
  // A new main shortcut takes precedence over a quick action's.
  if (patch && "captureShortcut" in patch) next.captureActions = require("./capture-actions").cleanActions(next.captureActions, next.captureShortcut);
  const { spellLanguages, ...stored } = next;
  return { ...stored, spellLanguagesChosen: chosen };
}

// The sections the settings page opens at (flowplan#1191): the web app's
// "Desktop-Einstellungen öffnen" and its search hits for desktop settings
// (window.FlowplanDesktop.openAppSettings, preload.js, which checks the
// same list), the rail's "App-Einstellungen …". A name → [the section of
// pages/settings.html, the group in it to point at or null]. Anything else
// opens the settings as they are.
const SECTIONS = {
  general: ["general", null],
  tray: ["general", "group-tray"],
  start: ["general", "group-start"],
  calls: ["general", "group-calls"],
  rail: ["general", "group-rail"],
  capture: ["capture", null],
  search: ["desk", null],
  notifications: ["alerts", null],
  offline: ["offline", null],
  data: ["data-folder", null],
  spelling: ["spelling", null],
  "apple-intelligence": ["device-ai", null],
  "device-calendars": ["device-calendars", null],
  updates: ["updates", null],
};
const cleanSection = (value) => (typeof value === "string" && Object.hasOwn(SECTIONS, value) ? value : "");

// The shortcut as people read it: ⌘⇧Space on macOS, Ctrl+Shift+Space elsewhere.
function shortcutLabel(value, platform = process.platform) {
  if (!value) return "";
  const mac = platform === "darwin";
  const names = mac
    ? { CommandOrControl: "⌘", CmdOrCtrl: "⌘", Command: "⌘", Cmd: "⌘", Control: "⌃", Ctrl: "⌃", Alt: "⌥", Option: "⌥", AltGr: "⌥", Shift: "⇧", Super: "⌘", Meta: "⌘" }
    : { CommandOrControl: "Ctrl", CmdOrCtrl: "Ctrl", Command: "Super", Cmd: "Super", Control: "Ctrl", Ctrl: "Ctrl", Alt: "Alt", Option: "Alt", AltGr: "AltGr", Shift: "Shift", Super: "Super", Meta: "Super" };
  const parts = value.split("+");
  const key = parts.pop();
  const mods = parts.map((part) => names[part] || part);
  return mac ? `${mods.join("")}${key}` : [...mods, key].join("+");
}

module.exports = { SECTIONS, cleanSection, SPELL_LANGUAGES, OLD_DEFAULT_SPELL_LANGUAGES, automaticSpellLanguages, DEFAULT_SHORTCUT, UPDATE_NOTES, isShortcut, defaults, settingsOf, applyPatch, shortcutLabel };
