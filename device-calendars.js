// Device calendars (macOS): the Mac's calendars – every account in
// Calendar.app: iCloud, Exchange, Google added in macOS, "On My Mac",
// subscriptions – read through the helper native/device-calendars
// (EventKit, read-only) and sent to the Flowplan instance, which keeps one
// calendar database per device calendar:
//
//   POST   /api/device-calendars/sync  { workspaceId, source, range, events, restart?, spaceId? }
//                                     → { databaseId, created, updated, removed }
//   DELETE /api/device-calendars      { deviceId, calendarId } (unlink)
//
// The instance replaces the calendar's events in `range` with the ones
// sent. More than MAX_EVENTS in a range go as several requests, each for a
// part of the range with the events that start in it (splitRange), so a
// later part never removes what an earlier one sent.
//
// No Electron here: main.js hands in the helper's command, the profiles'
// instance APIs (instance-api.js, the profile's own session) and config.json;
// test/device-calendars.mjs runs it with Node alone against a stand-in
// helper and instance. Windows and Linux have no helper: nothing is offered
// there but the note that this is a Mac feature. Processes are only ever
// stopped by their own PID.
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { spawn: nodeSpawn } = require("node:child_process");

const DAY = 86_400_000;
const PAST_DAYS = 30;
const FUTURE_DAYS = 365;
const MAX_EVENTS = 5000;
const SYNC_MINUTES = 15;
const LIMITS = { title: 500, location: 500, notes: 10_000, url: 2000, calendars: 200, output: 64 * 1024 * 1024, events: 100_000, name: 120 };
const TIMING = { helperMs: 60_000, requestMs: 600_000, startDelayMs: 20_000, changeDelayMs: 30_000, requestTimeoutMs: 120_000 };
const ACCESS = ["granted", "not-determined", "denied", "restricted", "write-only"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ZONE_RE = /^[A-Za-z0-9_+\-/]{1,64}$/;

const isId = (value) => typeof value === "string" && UUID.test(value);
const isCalendarId = (value) => typeof value === "string" && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value);
// One line of text: control characters become spaces.
const line = (value, max) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
// Text with its line breaks (notes).
const block = (value, max) =>
  typeof value === "string"
    ? value
        .replace(/\r\n?/g, "\n")
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
        .trim()
        .slice(0, max)
    : "";
// An instant as ISO 8601 in UTC, to the second.
const isoSeconds = (date) => new Date(date).toISOString().replace(/\.\d{3}Z$/, "Z");
function validDay(value) {
  if (typeof value !== "string" || !DAY_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}
// YYYY-MM-DD plus n days (calendar days, no time zone involved).
function addDays(day, n) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
// Local midnight of the day n days from `now`.
function localMidnight(now, n) {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
}

// The range kept in sync: from 30 days ago to a year ahead, whole local days.
function syncRange(now = Date.now()) {
  return { start: isoSeconds(localMidnight(now, -PAST_DAYS)), end: isoSeconds(localMidnight(now, FUTURE_DAYS + 1)) };
}

// One event of the helper → one event of the request, or null.
//   uid: the event's id and the start of its occurrence (recurring events
//   come once per occurrence; a moved occurrence keeps its original start,
//   so it stays the same record).
//   All-day: start and end as days, the end exclusive (EventKit names the
//   last day).
function eventOf(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.status === "canceled") return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!id || id.length > 512 || /[\u0000-\u001f\u007f]/.test(id)) return null;
  const occurrence = Date.parse(raw.occurrence);
  let event;
  if (raw.allDay === true) {
    if (!validDay(raw.startDay)) return null;
    const last = validDay(raw.lastDay) && raw.lastDay >= raw.startDay ? raw.lastDay : raw.startDay;
    event = { start: raw.startDay, end: addDays(last, 1), allDay: true };
  } else {
    const start = Date.parse(raw.start);
    if (!Number.isFinite(start)) return null;
    const end = Date.parse(raw.end);
    event = { start: isoSeconds(start), end: isoSeconds(Number.isFinite(end) && end >= start ? end : start), allDay: false };
  }
  const at = Number.isFinite(occurrence) ? isoSeconds(occurrence) : event.start;
  const result = { uid: `${id}@${at}`, title: line(raw.title, LIMITS.title), ...event };
  const location = line(raw.location, LIMITS.location);
  if (location) result.location = location;
  const notes = block(raw.notes, LIMITS.notes);
  if (notes) result.notes = notes;
  if (typeof raw.url === "string" && raw.url.length <= LIMITS.url && /^https?:\/\//i.test(raw.url)) {
    try {
      result.url = new URL(raw.url).href;
    } catch {}
  }
  if (typeof raw.timeZone === "string" && ZONE_RE.test(raw.timeZone)) result.timeZone = raw.timeZone;
  return result;
}

