// Times of day in the app (#1267, flowplan#1276).
//
// - The device's clock: whether the system shows the time in 24 hours.
//   macOS has a switch of its own for it ("24-Hour Time", the user default
//   AppleICUForce24HourTime / AppleICUForce12HourTime), which the region in
//   app.getSystemLocale() does not reflect: read first. Windows and Linux:
//   the regional format of the system (Windows: "Region → Format"). null
//   where the system does not say. The web app gets it as
//   window.FlowplanDesktop.hours24 (preload.js) for the setting
//   "Automatic"; quick capture sends it with its preview.
// - timeOptions / formatTime: a time of day in a given clock, for the app's
//   own windows (quick capture, Today, the tray, the notifications menu):
//   "15:00" in 24 hours, "3:00 PM" in 12 (never "03:00 PM"), and in the
//   language's clock where the person's is not known (null).
//
// Used by the main process (require) and by the app's own pages (<script>,
// window.flowplanClock).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.flowplanClock = factory();
})(typeof self !== "undefined" ? self : this, function () {
  function hoursOf(tag) {
    if (typeof tag !== "string" || !tag) return null;
    try {
      const cycle = new Intl.DateTimeFormat(tag.replace(/_/g, "-"), { hour: "numeric" }).resolvedOptions().hourCycle;
      return cycle === "h23" || cycle === "h24" ? true : cycle === "h11" || cycle === "h12" ? false : null;
    } catch {
      return null;
    }
  }
  // macOS: System Settings → General → Date & Time → "24-Hour Time" (and
  // the older "Use a 24-hour clock" in Language & Region) writes one of the
  // two user defaults; neither set: the region decides. getUserDefault
  // answers false for a key that is not there, so only true counts.
  function macHours24(systemPreferences) {
    if (!systemPreferences || typeof systemPreferences.getUserDefault !== "function") return null;
    try {
      if (systemPreferences.getUserDefault("AppleICUForce24HourTime", "boolean") === true) return true;
      if (systemPreferences.getUserDefault("AppleICUForce12HourTime", "boolean") === true) return false;
    } catch {}
    return null;
  }
  // app.getSystemLocale(): the regional format of the system, not the
  // language of the app. options: { systemPreferences, platform } – the
  // macOS switch only where platform is "darwin".
  function deviceHours24(app, { systemPreferences, platform } = {}) {
    if (platform === "darwin") {
      const forced = macHours24(systemPreferences);
      if (forced !== null) return forced;
    }
    let tag = "";
    try {
      tag = app && typeof app.getSystemLocale === "function" ? app.getSystemLocale() : "";
    } catch {}
    return hoursOf(tag);
  }
  // Intl options for a time of day (with `extra`, e.g. the weekday).
  function timeOptions(hours24, extra = {}) {
    if (hours24 === true) return { ...extra, hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
    if (hours24 === false) return { ...extra, hour: "numeric", minute: "2-digit", hourCycle: "h12" };
    return { ...extra, hour: "2-digit", minute: "2-digit" };
  }
  // Without a clock the language's, named all the same (so 12 hours never
  // read "03:00 PM").
  function formatTime(at, tag, hours24, extra = {}) {
    const date = at instanceof Date ? at : new Date(at);
    let format;
    try {
      format = new Intl.DateTimeFormat(tag || undefined, { hour: "numeric" });
    } catch {
      format = new Intl.DateTimeFormat(undefined, { hour: "numeric" });
    }
    const locale = format.resolvedOptions().locale;
    const clock = typeof hours24 === "boolean" ? hours24 : hoursOf(locale);
    return new Intl.DateTimeFormat(locale, timeOptions(clock, extra)).format(date);
  }
  // A property's own time format ("12" or "24") wins over the clock.
  function hoursFor(format, hours24) {
    return format === "12" ? false : format === "24" ? true : hours24;
  }
  return { hoursOf, macHours24, deviceHours24, timeOptions, formatTime, hoursFor };
});
