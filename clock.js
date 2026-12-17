// The device's clock (#1267): whether the system's regional format shows
// the time in 24 hours. Quick capture sends it with its preview, so the
// instance words the reminder chip as the date chip here does ("12:00",
// not "12:00 PM" next to "Thu, Dec 17, 12:00"); null where the system
// does not say.
function hoursOf(tag) {
  if (typeof tag !== "string" || !tag) return null;
  try {
    const cycle = new Intl.DateTimeFormat(tag.replace(/_/g, "-"), { hour: "numeric" }).resolvedOptions().hourCycle;
    return cycle === "h23" || cycle === "h24" ? true : cycle === "h11" || cycle === "h12" ? false : null;
  } catch {
    return null;
  }
}
// app.getSystemLocale(): the regional format of the system (Windows:
// "Region → Format", macOS: the region), not the language of the app.
function deviceHours24(app) {
  let tag = "";
  try {
    tag = typeof app.getSystemLocale === "function" ? app.getSystemLocale() : "";
  } catch {}
  return hoursOf(tag);
}
module.exports = { deviceHours24, hoursOf };
