// Settings → "Gerätekalender" (device-calendars.js): on a Mac the access to
// its calendars, where they go (profile and workspace), the calendars by
// account with a switch each, the last sync and "Jetzt abgleichen";
// elsewhere only the note that this is a Mac feature. Its own scope beside
// settings-page.js; every change is saved at once and main.js answers with
// what now holds. Text only, the calendar's colour as a custom property.
(function () {
  const strings = window.flowplanStrings;
  const { t } = strings;
  const api = window.flowplanDesktop.settings.calendars;
  const $ = (id) => document.getElementById(id);
  const ERRORS = ["offline", "signed-out", "old-server", "rejected", "server", "too-large", "missing", "no-access", "no-profile", "no-workspace", "helper", "error"];
  const ACCESS = ["granted", "not-determined", "denied", "restricted", "write-only", "error"];
  const errorText = (code) => t(`calendars.error.${ERRORS.includes(code) ? code : "error"}`);
  const clean = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
  let current = null;
  let busy = false;

  function option(select, value, label, selected) {
    const node = document.createElement("option");
    node.value = value;
    node.textContent = label;
    node.selected = selected;
    select.append(node);
  }
  function when(ms) {
    try {
      return new Intl.DateTimeFormat(strings.tagOf(strings.locale()), { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms));
    } catch {
      return new Date(ms).toLocaleString();
    }
  }

  function renderCalendars(data) {
    const list = $("calendars-list");
    list.replaceChildren();
    $("calendars-none").hidden = data.calendars.length > 0;
    const accounts = new Map();
    for (const calendar of data.calendars) {
      const name = calendar.account || t("calendars.otherAccount");
      if (!accounts.has(name)) accounts.set(name, []);
      accounts.get(name).push(calendar);
    }
    let n = 0;
    for (const [account, calendars] of accounts) {
      const head = document.createElement("h4");
      head.className = "calendar-account";
      head.textContent = account;
      list.append(head);
      for (const calendar of calendars) {
        const id = `calendar-${n++}`;
        const row = document.createElement("div");
        row.className = "setting";
        row.dataset.id = calendar.id;
        const text = document.createElement("div");
        text.className = "setting-text";
        const label = document.createElement("label");
        label.htmlFor = id;
        label.className = "calendar-name";
        const dot = document.createElement("span");
        dot.className = "calendar-dot";
        dot.setAttribute("aria-hidden", "true");
        if (calendar.color) dot.style.setProperty("--calendar-color", calendar.color);
        const title = document.createElement("span");
        title.textContent = calendar.title;
        label.append(dot, title);
        const hint = document.createElement("p");
        hint.className = "hint";
        hint.id = `${id}-hint`;
        const result = data.results[calendar.id];
        const on = data.chosen.includes(calendar.id);
        if (on && result && result.ok) hint.textContent = t("calendars.events", result.events ?? 0);
        else if (on && result && !result.ok) {
          hint.textContent = errorText(result.error);
          hint.classList.add("calendar-error");
        }
        text.append(label, hint);
        const box = document.createElement("input");
        box.type = "checkbox";
        box.className = "toggle";
        box.setAttribute("role", "switch");
        box.id = id;
        box.checked = on;
        box.setAttribute("aria-describedby", hint.id);
        box.addEventListener("change", () => {
          const chosen = new Set(current.chosen);
          if (box.checked) chosen.add(calendar.id);
          else chosen.delete(calendar.id);
          void change({ calendars: [...chosen] });
        });
        row.append(text, box);
        list.append(row);
      }
    }
  }

  function render(data) {
    current = data;
    $("calendars-unsupported").hidden = data.supported;
    $("calendars-body").hidden = !data.supported;
    if (!data.supported) return;
    const access = ACCESS.includes(data.access) ? data.access : "error";
    $("calendars-access").textContent = t(`calendars.access.${access}`);
    $("calendars-allow").hidden = access !== "not-determined";
    $("calendars-privacy").hidden = !["denied", "write-only"].includes(access);
    const granted = access === "granted";
    for (const id of ["calendars-target", "calendars-chooser", "calendars-sync-group"]) $(id).hidden = !granted;
    if (!granted) return;
    // Where they go.
    const profile = $("calendars-profile");
    profile.replaceChildren();
    for (const p of data.profiles) option(profile, p.id, p.name, p.id === data.profileId);
    profile.disabled = data.profiles.length < 2;
    const workspace = $("calendars-workspace");
    workspace.replaceChildren();
    for (const w of data.workspaces) option(workspace, w.id, w.name, w.id === data.workspaceId);
    workspace.disabled = data.workspaces.length < 2;
    $("calendars-workspace-hint").textContent = data.workspacesError ? `${t("calendars.workspacesError")} ${errorText(data.workspacesError)}` : t("calendars.targetHint");
    // The space: only where there is a choice.
    const space = $("calendars-space");
    space.replaceChildren();
    option(space, "", t("calendars.spaceAuto"), !data.spaceId);
    for (const s of data.spaces) option(space, s.id, s.name, s.id === data.spaceId);
    $("calendars-space-row").hidden = data.spaces.length < 2;
    window.flowplanFocus.keep($("calendars-list"), () => renderCalendars(data));
    // The last sync.
    const last = $("calendars-last");
    last.classList.remove("calendar-error");
    if (data.running || busy) last.textContent = t("calendars.syncing");
    else if (data.error) {
      last.textContent = `${data.lastSync ? `${when(data.lastSync)} – ` : ""}${errorText(data.error)}`;
      last.classList.add("calendar-error");
    } else last.textContent = data.lastSync ? when(data.lastSync) : t("calendars.never");
    $("calendars-sync").disabled = data.running || busy || !data.chosen.length;
  }

  async function run(action) {
    $("error").textContent = "";
    try {
      render(await action());
    } catch (e) {
      if (current) render(current);
      $("error").textContent = clean(e);
    }
  }
  const change = (patch) => run(() => api.set(patch));
  const refresh = () => run(() => api.view());

  $("calendars-allow").addEventListener("click", () => run(() => api.requestAccess()));
  $("calendars-privacy").addEventListener("click", () => void api.openPrivacy());
  $("calendars-profile").addEventListener("change", (e) => change({ profileId: e.target.value }));
  $("calendars-workspace").addEventListener("change", (e) => change({ workspaceId: e.target.value }));
  $("calendars-space").addEventListener("change", (e) => change({ spaceId: e.target.value || null }));
  $("calendars-sync").addEventListener("click", async () => {
    const refocus = window.flowplanFocus.hold();
    busy = true;
    if (current) render(current);
    try {
      await run(() => api.sync());
    } finally {
      busy = false;
      if (current) render(current);
      refocus();
    }
  });
  // A sync that ended by itself (start, every 15 minutes, a change).
  api.onChange(() => void refresh());
  void refresh();
})();
