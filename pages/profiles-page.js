// "Manage Profiles…": every saved instance with its name (renamed in place),
// the active one marked, open and remove. Removing asks in the main process
// and signs that profile out on this computer. "Header bearbeiten" edits the
// profile's custom HTTP headers (flowplan#860) in a dialog: the page gets
// their names, never their values.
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
    // Custom HTTP headers for a proxy in front of the instance (flowplan#860):
    // their names, and a dialog to edit them.
    const names = profile.headers || [];
    const headerLine = document.createElement("div");
    headerLine.className = "headers-line";
    headerLine.textContent = names.length ? t("headers.set", names.join(", ")) : t("headers.none");
    const editHeaders = button(t("headers.edit"), "link edit", () => openHeaders(profile, names, headersEncrypted, editHeaders));
    info.append(headerLine, editHeaders);
    const actions = document.createElement("div");
    actions.className = "actions";
    if (profile.id === active) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = t("profiles.active");
      actions.append(badge);
    } else actions.append(button(t("profiles.open"), "small-button", () => desktop.switchProfile(profile.id)));
    actions.append(
      button(t("profiles.remove"), "secondary danger small-button", async () => {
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
// ---- The headers dialog ----
const dialog = document.getElementById("headers-dialog"),
  dialogError = document.getElementById("headers-error"),
  save = document.getElementById("headers-save");
let editing = null; // { profile, editor, opener }
function openHeaders(profile, names, encrypted, opener) {
  error.textContent = "";
  dialogError.textContent = "";
  document.getElementById("headers-dialog-profile").textContent = `${profile.name} · ${host(profile.server)}`;
  document.getElementById("headers-dialog-note").textContent = encrypted ? t("headers.signIn") : `${t("headers.signIn")} ${t("headers.notEncrypted")}`;
  const editor = window.flowplanHeaderEditor(document.getElementById("headers-editor"), { names });
  editing = { profile, editor, opener };
  save.disabled = false;
  dialog.showModal();
  dialog.querySelector(".header-row input, #headers-editor button")?.focus();
}
function closeHeaders() {
  const opener = editing?.opener;
  editing = null;
  if (dialog.open) dialog.close();
  // Back where it was opened from (the list is drawn anew after saving).
  const id = opener?.closest("li")?.dataset.id;
  (list.querySelector(`li[data-id="${CSS.escape(id || "")}"] button.edit`) || opener)?.focus();
}
document.getElementById("headers-cancel").addEventListener("click", closeHeaders);
dialog.addEventListener("close", () => (editing = null));
document.getElementById("headers-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!editing) return;
  dialogError.textContent = "";
  const { profile, editor } = editing;
  if (!editor.check()) return;
  save.disabled = true;
  try {
    const result = await desktop.setHeaders(profile.id, editor.rows());
    closeHeaders();
    render(result);
    const item = list.querySelector(`li[data-id="${CSS.escape(profile.id)}"] .headers-line`);
    if (item) item.textContent += ` – ${result.check ? t("headers.savedFailed", result.check) : t("headers.saved")}`;
  } catch (e) {
    dialogError.textContent = clean(e);
    save.disabled = false;
  }
});

document.getElementById("add").addEventListener("click", () => desktop.newProfile());
back.addEventListener("click", () => desktop.retry());
desktop.getProfiles().then(render);
