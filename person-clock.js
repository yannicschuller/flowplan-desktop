// The person's time format (flowplan#1276) for the app's own windows –
// quick capture, Today, the tray, the notifications menu – and the
// device's clock reported to the instance.
//
//   GET /api/me/clock          { clock: "auto" | "12" | "24", hours24 }:
//                              the person's setting (Settings → Appearance &
//                              language → Time format) and the clock the
//                              instance resolves for it
//   PUT /api/me/device-clock   { hours24 }: this computer's clock, which the
//                              instance uses on "automatic" where no device
//                              says it (push, e-mail, chat apps)
//
// Per profile: the setting is asked at most every few minutes (on a switch
// of profile, back at the computer), the device's clock is reported once
// per start and again when it changes. Older instances answer 404 to both:
// then the device's clock, as before, and nothing is asked again in this
// start. Plain functions (no Electron): test/features.mjs runs them.
const TTL = 5 * 60_000;

// The answer of GET /api/me/clock, checked; null when it is no such answer.
function parseClock(data) {
  if (!data || typeof data !== "object") return null;
  const clock = data.clock === "12" || data.clock === "24" || data.clock === "auto" ? data.clock : null;
  if (!clock) return null;
  return { clock, hours24: typeof data.hours24 === "boolean" ? data.hours24 : null };
}
// The clock for this computer's windows: the person's 12 or 24; on
// "automatic" this device's own (it is the one showing it), else what the
// instance resolved; without an answer the device's. null: unknown (the
// language's).
function resolveClock(setting, device) {
  const own = typeof device === "boolean" ? device : null;
  if (!setting) return own;
  if (setting.clock === "12") return false;
  if (setting.clock === "24") return true;
  return own ?? setting.hours24;
}

// deps: apiFor(profile) → the instance API (instance-api.js: clock(),
// reportDeviceClock(hours24)), device() → boolean | null, changed(profileId)
// when a profile's clock changed, now().
function createPersonClock({ apiFor, device, changed = () => {}, now = Date.now, ttl = TTL }) {
  const settings = new Map(); // profile id → { server, at, setting, older }
  const pending = new Map(); // profile id → promise
  const reported = new Map(); // profile id → "server|true"
  const deviceNow = () => {
    try {
      const value = device();
      return typeof value === "boolean" ? value : null;
    } catch {
      return null;
    }
  };
  const entryOf = (profile) => {
    const entry = profile && settings.get(profile.id);
    return entry && entry.server === profile.server ? entry : null;
  };
  function hours24For(profile) {
    return resolveClock(entryOf(profile)?.setting || null, deviceNow());
  }
  // Asks the instance again when the last answer is older than the TTL
  // (force: always; an older instance: never again). Resolves to the clock.
  function refresh(profile, { force = false } = {}) {
    if (!profile) return Promise.resolve(deviceNow());
    const entry = entryOf(profile);
    if (entry && (entry.older || (!force && now() - entry.at < ttl))) return Promise.resolve(hours24For(profile));
    if (pending.has(profile.id)) return pending.get(profile.id);
    const before = hours24For(profile);
    const run = (async () => {
      try {
        const answer = await apiFor(profile).clock();
        // null: an instance without the endpoint (404).
        settings.set(profile.id, { server: profile.server, at: now(), setting: answer ? parseClock(answer) : null, older: answer === null });
      } catch {
        // Offline or signed out: what was known stays, asked again next time.
        const known = entryOf(profile);
        if (known) known.at = now() - ttl;
      } finally {
        pending.delete(profile.id);
      }
      const after = hours24For(profile);
      if (after !== before) changed(profile.id);
      return after;
    })();
    pending.set(profile.id, run);
    return run;
  }
  // The device's clock to the instance: once per start and value; an older
  // instance (404) or an error is let be (an error: tried again next time).
  async function report(profile) {
    const value = deviceNow();
    if (!profile || typeof value !== "boolean") return false;
    const key = `${profile.server}|${value}`;
    if (reported.get(profile.id) === key) return false;
    reported.set(profile.id, key);
    try {
      await apiFor(profile).reportDeviceClock(value);
      return true;
    } catch (e) {
      if (!(e && e.kind === "rejected" && e.status === 404)) reported.delete(profile.id);
      return false;
    }
  }
  // The system's clock changed: report it again and tell those whose
  // windows show it ("automatic").
  function deviceChanged(profiles = []) {
    for (const profile of profiles) {
      void report(profile);
      changed(profile.id);
    }
  }
  function forget(profileId) {
    settings.delete(profileId);
    reported.delete(profileId);
  }
  return { hours24For, refresh, report, deviceChanged, forget };
}

module.exports = { TTL, parseClock, resolveClock, createPersonClock };
