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
// Room for the window's buttons above "Zurück" on the Mac.
document.body.classList.toggle("mac", desktop.platform === "darwin");
// The shortcut as the menu shows it on this system.
document.querySelector("[data-i18n='profiles.text']").textContent = t("profiles.text", desktop.platform === "darwin" ? "⇧⌘P" : "Ctrl+Shift+P");

// A button of a profile's row; every row has the same ones, so a screen
// reader gets the profile's name with it.
function button(label, profile, kind, onClick) {
  const node = document.createElement("button");
  node.type = "button";
  node.textContent = label;
  node.setAttribute("aria-label", `${label.replace(/\s*…$/, "")}: ${profile.name}`);
  if (kind) node.className = kind;
  node.addEventListener("click", onClick);
  return node;
}
let tileColors = [];
function render(data) {
  window.flowplanFocus.keep(list, () => draw(data), document.getElementById("add"));
}
function draw({ profiles, active, headersEncrypted, tileColors: colors }) {
  if (Array.isArray(colors)) tileColors = colors.filter((c) => /^#[0-9a-f]{6}$/.test(c));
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
    address.id = `address-${profile.id}`;
    name.setAttribute("aria-describedby", address.id);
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
      const unpin = button(t("cert.unpin"), profile, "link", async () => {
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
    const editHeaders = button(t("headers.edit"), profile, "link edit", () => openHeaders(profile, names, headersEncrypted, editHeaders));
    info.append(headerLine, editHeaders);
    // Its tile in the instance rail (#12): own, the workspace's look or initials.
    const tileLine = document.createElement("div");
    tileLine.className = "headers-line tile-line";
    const source = profile.tile?.preview?.source;
    tileLine.textContent = t(source === "own" ? "tile.lineOwn" : source === "workspace" ? "tile.lineWorkspace" : "tile.lineAuto");
    const editTile = button(t("tile.edit"), profile, "link edit tile-edit", () => openTile(profile, editTile));
    info.append(tileLine, editTile);
    const actions = document.createElement("div");
    actions.className = "actions";
    if (profile.id === active) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = t("profiles.active");
      actions.append(badge);
    } else actions.append(button(t("profiles.open"), profile, "small-button", () => desktop.switchProfile(profile.id)));
    actions.append(
      button(t("profiles.remove"), profile, "secondary danger small-button", async () => {
        error.textContent = "";
        try {
          render(await desktop.removeProfile(profile.id));
        } catch (e) {
          error.textContent = clean(e);
        }
      }),
    );
    const preview = drawTile(document.createElement("span"), profile.tile?.preview, profile.name);
    preview.classList.add("profile-tile");
    preview.setAttribute("aria-hidden", "true");
    item.append(preview, info, actions);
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
// "close" comes with the next frame: opened again by then, the dialog keeps its profile.
dialog.addEventListener("close", () => {
  if (!dialog.open) editing = null;
});
document.getElementById("headers-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!editing) return;
  dialogError.textContent = "";
  const { profile, editor } = editing;
  if (!editor.check()) return editor.focusWrong();
  const refocus = window.flowplanFocus.hold();
  save.disabled = true;
  try {
    const result = await desktop.setHeaders(profile.id, editor.rows());
    closeHeaders();
    render(result);
    // Whether the instance answers with them; out of reach is an error. The
    // text a moment after its element: a new one is not read out otherwise.
    const outcome = document.createElement("span");
    outcome.setAttribute("role", result.check ? "alert" : "status");
    if (result.check) outcome.className = "error";
    list.querySelector(`li[data-id="${CSS.escape(profile.id)}"] .headers-line`)?.append(" – ", outcome);
    setTimeout(() => (outcome.textContent = result.check ? t("headers.savedFailed", result.check) : t("headers.saved")), 100);
  } catch (e) {
    dialogError.textContent = clean(e);
    save.disabled = false;
    refocus();
  }
});

// ---- The tile dialog (the instance rail, #12) ----
// A tile drawn like the rail's (rail.tileOf in main.js gives `tile`): its
// colour through a custom property, an emoji, or an image as a data URL.
const DATA_IMAGE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;
function drawTile(node, tile, name) {
  node.replaceChildren();
  node.className = `tile-preview kind-${tile?.kind || "initials"} ink-${tile?.ink === "dark" ? "dark" : "light"}`;
  if (/^#[0-9a-f]{6}$/.test(tile?.color || "")) node.style.setProperty("--tile-color", tile.color);
  if ((tile?.kind === "image" || tile?.kind === "symbol") && DATA_IMAGE.test(tile.src || "")) {
    const img = document.createElement("img");
    img.alt = "";
    img.src = tile.src;
    node.append(img);
  } else node.textContent = String(tile?.text || "?").slice(0, 16);
  node.setAttribute("aria-label", `${t("tile.preview")}: ${name}`);
  return node;
}
// Dark ink on a light colour (as rail.inkOn).
function inkOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const l = 0.2126 * lin(((n >> 16) & 255) / 255) + 0.7152 * lin(((n >> 8) & 255) / 255) + 0.0722 * lin((n & 255) / 255);
  return 1.05 / (l + 0.05) >= (l + 0.05) / (0.0122 + 0.05) ? "light" : "dark";
}
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Emoji_Modifier}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3|\u200D|\uFE0F)+$/u;
const tileDialog = document.getElementById("tile-dialog"),
  tileError = document.getElementById("tile-error"),
  emojiInput = document.getElementById("tile-emoji"),
  swatches = document.getElementById("tile-swatches"),
  fileInput = document.getElementById("tile-file"),
  removeImage = document.getElementById("tile-remove-image"),
  tilePreview = document.getElementById("tile-preview");