// When an event starts, as a number to sort by: an all-day event at the
// local midnight of its day.
function startOf(event) {
  if (event.allDay) {
    const [y, m, d] = event.start.split("-").map(Number);
    return new Date(y, m - 1, d).getTime();
  }
  return Date.parse(event.start);
}

// The events of one calendar → the parts of the range to send, each with at
// most `max` events: [{ range, events }]. Events with the same start stay
// in one part; the parts cover the range without a gap. No events: one part
// with none (the instance removes what is gone).
function splitRange(range, events, max = MAX_EVENTS) {
  const sorted = events.map((event) => ({ event, at: startOf(event) })).sort((a, b) => a.at - b.at || (a.event.uid < b.event.uid ? -1 : a.event.uid > b.event.uid ? 1 : 0));
  if (sorted.length <= max) return [{ range: { ...range }, events: sorted.map((s) => s.event) }];
  const parts = [];
  let i = 0;
  while (i < sorted.length) {
    let j = Math.min(i + max, sorted.length);
    if (j < sorted.length) {
      // Never between two events with the same start.
      let k = j;
      while (k > i && sorted[k].at === sorted[k - 1].at) k--;
      if (k > i) j = k;
      else {
        // More than `max` events start at one moment: the rest of them is left out.
        const at = sorted[j - 1].at;
        let skip = j;
        while (skip < sorted.length && sorted[skip].at === at) skip++;
        sorted.splice(j, skip - j);
      }
    }
    parts.push({ from: i, to: j });
    i = j;
  }
  return parts.map(({ from, to }, index) => ({
    range: {
      start: index === 0 ? range.start : isoSeconds(sorted[from].at),
      end: index === parts.length - 1 ? range.end : isoSeconds(sorted[to].at),
    },
    events: sorted.slice(from, to).map((s) => s.event),
  }));
}

// A calendar of the helper, checked.
function calendarOf(raw) {
  if (!raw || typeof raw !== "object" || !isCalendarId(raw.id)) return null;
  const calendar = { id: raw.id, title: line(raw.title, LIMITS.name) || "…", account: line(raw.account, LIMITS.name), accountType: line(raw.accountType, 20) || "other", kind: line(raw.kind, 20) || "calendar" };
  if (typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color)) calendar.color = raw.color.toLowerCase();
  return calendar;
}

// `source` of the request: this Mac and the calendar.
function sourceOf(device, calendar) {
  const source = { deviceId: device.deviceId, deviceName: line(device.deviceName, LIMITS.name) || "Mac", platform: "macos", calendarId: calendar.id, title: calendar.title };
  if (calendar.color) source.color = calendar.color;
  if (calendar.account) source.account = calendar.account;
  return source;
}

