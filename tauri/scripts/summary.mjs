// The probe's JSON files as one Markdown table, what failed first:
//   node scripts/summary.mjs <results/probe-tauri.json> <results/probe-electron.json> …
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const probes = process.argv.slice(2).flatMap((file) => {
  try {
    return [{ name: basename(file, ".json").replace("probe-", ""), ...JSON.parse(readFileSync(file, "utf8")) }];
  } catch (error) {
    console.log(`${file}: ${error.message}\n`);
    return [];
  }
});
const cell = (r) => (!r ? "–" : r.worked === true ? "works" : !r.exists ? "**missing**" : r.worked === false ? `**fails**: ${r.detail}` : `there, not tried${r.detail === "only looked up" ? "" : `: ${r.detail}`}`).replaceAll("|", "/").replaceAll("\n", " ");
const names = [...new Set(probes.flatMap((p) => Object.keys(p.results)))];
const rank = (name) => Math.min(...probes.map((p) => ({ false: 0, null: 1, true: 2 })[String(p.results[name]?.worked ?? null)]));
names.sort((a, b) => rank(a) - rank(b));
for (const p of probes) console.log(`- ${p.name}: ${p.failure ? `**${p.failure}** ` : ""}${p.engine || ""} \`${p.userAgent || "no answer"}\``);
console.log(`\n| | ${probes.map((p) => p.name).join(" | ")} |\n|---|${probes.map(() => "---|").join("")}`);
for (const name of names) console.log(`| ${name.replaceAll("|", "/")} | ${probes.map((p) => cell(p.results[name])).join(" | ")} |`);
