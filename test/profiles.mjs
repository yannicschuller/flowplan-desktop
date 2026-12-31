// Profiles in the running app: an old single address becomes the first
// profile, new profiles open in their own session (cookies never mix, not
// even for two profiles on the same instance), the menu switches, the window
// keeps to the active profile's instance, removing a profile deletes what its
// session stored, and --profile=<id> picks one at start. Two small stand-in
// instances are enough; no running Flowplan is needed.
// Usage: node test/profiles.mjs (Linux without a display: xvfb-run)
import { _electron as electron } from "playwright";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
// FLOWPLAN_APP: path of a packaged app executable instead of the dev build.
const packaged = process.env.FLOWPLAN_APP;
const executablePath = packaged || require("electron");

// Requests that carried a profile's custom headers to an instance they are
// not for (flowplan#860): none, ever.
const leaked = [];
// An instance that names itself and shows the cookies it receives.
function instance(label) {
  const server = createServer((req, res) => {
    if (req.headers["cf-access-client-id"] || req.headers["cf-access-client-secret"]) leaked.push(`${label} ${req.url}`);
    if (req.url === "/api/health") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ service: "flowplan" }));
    }
    if (req.url === "/set") {
      res.setHeader("Set-Cookie", `sid=${label}; Path=/; HttpOnly`);
      return res.end("ok");
    }
    res.setHeader("Content-Type", "text/html");
    res.end(`<!doctype html><title>Instance ${label}</title><h1>Instance ${label}</h1><p id="cookie">${req.headers.cookie || "none"}</p>`);
  });
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () =>
      done({
        origin: `http://localhost:${server.address().port}`,
        stop: () => new Promise((closed) => (server.close(closed), server.closeAllConnections())),
      }),
    ),
  );
}
const a = await instance("A");
const b = await instance("B");
const dir = mkdtempSync(join(tmpdir(), "flowplan-profiles-"));
const config = () => JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
// The classic switch between profiles' windows (with the cover); the
// instance rail (#12, on by default from the second profile on) has
// test/rail-app.mjs.
writeFileSync(join(dir, "config.json"), JSON.stringify({ server: a.origin, settings: { instanceRail: false } }));
const launch = (...args) =>
  electron.launch({
    executablePath,
    args: [...(packaged ? [] : ["."]), `--user-data-dir=${dir}`, ...args],
    cwd: new URL("..", import.meta.url).pathname,
  });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
// The window that shows something matching `test` (after a switch the old
// window goes once the new one shows).
async function windowWith(app, test, timeout = 30000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    for (const page of app.windows()) {
      if (page.isClosed()) continue;
      const ok = await page.evaluate(test).catch(() => false);
      if (ok) return page;
    }
    await sleep(200);
  }
  throw new Error(`no window with ${test}`);
}
const showing = (text) => new Function(`return document.body && document.body.innerText.includes(${JSON.stringify(text)})`);
const clickMenu = (app, id) => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).click(), id);
const cookieIn = (page) => page.textContent("#cookie");
const windowCount = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
async function oneWindow(app) {
  for (let i = 0; i < 50 && (await windowCount(app)) > 1; i++) await sleep(200);
  assert.equal(await windowCount(app), 1, "the previous profile's window is gone");
}
async function addProfile(app, name, origin) {
  await clickMenu(app, "add-profile");
  const setup = await windowWith(app, () => !!document.getElementById("form") && new URLSearchParams(location.search).get("add") === "1");
  await setup.fill("#server", origin);
  await setup.fill("#name", name);
  await setup.click("#submit");
}