// The requests for one calendar.
// `connect` ({ spaceId }): switched on here and not synced since, so a calendar
// disconnected before is connected again (410 without `restart`), its database
// in the chosen space (Flowplan 0.17.1+, flowplan#1887).
function requestsFor({ workspaceId, device, calendar, range, events, connect = null, max = MAX_EVENTS }) {
  const source = sourceOf(device, calendar);
  const extra = connect ? { restart: true, ...(connect.spaceId ? { spaceId: connect.spaceId } : {}) } : {};
  return splitRange(range, events, max).map((part) => ({ workspaceId, source, range: part.range, events: part.events, ...extra }));
}

// What config.json keeps (`deviceCalendars`), checked when read.
//   deviceId   – a random id for this Mac, made once
//   profileId, workspaceId – where the calendars go
//   spaceId    – the space newly chosen calendars go into (none: the private one)
//   calendars  – the chosen calendars' ids
//   connect    – those of them not synced since they were chosen
//   results    – per calendar the last sync's outcome
//   lastSync   – when the last sync ended (ms)
function stateOf(raw, makeId = randomUUID) {
  const saved = raw && typeof raw === "object" ? raw : {};
  const results = {};
  const calendars = Array.isArray(saved.calendars) ? [...new Set(saved.calendars.filter(isCalendarId))].slice(0, LIMITS.calendars) : [];
  if (saved.results && typeof saved.results === "object")
    for (const id of calendars) {
      const r = saved.results[id];
      if (!r || typeof r !== "object") continue;
      results[id] = {
        at: Number.isFinite(r.at) ? r.at : null,
        ok: r.ok === true,
        ...(isId(r.databaseId) ? { databaseId: r.databaseId } : {}),
        ...(typeof r.error === "string" && /^[a-z-]{1,30}$/.test(r.error) ? { error: r.error } : {}),
        ...(Number.isInteger(r.events) ? { events: r.events } : {}),
      };
    }
  return {
    deviceId: isId(saved.deviceId) ? saved.deviceId : makeId(),
    profileId: typeof saved.profileId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(saved.profileId) ? saved.profileId : null,
    workspaceId: isId(saved.workspaceId) ? saved.workspaceId : null,
    spaceId: isId(saved.spaceId) ? saved.spaceId : null,
    calendars,
    connect: Array.isArray(saved.connect) ? calendars.filter((id) => saved.connect.includes(id)) : [],
    results,
    lastSync: Number.isFinite(saved.lastSync) ? saved.lastSync : null,
  };
}

// What went wrong, as one word the settings page turns into a sentence.
function errorCode(error) {
  if (!error) return "error";
  if (error.code === "no-access") return "no-access";
  if (error.code === "helper") return "helper";
  if (error.kind === "rejected" && error.status === 404) return "old-server";
  if (error.kind === "offline") return "offline";
  if (error.kind === "signed-out") return "signed-out";
  if (error.kind === "too-large") return "too-large";
  if (error.kind === "rejected") return "rejected";
  if (error.kind === "server") return "server";
  return "error";
}

class CalendarError extends Error {
  constructor(code, detail = "") {
    super(detail || code);
    this.code = code;
  }
}

// The helper's command: Contents/MacOS/device-calendars in the packaged Mac
// app; outside it FLOWPLAN_DEVICE_CALENDARS_HELPER (a stand-in for the
// tests, "off" for none) or the Swift build in native/.
function helperCommand({ platform, packaged, appDir, env = {}, execPath, exists }) {
  if (packaged) {
    if (platform !== "darwin" || !execPath) return null;
    const file = path.join(path.dirname(execPath), "device-calendars");
    return exists(file) ? { command: file, args: [], env: {} } : null;
  }
  const wanted = env.FLOWPLAN_DEVICE_CALENDARS_HELPER;
  if (wanted) {
    if (wanted === "off") return null;
    const file = path.resolve(appDir, wanted);
    if (!exists(file)) return null;
    if (/\.m?js$/.test(file)) return { command: execPath, args: [file], env: { ELECTRON_RUN_AS_NODE: "1" } };
    return { command: file, args: [], env: {} };
  }
  if (platform !== "darwin") return null;
  const built = path.join(appDir, "native", "device-calendars", ".build", "release", "device-calendars");
  return exists(built) ? { command: built, args: [], env: {} } : null;
}