let tileEditing = null; // { profile, opener, color, image }

// What the dialog would save: { image } or { emoji?, color? } or null.
function tileChoice() {
  if (!tileEditing) return null;
  if (tileEditing.image) return { image: tileEditing.image };
  const choice = {};
  const emoji = emojiInput.value.trim();
  if (emoji) choice.emoji = emoji;
  if (tileEditing.color) choice.color = tileEditing.color;
  return Object.keys(choice).length ? choice : null;
}
function updatePreview() {
  const { profile } = tileEditing;
  const automatic = profile.tile?.automatic || { kind: "initials", text: "?", color: "#4146e6", ink: "light" };
  const choice = tileChoice();
  const letters = String(profile.tile?.initials || "?").slice(0, 4);
  let tile = automatic;
  if (choice?.image) tile = { kind: "image", src: choice.image, color: automatic.color, ink: "light" };
  else if (choice) {
    const color = choice.color || automatic.color;
    tile = choice.emoji && EMOJI.test(choice.emoji) ? { kind: "emoji", text: choice.emoji, color, ink: inkOn(color) } : { kind: "initials", text: letters, color, ink: inkOn(color) };
  }
  drawTile(tilePreview, tile, profile.name);
  const hasImage = !!tileEditing.image;
  emojiInput.disabled = hasImage;
  for (const swatch of swatches.querySelectorAll("button, input")) swatch.disabled = hasImage;
  removeImage.hidden = !hasImage;
}
const radios = () => [...swatches.querySelectorAll("[role=radio]")];
// The colours as main.js sends them (rail.js TILE_COLORS), by name.
const COLOR_NAMES = ["indigo", "teal", "orange", "purple", "blue", "pink", "green", "grey"];
function pickColor(color) {
  tileEditing.color = color;
  const own = swatches.querySelector(".swatch-custom");
  if (color && !tileColors.includes(color)) {
    own.dataset.color = color;
    own.style.setProperty("--tile-color", color);
    own.textContent = "";
    own.title = `${t("tile.colorCustom")}: ${color}`;
    own.setAttribute("aria-label", own.title);
  }
  const chosen = radios().find((swatch) => swatch.dataset.color === (color || ""));
  for (const swatch of radios()) {
    swatch.setAttribute("aria-checked", String(swatch === chosen));
    swatch.tabIndex = swatch === chosen ? 0 : -1;
  }
  updatePreview();
}
function buildSwatches() {
  swatches.replaceChildren();
  swatches.setAttribute("aria-label", t("tile.color"));
  const swatch = (className, label, text = "") => {
    const node = document.createElement("button");
    node.type = "button";
    node.setAttribute("role", "radio");
    node.className = `swatch ${className}`;
    node.textContent = text;
    node.setAttribute("aria-label", label);
    node.title = label;
    return node;
  };
  const automatic = swatch("swatch-auto", t("tile.colorAuto"), "A");
  automatic.dataset.color = "";
  automatic.addEventListener("click", () => pickColor(null));
  const colors = tileColors.map((color, i) => {
    const node = swatch("", COLOR_NAMES[i] ? t(`tile.color.${COLOR_NAMES[i]}`) : color);
    node.dataset.color = color;
    node.style.setProperty("--tile-color", color);
    node.addEventListener("click", () => pickColor(color));
    return node;
  });
  // The own colour is one of them; its press opens the system's picker,
  // which needs a field of its own (behind the swatch).
  const field = document.createElement("input");
  field.type = "color";
  field.tabIndex = -1;
  field.setAttribute("aria-hidden", "true");
  field.addEventListener("input", () => pickColor(field.value.toLowerCase()));
  const own = swatch("swatch-custom", t("tile.colorCustom"), "+");
  own.addEventListener("click", () => {
    if (own.dataset.color) {
      pickColor(own.dataset.color);
      field.value = own.dataset.color;
    }
    field.click();
  });
  const box = document.createElement("span");
  box.className = "swatch-own";
  box.append(field, own);
  swatches.append(automatic, ...colors, box);
}
// The arrow keys choose the next colour, as in every radio group; an own
// one that is not picked yet only gets the focus.
swatches.addEventListener("keydown", (event) => {
  const all = radios();
  const at = all.indexOf(event.target);
  const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
  if (at < 0 || to === undefined) return;
  event.preventDefault();
  const next = all[(to + all.length) % all.length];
  if (next.dataset.color !== undefined) pickColor(next.dataset.color || null);
  next.focus();
});
function openTile(profile, opener) {
  error.textContent = "";
  tileError.textContent = "";
  const own = profile.tile?.own || null;
  tileEditing = { profile, opener, color: own?.color || null, image: own?.image || null };
  document.getElementById("tile-dialog-profile").textContent = `${profile.name} · ${host(profile.server)}`;
  emojiInput.value = own?.emoji || "";
  emojiInput.placeholder = t("tile.emojiHint");
  buildSwatches();
  pickColor(tileEditing.color);
  document.getElementById("tile-save").disabled = false;
  tileDialog.showModal();
  emojiInput.focus();
}
function closeTile() {
  const id = tileEditing?.profile.id || tileEditing?.opener?.closest("li")?.dataset.id;
  tileEditing = null;
  if (tileDialog.open) tileDialog.close();
  list.querySelector(`li[data-id="${CSS.escape(id || "")}"] button.tile-edit`)?.focus();
}
// An own image: read here, cut to a square from its middle and made 96 px
// (PNG, or JPEG when that is too big); main.js checks it again and keeps it
// on this computer only.
async function smallImage(file) {
  if (!file || file.size > 20 * 1024 * 1024 || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error(t("tile.imageError"));
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(t("tile.imageError"));
  });
  const size = 96,
    canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const side = Math.min(bitmap.width, bitmap.height);
  canvas.getContext("2d").drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.close();
  const png = canvas.toDataURL("image/png");
  if (png.length <= 90_000) return png;
  for (const quality of [0.9, 0.75, 0.6]) {
    const jpeg = canvas.toDataURL("image/jpeg", quality);
    if (jpeg.length <= 90_000) return jpeg;
  }
  throw new Error(t("tile.imageError"));
}
document.getElementById("tile-choose").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  tileError.textContent = "";
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file || !tileEditing) return;
  try {
    tileEditing.image = await smallImage(file);
    updatePreview();
  } catch (e) {
    tileError.textContent = clean(e);
  }
});
removeImage.addEventListener("click", () => {
  tileEditing.image = null;
  updatePreview();
  document.getElementById("tile-choose").focus();
});
emojiInput.addEventListener("input", () => {
  tileError.textContent = "";
  updatePreview();
});
document.getElementById("tile-cancel").addEventListener("click", closeTile);
tileDialog.addEventListener("close", () => {
  if (!tileDialog.open) tileEditing = null;
});
async function saveTile(choice) {
  if (!tileEditing) return;
  const save = document.getElementById("tile-save");
  const refocus = window.flowplanFocus.hold();
  save.disabled = true;
  try {
    const result = await desktop.setTile(tileEditing.profile.id, choice);
    const id = tileEditing.profile.id;
    tileEditing = null;
    tileDialog.close();
    render(result);
    list.querySelector(`li[data-id="${CSS.escape(id)}"] button.tile-edit`)?.focus();
  } catch (e) {
    tileError.textContent = clean(e);
    save.disabled = false;
    refocus();
  }
}
document.getElementById("tile-reset").addEventListener("click", () => void saveTile(null));
document.getElementById("tile-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!tileEditing) return;
  const emoji = emojiInput.value.trim();
  if (!tileEditing.image && emoji && (!EMOJI.test(emoji) || emoji.length > 16)) {
    tileError.textContent = t("tile.emojiInvalid");
    return emojiInput.focus();
  }
  void saveTile(tileChoice());
});

document.getElementById("add").addEventListener("click", () => desktop.newProfile());
back.addEventListener("click", () => desktop.retry());
desktop.getProfiles().then((data) => {
  render(data);
  // Opened for one profile (its tile's menu in the rail): that one in view.
  const wanted = new URLSearchParams(location.search).get("profile");
  const item = [...list.children].find((li) => li.dataset.id === wanted);
  if (!item) return;
  item.tabIndex = -1;
  item.scrollIntoView({ block: "center" });
  item.focus({ preventScroll: true });
  item.classList.add("spotlight");
  item.addEventListener("animationend", () => item.classList.remove("spotlight"), { once: true });
});
