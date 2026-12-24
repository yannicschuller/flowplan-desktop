// Every process that belongs to an app, with its memory and CPU time.
//
// The system web views do not run inside the app's own process tree
// everywhere, and leaving them out is the usual mistake of such comparisons:
//   Linux    WebKitWebProcess and WebKitNetworkProcess are children of the
//            app. Memory: PSS (shared pages divided among their users).
//   Windows  msedgewebview2.exe are children of the app. Memory: private
//            working set (what the Task Manager shows).
//   macOS    com.apple.WebKit.* are started by launchd. They count when they
//            appeared after the app started. Memory: physical footprint
//            (what the Activity Monitor shows).
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The processes below `root` in a list of { pid, parent }.
function below(list, root) {
  const found = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of list)
      if (found.has(p.parent) && !found.has(p.pid)) {
        found.add(p.pid);
        grew = true;
      }
  }
  return list.filter((p) => found.has(p.pid));
}

const linux = {
  before: () => null,
  list(root) {
    const all = [];
    for (const pid of readdirSync("/proc").filter((n) => /^\d+$/.test(n)))
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        all.push({ pid: Number(pid), parent: Number(rest[1]), session: Number(rest[3]), cpu: (Number(rest[11]) + Number(rest[12])) / 100 });
      } catch {}
    const tree = new Set(below(all, root).map((p) => p.pid));
    return all
      .filter((p) => tree.has(p.pid) || p.session === root)
      .flatMap((p) => {
        try {
          const memory = Object.fromEntries([...readFileSync(`/proc/${p.pid}/smaps_rollup`, "utf8").matchAll(/^(\w+):\s+(\d+) kB$/gm)].map((m) => [m[1], m[2] * 1024]));
          return [{ pid: p.pid, name: readlinkSync(`/proc/${p.pid}/exe`).split("/").pop(), cpu: p.cpu, memory: memory.Pss, resident: memory.Rss }];
        } catch {
          return [];
        }
      });
  },
};

const windows = {
  before: () => null,
  list(root) {
    const script = `$m=@{}; Get-CimInstance Win32_PerfRawData_PerfProc_Process | % { $m[[int]$_.IDProcess]=$_.WorkingSetPrivate }
      Get-CimInstance Win32_Process | Select-Object @{n='pid';e={$_.ProcessId}},@{n='parent';e={$_.ParentProcessId}},@{n='name';e={$_.Name}},@{n='cpu';e={($_.KernelModeTime+$_.UserModeTime)/1e7}},@{n='memory';e={$m[[int]$_.ProcessId]}},@{n='resident';e={$_.WorkingSetSize}} | ConvertTo-Json -Compress`;
    const all = JSON.parse(execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8", maxBuffer: 1e8 }));
    return below(all, root).filter((p) => p.name !== "conhost.exe");
  },
};

let helper = null;
const mac = {
  all() {
    if (!helper) {
      helper = join(mkdtempSync(join(tmpdir(), "flowplan-processes-")), "processes");
      execFileSync("clang", ["-O1", "-o", helper, join(dirname(fileURLToPath(import.meta.url)), "processes-mac.c")]);
    }
    return execFileSync(helper, { encoding: "utf8", maxBuffer: 1e8 })
      .trim()
      .split("\n")
      .map((line) => line.split("\t"))
      .map(([pid, parent, responsible, memory, resident, cpu, name]) => ({ pid: +pid, parent: +parent, responsible: +responsible, memory: +memory, resident: +resident, cpu: +cpu, name }));
  },
  before: () => new Set(mac.all().map((p) => p.pid)),
  list(root, before) {
    const all = mac.all();
    const tree = below(all, root);
    return [...tree, ...all.filter((p) => p.name.startsWith("com.apple.WebKit") && !before.has(p.pid) && !tree.includes(p))];
  },
};

const system = { linux, win32: windows, darwin: mac }[process.platform];
export const before = () => system.before();
export const processesOf = (root, earlier) => system.list(root, earlier);
export const sum = (list, key) => list.reduce((total, p) => total + (p[key] || 0), 0);
