// A stand-in for native/device-calendars: the same commands and JSON, no
// EventKit. FAKE_CALENDARS names a JSON file { access, calendars, events,
// afterRequest } that it reads on every start (a test changes it between
// calls); "request" sets access to afterRequest. FAKE_CALENDARS_LOG gets one
// line per start with the arguments. "watch" says "changed" after 50 ms and
// then whenever the file's `changed` grows, until stdin closes. Used by
// test/device-calendars.mjs.
import { appendFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";

const file = process.env.FAKE_CALENDARS;
const read = () => JSON.parse(readFileSync(file, "utf8"));
const args = process.argv.slice(2);
if (process.env.FAKE_CALENDARS_LOG) appendFileSync(process.env.FAKE_CALENDARS_LOG, `${JSON.stringify(args)}\n`);
const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const state = read();
const command = args[0];

if (command === "status") out({ access: state.access });
else if (command === "request") {
  if (state.access === "not-determined") {
    writeFileSync(`${file}.tmp`, JSON.stringify({ ...state, access: state.afterRequest || "granted" }));
    renameSync(`${file}.tmp`, file);
  }
  out({ access: read().access });
} else if (state.access !== "granted" && command !== "watch") out({ access: state.access, error: "no-access" });
else if (command === "calendars") out({ access: "granted", calendars: state.calendars });
else if (command === "events") {
  const wanted = [];
  let start = null;
  let end = null;
  for (let i = 1; i < args.length; i += 2) {
    if (args[i] === "--calendar") wanted.push(args[i + 1]);
    if (args[i] === "--start") start = args[i + 1];
    if (args[i] === "--end") end = args[i + 1];
  }
  if (!start || !end) {
    out({ error: "usage", message: "--start and --end" });
    process.exit(1);
  }
  out({ access: "granted", events: state.events.filter((e) => wanted.includes(e.calendarId)) });
} else if (command === "watch") {
  out({ type: "watching", access: state.access });
  let seen = state.changed || 0;
  setTimeout(() => out({ type: "changed" }), 50);
  const timer = setInterval(() => {
    let now = seen;
    try {
      now = read().changed || 0;
    } catch {} // the test is writing the file
    if (now > seen) {
      seen = now;
      out({ type: "changed" });
    }
  }, 30);
  process.stdin.on("end", () => {
    clearInterval(timer);
    process.exit(0);
  });
  process.stdin.resume();
} else {
  out({ error: "usage", message: "unknown command" });
  process.exit(1);
}
