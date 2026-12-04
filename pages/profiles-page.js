// "Manage Profiles…": every saved instance with its name (renamed in place),
// the active one marked, open and remove. Removing asks in the main process
// and signs that profile out on this computer. "Header bearbeiten" edits the
// profile's custom HTTP headers (flowplan#860): the page gets their names,
// never their values.
const { t } = window.flowplanStrings;
const desktop = window.flowplanDesktop;
const list = document.getElementById("list"),
  error = document.getElementById("error"),
  back = document.getElementById("back");
const clean = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const host = (server) => {
  try {
    return new URL(server).host;
  } catch {
    return server;
  }
};
// The shortcut as the menu shows it on this system.
document.querySelector("[data-i18n='profiles.text']").textContent = t("profiles.text", desktop.platform === "darwin" ? "⇧⌘P" : "Ctrl+Shift+P");

function button(label, kind, onClick) {
  const node = document.createElement("button");
  node.type = "button";
  node.textContent = label;
  if (kind) node.className = kind;
  node.addEventListener("click", onClick);
  return node;
}
function render({ profiles, active, headersEncrypted }) {
  list.replaceChildren();
  back.hidden = !active;
  for (const profile of profiles) {
    const item = document.createElement("li");
    item.dataset.id = profile.id;
    if (profile.id === active) item.className = "active";
    const name = document.createElement("input");
    name.value = profile.name;
    name.maxLength = 60;
    name.setAttribute("aria-label", t("profiles.nameLabel"));
    name.addEventListener("change", async () => {
      error.textContent = "";
      try {
        render(await desktop.renameProfile(profile.id, name.value));
      } catch (e) {
        error.textContent = clean(e);
      }
    });
    const address = document.createElement("div");
    address.className = "address";
    address.textContent = host(profile.server);
    const info = document.createElement("div");
    info.className = "info";
    info.append(name, address);
    // A certificate trusted for this profile (#271): its fingerprint, and the
    // way to stop trusting it.
    if (profile.certificate) {
      const pinned = document.createElement("div");
      pinned.className = "certificate";
      const until = profile.certificate.validTo ? ` · ${t("cert.pinnedUntil", new Date(profile.certificate.validTo).toLocaleDateString(document.documentElement.lang || undefined))}` : "";
      pinned.textContent = t("cert.pinned", profile.certificate.fingerprint) + until;
      const unpin = button(t("cert.unpin"), "link", async () => {
        error.textContent = "";
        try {
          render(await desktop.removeCertificate(profile.id));
        } catch (e) {
          error.textContent = clean(e);
        }
      });
      info.append(pinned, unpin);
    }
    // Custom HTTP headers for a proxy in front of the instance (flowplan#860).
    const names = profile.headers || [];
    const headerLine = document.createElement("div");
    headerLine.className = "headers-line";
    headerLine.textContent = names.length ? t("headers.set", names.join(", ")) : t("headers.none");
    const editHeaders = button(t("headers.edit"), "link edit", () => {
      editHeaders.hidden = true;
      const box = document.createElement("div");
      box.className = "headers-box";
      const text = document.createElement("p");
      text.className = "small";
      text.textContent = t("headers.text");
      const rows = document.createElement("div");
      const editor = window.flowplanHeaderEditor(rows, { names });
      const signInNote = document.createElement("p");
      signInNote.className = "small";
      signInNote.textContent = headersEncrypted ? t("headers.signIn") : `${t("headers.signIn")} ${t("headers.notEncrypted")}`;
      const save = button(t("headers.save"), "", async () => {
        error.textContent = "";
        if (!editor.check()) return;
        save.disabled = true;
        try {
          const result = await desktop.setHeaders(profile.id, editor.rows());
          render(result);
          const item = list.querySelector(`li[data-id="${CSS.escape(profile.id)}"] .headers-line`);
          if (item) item.textContent += ` – ${result.check ? t("headers.savedFailed", result.check) : t("headers.saved")}`;
        } catch (e) {
          error.textContent = clean(e);
          save.disabled = false;
        }
      });
      const cancel = button(t("headers.cancel"), "secondary", () => {
        box.remove();
        editHeaders.hidden = false;
      });
      const actions = document.createElement("div");
      actions.className = "row left";
      actions.append(save, cancel);
      box.append(text, rows, signInNote, actions);
      // Below the row, the full width of it.
      item.append(box);
      box.querySelector("input")?.focus();
    });
    info.append(headerLine, editHeaders);
    const actions = document.createElement("div");
    actions.className = "actions";
    if (profile.id === active) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = t("profiles.active");
      actions.append(badge);
    } else actions.append(button(t("profiles.open"), "", () => desktop.switchProfile(profile.id)));
    actions.append(
      button(t("profiles.remove"), "secondary danger", async () => {
        error.textContent = "";
        try {
          render(await desktop.removeProfile(profile.id));
        } catch (e) {
          error.textContent = clean(e);
        }
      }),
    );
    item.append(info, actions);
    list.append(item);
  }
}
document.getElementById("add").addEventListener("click", () => desktop.newProfile());
back.addEventListener("click", () => desktop.retry());
desktop.getProfiles().then(render);