let second, third;
{
  const app = await launch();
  let window = await windowWith(app, showing("Instance A"));
  // The single address became the first profile on the default session.
  assert.deepEqual(config().profiles, [{ id: "main", name: new URL(a.origin).host, server: a.origin, legacy: true }]);
  assert.equal(config().activeProfile, "main");
  console.log("✔ Einzelne Adresse wird erstes Profil");
  // The start's cover (the mark stacking, flowplan#851) goes once the
  // instance has loaded.
  const startCovers = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((c) => c.getURL().includes("switch.html")).length);
  for (let i = 0; i < 25 && (await startCovers()); i++) await sleep(200);
  assert.equal(await startCovers(), 0, "the start's cover is gone");
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), true);
  console.log("✔ Startbild mit dem Zeichen geht, sobald die Instanz da ist");

  await window.evaluate(() => fetch("/set"));
  await window.reload();
  assert.equal(await cookieIn(window), "sid=A");
  // The menu offers the profiles in the system language.
  const label = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("manage-profiles").label);
  assert.match(label, /^(Profile verwalten …|Manage Profiles…|Gérer les profils…)$/);

  // A second instance: its own session, nothing of A's cookies.
  await addProfile(app, "Privat", b.origin);
  window = await windowWith(app, showing("Instance B"));
  await oneWindow(app);
  assert.equal(await cookieIn(window), "none");
  await window.evaluate(() => fetch("/set"));
  second = config().profiles[1];
  assert.equal(second.name, "Privat");
  assert.equal(config().activeProfile, second.id);
  assert.equal(config().server, b.origin, "older versions find the active address");
  assert.equal(await window.evaluate(() => typeof window.flowplanDesktop), "undefined", "the instance has no bridge");
  // With two profiles the title names the profile.
  await sleep(300);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle()), "Instance B – Privat");
  console.log("✔ Neues Profil mit eigener Sitzung");

  // A third profile on the same instance as the first: a second account.
  await addProfile(app, "Zweites Konto", a.origin);
  window = await windowWith(app, () => document.title === "Instance A" && document.getElementById("cookie")?.textContent === "none");
  await oneWindow(app);
  third = config().profiles[2];
  console.log("✔ Zwei Profile auf derselben Instanz bleiben getrennt");

  // The window keeps to the active profile's instance: B opens in the
  // browser, not here.
  await app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (url) => void globalThis.opened.push(url);
  });
  await window.evaluate((url) => (location.href = url), `${b.origin}/`);
  await sleep(800);
  assert.equal(new URL(window.url()).origin, a.origin);
  assert.equal(await cookieIn(window), "none");
  assert.deepEqual(await app.evaluate(() => globalThis.opened), [`${b.origin}/`]);
  console.log("✔ Navigation bleibt beim aktiven Profil");

  // "Next Profile" (Ctrl/Cmd+Shift+P) wraps around to the first profile –
  // still signed in.
  const accelerator = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("next-profile").accelerator);
  assert.equal(accelerator, "CmdOrCtrl+Shift+P");
  // The switch keeps the window's size and place and shows the target's
  // name in between (switch-cover.js, flowplan#428).
  const placed = { x: 40, y: 50, width: 900, height: 700 };
  await app.evaluate(({ app, BrowserWindow }, placed) => {
    globalThis.covers = [];
    app.on("flowplan-switch-cover", (cover) => globalThis.covers.push(cover));
    BrowserWindow.getAllWindows()[0].setBounds(placed);
  }, placed);
  await sleep(600);
  const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  await clickMenu(app, "next-profile");
  window = await windowWith(app, () => document.getElementById("cookie")?.textContent === "sid=A");
  await oneWindow(app);
  assert.equal(config().activeProfile, "main");
  const after = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  assert.deepEqual(after, before, "the new profile's window is where the old one was");
  assert.equal(config().window.width, before.width, "saved: the normal size");
  const covers = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((c) => c.getURL().includes("switch.html")).length);
  for (let i = 0; i < 25 && (await covers()); i++) await sleep(200);
  assert.equal(await covers(), 0, "the cover is gone");
  const shown = await app.evaluate(() => globalThis.covers);
  assert.deepEqual(shown.map((c) => c.phase), ["in", "cover"], "faded in over the old window, out of the new one");
  assert.match(shown[1].name, /^localhost:/, "the target profile's name");
  assert.match(shown[1].text, /^(Profil wird geöffnet …|Opening profile…|Ouverture du profil…|正在打开账户…)$/);
  console.log("✔ Nächstes Profil per Menü, am selben Platz, mit Übergang");

  // Manage profiles: all three, the active one marked; rename in place.
  await clickMenu(app, "manage-profiles");
  window = await windowWith(app, () => document.querySelectorAll("#list li").length === 3);
  assert.equal(await window.getAttribute("#list li.active", "data-id"), "main");
  await window.fill('#list li[data-id="main"] input', "Arbeit");
  await window.dispatchEvent('#list li[data-id="main"] input', "change");
  for (let i = 0; i < 25 && config().profiles[0].name !== "Arbeit"; i++) await sleep(200);
  assert.equal(config().profiles[0].name, "Arbeit");
  // Saving draws the list anew: with Tab one is on the next control all the same.
  await window.fill('#list li[data-id="main"] input', "Büro");
  await window.press('#list li[data-id="main"] input', "Tab");
  for (let i = 0; i < 25 && config().profiles[0].name !== "Büro"; i++) await sleep(200);
  await sleep(300);
  assert.deepEqual(await window.evaluate(() => [document.activeElement.closest("li")?.dataset.id, document.activeElement.className]), ["main", "link edit"], "the keyboard kept its place");
  await window.fill('#list li[data-id="main"] input', "Arbeit");
  await window.dispatchEvent('#list li[data-id="main"] input', "change");
  for (let i = 0; i < 25 && config().profiles[0].name !== "Arbeit"; i++) await sleep(200);
  const menuLabels = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("manage-profiles").menu.items.map((i) => i.label));
  assert.ok(menuLabels.some((l) => l.startsWith("Arbeit – localhost:")), "the menu follows the new name");
  // The one way back: at the top left, in sight and first with the keyboard,
  // however long the list is.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ width: 380, height: 500 }));
  await window.waitForFunction(() => innerHeight <= 500);
  const back = await window.evaluate(() => {
    const box = (x) => x.getBoundingClientRect();
    const own = box(document.getElementById("back"));
    const rest = [...document.querySelectorAll("main > *")].map(box).filter((b) => b.height);
    return {
      corner: own.left < 40 && own.top < 40,
      // Not under the content, which reaches the window's edge here.
      clickable: document.elementFromPoint(own.x + own.width / 2, own.y + own.height / 2)?.id === "back",
      above: rest.every((b) => b.top >= own.bottom),
      scrolls: document.documentElement.scrollHeight > innerHeight,
      first: document.querySelector("button, input, a[href]").id,
      ways: [...document.querySelectorAll("body > button, main > .row button")].map((x) => x.id),
    };
  });
  assert.deepEqual(back, { corner: true, clickable: true, above: true, scrolls: true, first: "back", ways: ["back", "add"] });
  await app.evaluate(({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setBounds(bounds), before);
  console.log("✔ Profile verwalten und umbenennen, „Zurück“ oben links");

  // Removing B (after the confirmation) deletes what its session stored.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0 });
  });
  const partition = `persist:profile-${second.id}`;
  const cookies = () => app.evaluate(({ session }, p) => session.fromPartition(p).cookies.get({}).then((c) => c.map((x) => x.value)), partition);
  assert.deepEqual(await cookies(), ["B"], "B's cookie lives in B's partition");
  await window.click(`#list li[data-id="${second.id}"] button.danger`);
  await windowWith(app, () => document.querySelectorAll("#list li").length === 2);
  assert.deepEqual(config().profiles.map((p) => p.id), ["main", third.id]);
  for (let i = 0; i < 25 && (await cookies()).length; i++) await sleep(200);
  assert.deepEqual(await cookies(), [], "its session is emptied");
  console.log("✔ Profil entfernen");
  await app.close();
}

