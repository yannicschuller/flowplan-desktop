// The app as the Mac App Store version (FLOWPLAN_STORE_BUILD=1): no check
// for updates in the menu, no "Updates" and no "Storage location" in the
// settings, and an old choice of a data folder is not followed.
// Usage: node test/store-app.mjs (Linux without a display: xvfb-run).
import { _electron as electron } from "playwright";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const data = mkdtempSync(join(tmpdir(), "flowplan-store-"));
const other = join(data, "other");
const home = join(data, "home");
mkdirSync(other);
mkdirSync(home);
writeFileSync(join(home, "data-location.json"), JSON.stringify({ path: other }));

const app = await electron.launch({
  executablePath: require("electron"),
  args: [".", `--user-data-dir=${home}`],
  cwd: new URL("..", import.meta.url).pathname,
  env: { ...process.env, XDG_CONFIG_HOME: join(data, "xdg"), FLOWPLAN_STORE_BUILD: "1" },
});
try {
  await app.firstWindow();
  assert.equal(await app.evaluate(({ app }) => app.getPath("userData")), home);
  const menu = (id) => app.evaluate(({ Menu }, id) => !!Menu.getApplicationMenu()?.getMenuItemById(id), id);
  assert.equal(await menu("settings"), true);
  assert.equal(await menu("check-updates"), false);
  assert.equal(await menu("restart-to-update"), false);
  const opened = app.waitForEvent("window", (page) => page.url().includes("settings.html"));
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("settings").click());
  const settings = await opened;
  await settings.waitForFunction(() => document.querySelector('#nav button[data-section="updates"]')?.hidden);
  const shown = await settings.evaluate(() => [...document.querySelectorAll("#nav button")].filter((b) => !b.hidden).map((b) => b.dataset.section));
  assert.ok(shown.includes("general") && shown.includes("offline"));
  assert.ok(!shown.includes("updates") && !shown.includes("data-folder"), shown.join(" "));
  const info = await settings.evaluate(() => window.flowplanDesktop.settings.get());
  assert.equal(info.store, true);
  assert.equal(info.dataFolder, null);
  if (process.env.SHOTS) await settings.screenshot({ path: join(process.env.SHOTS, "store-settings.png") });
  console.log("✔ Store-Version: keine Update-Suche, kein Speicherort");
} finally {
  await app.close().catch(() => {});
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
