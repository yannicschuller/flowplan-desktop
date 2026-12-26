// The Mac App Store version (electron-builder's `mas` target, build/mas/):
// the same app inside Apple's App Sandbox. Electron says so itself
// (process.mas); FLOWPLAN_STORE_BUILD=1 pretends it for the tests, in an
// unpackaged app only.
//
// What is different there, all of it decided from storeBuild():
// - Updates come from the App Store alone (its rules forbid any other way):
//   the updater is not even in the package, and the menu, the tray and the
//   settings offer no check (updates.js, main.js, pages/settings-page.js).
// - The data stays in the app's own container: a folder chosen by the person
//   is out of the sandbox's reach on the next start, so the settings do not
//   offer one (data-folder.js is asked for the default folder only).
//
// The helpers in Contents/MacOS inherit the app's sandbox and its
// permissions (build/mas/entitlements.inherit.plist).
const STORE = "Mac App Store";

function storeBuild({ mas = process.mas, packaged = true, env = process.env } = {}) {
  return mas === true || (!packaged && env.FLOWPLAN_STORE_BUILD === "1");
}

module.exports = { STORE, storeBuild };