// --profile=<id> at start picks a saved profile.
{
  // Saved while minimised somewhere no screen is (flowplan#428): it opens
  // centred on the main screen at the default size instead.
  writeFileSync(join(dir, "config.json"), JSON.stringify({ ...config(), window: { x: -32000, y: -32000, width: 160, height: 28, maximized: false } }));
  const app = await launch(`--profile=${third.id}`);
  const window = await windowWith(app, () => document.title === "Instance A");
  assert.equal(await cookieIn(window), "none", "the second account's own session");
  assert.equal(config().activeProfile, third.id);
  const { bounds, area } = await app.evaluate(({ BrowserWindow, screen }) => ({ bounds: BrowserWindow.getAllWindows()[0].getBounds(), area: screen.getPrimaryDisplay().workArea }));
  assert.ok(bounds.width >= Math.min(1320, area.width) - 2 && bounds.height >= Math.min(860, area.height) - 40, `the default size: ${JSON.stringify(bounds)}`);
  assert.ok(bounds.x >= area.x && bounds.x + bounds.width <= area.x + area.width + 1, `on the screen: ${JSON.stringify(bounds)} in ${JSON.stringify(area)}`);
  console.log("✔ Fenster außerhalb aller Bildschirme öffnet mittig");
  await app.close();
  console.log("✔ --profile beim Start");
}
// Custom HTTP headers (flowplan#860): an instance behind a proxy that
// sends everything without its service token to a sign-in elsewhere. The
// setup says so, takes the headers, and from then on every request of the
// profile to that instance carries them – and none to another one; the
// profiles page shows their names, never their values.
{
  const id = "test-id.access";
  const secret = "s3cr3t-0123456789abcdef";
  let withoutHeaders = 0;
  const proxied = createServer((req, res) => {
    if (req.headers["cf-access-client-id"] !== id || req.headers["cf-access-client-secret"] !== secret) {
      withoutHeaders++;
      res.writeHead(302, { Location: `${b.origin}/cdn-cgi/access/login?redirect_url=${encodeURIComponent(req.url)}` });
      return res.end();
    }
    if (req.url === "/api/health") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ service: "flowplan" }));
    }
    if (req.url === "/api/echo") return res.end("through");
    res.setHeader("Content-Type", "text/html");
    res.end(`<!doctype html><title>Instance C</title><h1>Instance C</h1><p id="cookie">${req.headers.cookie || "none"}</p>`);
  });
  await new Promise((done) => proxied.listen(0, "127.0.0.1", done));
  const c = `http://localhost:${proxied.address().port}`;
  const app = await launch();
  await windowWith(app, () => document.title.startsWith("Instance"));
  await clickMenu(app, "add-profile");
  let setup = await windowWith(app, () => !!document.getElementById("form") && new URLSearchParams(location.search).get("add") === "1");
  await setup.fill("#server", c);
  await setup.fill("#name", "Hinter Proxy");
  await setup.click("#submit");
  await setup.waitForFunction(() => document.getElementById("error").textContent.length > 0);
  assert.match(await setup.textContent("#error"), /Erweitert|Advanced|Avancé/, "a proxy's sign-in is said as such");
  assert.equal(await setup.evaluate(() => document.getElementById("advanced").open), true, "the headers are opened");
  assert.equal(await setup.evaluate(() => document.activeElement.id), "submit", "the keyboard stays on the button that was off meanwhile");
  // A reserved name is refused in the page, before anything is asked.
  await setup.click("#headers button.small-button:last-child");
  await setup.fill("#headers .header-row:nth-child(1) .header-name", "Authorization");
  await setup.fill("#headers .header-row:nth-child(1) .header-value", "Basic x");
  await setup.click("#submit");
  assert.match(await setup.textContent("#headers .header-row:nth-child(1) .header-problem"), /Authorization/);
  // The field it is about: marked, told the reason, and focused.
  assert.deepEqual(
    await setup.evaluate(() => {
      const at = document.activeElement;
      return [at.className, at.getAttribute("aria-invalid"), document.getElementById(at.getAttribute("aria-describedby")).className, document.querySelectorAll("#headers [aria-invalid]").length];
    }),
    ["header-name", "true", "error header-problem", 1],
  );
  await setup.fill("#headers .header-row:nth-child(1) .header-name", "CF-Access-Client-Id");
  await setup.fill("#headers .header-row:nth-child(1) .header-value", id);
  await setup.click("#headers > button");
  await setup.fill("#headers .header-row:nth-child(2) .header-name", "CF-Access-Client-Secret");
  await setup.fill("#headers .header-row:nth-child(2) .header-value", secret);
  await setup.click("#submit");
  const window = await windowWith(app, showing("Instance C"));
  assert.equal(await window.evaluate(() => fetch("/api/echo").then((r) => r.text())), "through", "the page's own requests carry them");
  const added = config().profiles.find((p) => p.server === c);
  assert.ok(added, "the profile is saved");
  assert.doesNotMatch(readFileSync(join(dir, "config.json"), "utf8"), new RegExp(secret), "not in config.json");
  assert.doesNotMatch(readFileSync(join(dir, "config.json"), "utf8"), /CF-Access/);
  // Another origin from the same window: nothing.
  await window.evaluate((other) => fetch(`${other}/x`, { mode: "no-cors" }).catch(() => null), b.origin);
  assert.deepEqual(leaked, [], "no other instance gets them");
  console.log("✔ Eigene HTTP-Header beim Hinzufügen, an die eigene Instanz");

  // Manage profiles: the names, never the value; a wrong secret is said at once.
  await clickMenu(app, "manage-profiles");
  const manage = await windowWith(app, new Function(`return !!document.querySelector('#list li[data-id="${added.id}"] .headers-line')`));
  const row = `#list li[data-id="${added.id}"]`;
  assert.match(await manage.textContent(`${row} .headers-line`), /CF-Access-Client-Id, CF-Access-Client-Secret/);
  assert.doesNotMatch(await manage.content(), new RegExp(secret), "the page never gets the value");
  await manage.click(`${row} button.edit`);
  // In a dialog of their own, the names in a table.
  assert.equal(await manage.evaluate(() => document.getElementById("headers-dialog").open), true);
  assert.deepEqual(await manage.$$eval("#headers-dialog .header-name", (inputs) => inputs.map((i) => i.value)), ["CF-Access-Client-Id", "CF-Access-Client-Secret"]);
  assert.equal(await manage.inputValue("#headers-dialog .header-row:nth-child(2) .header-value"), "", "a saved value is not shown");
  // Kept when left empty.
  await manage.click("#headers-save");
  await manage.waitForFunction((r) => / – \S/.test(document.querySelector(`${r} .headers-line`)?.textContent || ""), row);
  assert.equal(await manage.evaluate(() => document.getElementById("headers-dialog").open), false, "closed once saved");
  assert.doesNotMatch(await manage.textContent(`${row} .headers-line`), /Erweitert|Advanced|Avancé/, "the kept values still pass");
  assert.ok(await manage.$(`${row} .headers-line [role=status]`), "said to a screen reader");
  await manage.click(`${row} button.edit`);
  await manage.fill("#headers-dialog .header-row:nth-child(2) .header-value", "wrong");
  await manage.click("#headers-save");
  await manage.waitForFunction((r) => /Erweitert|Advanced|Avancé/.test(document.querySelector(`${r} .headers-line`)?.textContent || ""), row);
  assert.ok(await manage.$(`${row} .headers-line .error[role=alert]`), "an instance out of reach is an error");
  console.log("✔ Header verwalten: Namen sichtbar, Werte nie");
  await app.close();
  await new Promise((closed) => (proxied.close(closed), proxied.closeAllConnections()));
  assert.ok(withoutHeaders >= 2, "the proxy saw the attempts without them");
  assert.deepEqual(leaked, [], "no other instance got them");
}
await a.stop();
await b.stop();
