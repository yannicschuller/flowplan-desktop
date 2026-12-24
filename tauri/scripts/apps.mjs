// Starting and stopping the two apps, for scripts/probe.mjs and
// scripts/measure.mjs. Stops exactly the processes it started.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
export const option = (name, fallback = null) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
export const WINDOW = { width: 1320, height: 860 };

// A process of its own session on Linux and macOS: what it starts can be
// found (processes.mjs) and stopped with it.
export function start(file, args, env = {}) {
  const child = spawn(file, args, { detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
  const app = { child, log: "", pid: child.pid, ended: false };
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (part) => (app.log = (app.log + part).slice(-20000)));
  app.end = new Promise((done) => {
    child.once("exit", (code, signal) => {
      app.ended = true;
      app.code = code ?? signal;
      done();
    });
    child.once("error", (error) => {
      app.ended = true;
      app.log += String(error);
      done();
    });
  });
  return app;
}
// `pids`: the app's processes as last seen, for those that outlive it.
export async function stop(app, pids = []) {
  if (!app.ended) app.child.kill();
  await Promise.race([app.end, sleep(6000)]);
  await sleep(1000);
  for (const pid of new Set([...(app.ended ? [] : [app.pid]), ...pids]))
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  await sleep(500);
}

// The Tauri app at an address, with its data in `dir` (macOS: WebKit keeps
// it under the app's identifier, whatever the flag says).
export const startTauri = (file, url, dir, args = [], env = {}) => start(file, [`--url=${url}`, `--data-dir=${dir}`, ...args], env);

// The released Electron app with one profile for `url`; no update check.
export function startElectron(file, url, dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "config.json"), JSON.stringify({ server: new URL(url).origin, window: WINDOW }));
  return start(file, [`--user-data-dir=${dir}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])], { FLOWPLAN_UPDATE_URL: "http://127.0.0.1:1/", FLOWPLAN_HINT_DELAY: "600000" });
}