// The service main.js keeps.
//   helper       { command, args, env } or null (not a Mac / no helper)
//   read/write   config.json's `deviceCalendars`
//   profiles()   [{ id, name, server }]; activeProfile() one of them
//   apiFor(p)    instance-api.js for that profile
//   deviceName() this Mac's name; label(p) a profile's name
//   onChange()   the settings page shows the new state
function createDeviceCalendars({ helper, spawn = nodeSpawn, read, write, profiles, activeProfile, apiFor, deviceName = () => "Mac", label = (p) => p.name || p.server, now = Date.now, timing = {}, onChange = () => {}, onEvent = () => {} }) {
  const times = { ...TIMING, ...timing };
  let running = null;
  let interval = null;
  let startTimer = null;
  let changeTimer = null;
  let watcher = null;
  let lastError = null;
  let accessCache = null;
  let started = false;

  const load = () => {
    const raw = read();
    const state = stateOf(raw);
    // The device id is made once and kept.
    if (!raw || raw.deviceId !== state.deviceId) write({ ...(raw && typeof raw === "object" ? raw : {}), deviceId: state.deviceId });
    return state;
  };
  const save = (state) => write(state);

  // One command of the helper → its JSON answer.
  function run(args, { timeout = times.helperMs } = {}) {
    if (!helper) return Promise.reject(new CalendarError("unsupported"));
    return new Promise((resolve, reject) => {
      let proc;
      try {
        proc = spawn(helper.command, [...helper.args, ...args], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...helper.env }, windowsHide: true });
      } catch (error) {
        return reject(new CalendarError("helper", String(error?.message || error)));
      }
      const chunks = [];
      let size = 0;
      let done = false;
      const finish = (error, value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(value);
      };
      const timer = setTimeout(() => {
        try {
          if (proc.pid) process.kill(proc.pid, "SIGKILL");
        } catch {}
        finish(new CalendarError("helper", "timed out"));
      }, timeout);
      timer.unref?.();
      proc.stdout.on("data", (data) => {
        size += data.length;
        if (size > LIMITS.output) {
          try {
            if (proc.pid) process.kill(proc.pid, "SIGKILL");
          } catch {}
          return finish(new CalendarError("helper", "answer too long"));
        }
        chunks.push(data);
      });
      proc.stderr.on("data", () => {});
      proc.on("error", (error) => finish(new CalendarError("helper", error.code || error.message)));
      proc.on("close", () => {
        const text = Buffer.concat(chunks).toString("utf8").trim().split("\n").pop() || "";
        let data = null;
        try {
          data = JSON.parse(text);
        } catch {}
        if (!data || typeof data !== "object") return finish(new CalendarError("helper", "no answer"));
        if (typeof data.access === "string" && ACCESS.includes(data.access)) accessCache = data.access;
        if (data.error === "no-access") return finish(new CalendarError("no-access"));
        if (data.error) return finish(new CalendarError("helper", line(data.message || data.error, 200)));
        finish(null, data);
      });
    });
  }

  async function access() {
    if (!helper) return "unsupported";
    try {
      const data = await run(["status"]);
      return ACCESS.includes(data.access) ? data.access : "denied";
    } catch {
      return "error";
    }
  }
  async function calendars() {
    const data = await run(["calendars"]);
    return (Array.isArray(data.calendars) ? data.calendars : []).map(calendarOf).filter(Boolean);
  }

  const profileOf = (id) => profiles().find((p) => p.id === id) || null;
  // Where the calendars go: the saved profile and workspace, else the
  // active profile and its first workspace.
  async function target(state) {
    const profile = profileOf(state.profileId) || activeProfile();
    if (!profile) throw new CalendarError("no-profile");
    let workspaceId = profile.id === state.profileId ? state.workspaceId : null;
    if (!workspaceId) {
      const boot = await apiFor(profile).bootstrap();
      workspaceId = boot.workspace || boot.workspaces[0]?.id || null;
    }
    if (!workspaceId) throw new CalendarError("no-workspace");
    return { profile, workspaceId };
  }

  async function syncOnce(reason) {
    const state = load();
    if (!helper || !state.calendars.length) return state;
    onEvent("sync", { reason, calendars: state.calendars.length });
    const results = { ...state.results };
    const connected = [];
    const at = now();
    try {
      const known = await calendars();
      const { profile, workspaceId } = await target(state);
      const api = apiFor(profile);
      const range = syncRange(at);
      const chosen = state.calendars.map((id) => known.find((c) => c.id === id)).filter(Boolean);
      // A chosen calendar the Mac no longer has: said so, nothing removed.
      for (const id of state.calendars) if (!chosen.some((c) => c.id === id)) results[id] = { at, ok: false, error: "missing" };
      if (chosen.length) {
        const args = ["events", "--start", range.start, "--end", range.end];
        for (const c of chosen) args.push("--calendar", c.id);
        const data = await run(args, { timeout: times.requestMs });
        const raw = Array.isArray(data.events) ? data.events.slice(0, LIMITS.events) : [];
        const byCalendar = new Map(chosen.map((c) => [c.id, []]));
        const seen = new Set();
        for (const item of raw) {
          const list = byCalendar.get(item?.calendarId);
          const event = list && eventOf(item);
          if (!event || seen.has(`${item.calendarId}\n${event.uid}`)) continue;
          seen.add(`${item.calendarId}\n${event.uid}`);
          list.push(event);
        }
        for (const calendar of chosen) {
          const events = byCalendar.get(calendar.id);
          try {
            let databaseId = null;
            for (const body of requestsFor({ workspaceId, device: { deviceId: state.deviceId, deviceName: deviceName() }, calendar, range, events, connect: state.connect.includes(calendar.id) ? { spaceId: state.spaceId } : null })) {
              const answer = await api.request("/api/device-calendars/sync", { method: "POST", json: body, timeout: times.requestTimeoutMs });
              if (isId(answer?.databaseId)) databaseId = answer.databaseId;
            }
            connected.push(calendar.id);
            results[calendar.id] = { at, ok: true, events: events.length, ...(databaseId ? { databaseId } : {}) };
          } catch (error) {
            results[calendar.id] = { at, ok: false, error: errorCode(error) };
            // An older instance or no connection: the other calendars fail the same way.
            if (["old-server", "offline", "signed-out"].includes(errorCode(error))) {
              for (const c of chosen) if (!results[c.id] || results[c.id].at !== at) results[c.id] = { at, ok: false, error: errorCode(error) };
              break;
            }
          }
        }
      }
      lastError = null;
    } catch (error) {
      lastError = error.code && error.code !== "helper" ? error.code : errorCode(error);
      for (const id of state.calendars) results[id] = { at, ok: false, error: lastError };
    }
    const current = load();
    const next = { ...current, results, connect: current.connect.filter((id) => !(connected.includes(id) && state.connect.includes(id))), lastSync: now() };
    save(next);
    return next;
  }

  // One sync at a time; a change while one runs makes one more after it
  // (the running one may have read the calendars before the change).
  let again = false;
  function sync(reason = "manual") {
    if (running) {
      if (reason === "changed") again = true;
      return running;
    }
    running = syncOnce(reason).finally(() => {
      running = null;
      onChange();
      if (again && started) {
        again = false;
        void sync("changed").catch(() => {});
      }
    });
    return running;
  }

  // Unlinks calendars on the instance (best effort: an older instance or no
  // connection leaves them; the database stays there either way).
  async function unlink(profile, ids, deviceId) {
    if (!profile || !ids.length) return;
    const api = apiFor(profile);
    for (const calendarId of ids)
      try {
        await api.request("/api/device-calendars", { method: "DELETE", json: { deviceId, calendarId } });
      } catch {}
  }

  // The settings page's view.
  async function view() {
    const state = load();
    const result = {
      supported: !!helper,
      access: helper ? await access() : "unsupported",
      calendars: [],
      chosen: state.calendars,
      results: state.results,
      lastSync: state.lastSync,
      running: !!running,
      error: lastError,
      profiles: profiles().map((p) => ({ id: p.id, name: line(label(p), LIMITS.name) })),
      profileId: null,
      workspaceId: null,
      workspaces: [],
      spaceId: null,
      spaces: [],
    };
    if (!helper) return result;
    if (result.access === "granted")
      try {
        result.calendars = await calendars();
      } catch (error) {
        result.error = error.code || "helper";
      }
    const profile = profileOf(state.profileId) || activeProfile();
    if (profile) {
      result.profileId = profile.id;
      try {
        const boot = await apiFor(profile).bootstrap();
        result.workspaces = boot.workspaces;
        const saved = profile.id === state.profileId && boot.workspaces.some((w) => w.id === state.workspaceId) ? state.workspaceId : null;
        result.workspaceId = saved || boot.workspace || boot.workspaces[0]?.id || null;
      } catch (error) {
        result.workspaceId = profile.id === state.profileId ? state.workspaceId : null;
        result.workspacesError = errorCode(error);
      }
      // The spaces to choose from; none from an instance before 0.17.1.
      if (result.workspaceId && !result.workspacesError)
        try {
          const answer = await apiFor(profile).request(`/api/device-calendars/spaces?workspaceId=${encodeURIComponent(result.workspaceId)}`);
          result.spaces = (Array.isArray(answer?.spaces) ? answer.spaces : []).filter((s) => isId(s?.id)).map((s) => ({ id: s.id, name: line(s.name, LIMITS.name) || s.id }));
          // A chosen one that is gone: back to the private one.
          if (result.spaces.some((s) => s.id === state.spaceId)) result.spaceId = state.spaceId;
          else if (state.spaceId) save({ ...load(), spaceId: null });
        } catch {}
    }
    return result;
  }

  // A change from the settings page: the calendars, the profile, the workspace.
  async function set(patch = {}) {
    const state = load();
    const next = { ...state };
    const before = { profile: profileOf(state.profileId) || activeProfile(), workspaceId: state.workspaceId, calendars: state.calendars };
    if (typeof patch.profileId === "string" && profileOf(patch.profileId)) {
      if (patch.profileId !== state.profileId) next.workspaceId = null;
      next.profileId = patch.profileId;
    }
    if (isId(patch.workspaceId)) {
      if (!next.profileId) next.profileId = before.profile?.id || null;
      next.workspaceId = patch.workspaceId;
    }
    if (patch.spaceId === null || isId(patch.spaceId)) next.spaceId = patch.spaceId;
    if (Array.isArray(patch.calendars)) next.calendars = [...new Set(patch.calendars.filter(isCalendarId))].slice(0, LIMITS.calendars);
    // The first calendar chosen: its target is the one shown now.
    if (!next.profileId && next.calendars.length && before.profile) next.profileId = before.profile.id;
    const moved = (next.profileId || null) !== (state.profileId || null) || (next.workspaceId || null) !== (state.workspaceId || null);
    // The profile noted only now is the one shown all along: its space stays.
    if ((next.profileId || before.profile?.id) !== before.profile?.id || (next.workspaceId || null) !== (state.workspaceId || null)) next.spaceId = null;
    // Chosen now, or chosen for another target: connected by the next sync.
    next.connect = next.calendars.filter((id) => moved || state.connect.includes(id) || !state.calendars.includes(id));
    const dropped = moved ? state.calendars : state.calendars.filter((id) => !next.calendars.includes(id));
    next.results = Object.fromEntries(Object.entries(state.results).filter(([id]) => next.calendars.includes(id) && !(moved && state.calendars.includes(id))));
    save(stateOf(next));
    if (state.profileId) await unlink(before.profile, dropped, state.deviceId);
    apply();
    const added = next.calendars.some((id) => !state.calendars.includes(id));
    if (added || (moved && next.calendars.length)) void sync("settings").catch(() => {});
    return view();
  }

  async function requestAccess() {
    if (!helper) return view();
    await run(["request"], { timeout: 11 * 60_000 }).catch(() => null);
    accessCache = null;
    apply();
    return view();
  }

  // The watch: a long-running helper that says when the calendars changed.
  function startWatch() {
    if (watcher || !helper) return;
    let proc;
    try {
      proc = spawn(helper.command, [...helper.args, "watch"], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...helper.env }, windowsHide: true });
    } catch {
      return;
    }
    watcher = proc;
    let buffer = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (data) => {
      buffer += data;
      if (buffer.length > 65_536) buffer = buffer.slice(-1024);
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const text = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (/"type"\s*:\s*"changed"/.test(text)) changed();
      }
    });
    proc.stderr.on("data", () => {});
    proc.stdin.on("error", () => {});
    const gone = () => {
      if (watcher === proc) watcher = null;
    };
    proc.on("error", gone);
    proc.on("exit", gone);
    onEvent("watch", { pid: proc.pid });
  }
  function stopWatch() {
    const proc = watcher;
    watcher = null;
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
    try {
      proc.stdin.end();
    } catch {}
    const kill = setTimeout(() => {
      try {
        if (proc.pid && proc.exitCode === null) process.kill(proc.pid, "SIGTERM");
      } catch {}
    }, 2000);
    kill.unref?.();
    proc.once("exit", () => clearTimeout(kill));
  }
  // Several changes in a row (a calendar account syncing) make one sync.
  function changed() {
    clearTimeout(changeTimer);
    changeTimer = setTimeout(() => void sync("changed").catch(() => {}), times.changeDelayMs);
    changeTimer.unref?.();
  }

  // On while calendars are chosen: a sync shortly after the start, every 15
  // minutes and after changes; off, nothing runs.
  function apply() {
    const on = started && !!helper && load().calendars.length > 0;
    if (!on) {
      clearInterval(interval);
      interval = null;
      clearTimeout(startTimer);
      startTimer = null;
      clearTimeout(changeTimer);
      stopWatch();
      return;
    }
    if (!interval) {
      interval = setInterval(() => {
        void sync("interval").catch(() => {});
        // The watch went away (crashed): back with the next round.
        if (!watcher && accessCache === "granted") startWatch();
      }, SYNC_MINUTES * 60_000);
      interval.unref?.();
    }
    void access().then((value) => {
      accessCache = value;
      if (value === "granted" && started && load().calendars.length) startWatch();
    });
  }
  function start() {
    if (started || !helper) return;
    started = true;
    if (load().calendars.length) {
      startTimer = setTimeout(() => void sync("start").catch(() => {}), times.startDelayMs);
      startTimer.unref?.();
    }
    apply();
  }
  function stop() {
    started = false;
    apply();
  }

  return { supported: !!helper, view, set, sync, requestAccess, start, stop, access, calendars, status: () => ({ running: !!running, watching: !!watcher, interval: !!interval }) };
}

module.exports = {
  PAST_DAYS,
  FUTURE_DAYS,
  MAX_EVENTS,
  SYNC_MINUTES,
  LIMITS,
  TIMING,
  ACCESS,
  CalendarError,
  isoSeconds,
  addDays,
  syncRange,
  eventOf,
  splitRange,
  calendarOf,
  sourceOf,
  requestsFor,
  stateOf,
  errorCode,
  helperCommand,
  createDeviceCalendars,
};
