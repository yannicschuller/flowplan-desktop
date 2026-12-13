// The look of the instance rail's tiles (#12), kept in rail-tiles.json in
// the app's data folder: per profile the own choice from the profile
// settings (`own`: an emoji, a colour or an image, rail.cleanOwnTile) and
// the last look its instance reported (`look`: the workspace's name,
// emoji, symbol, accent and its uploaded image as a data URL, fetched with
// the profile's own session from the instance's own origin – never an
// address elsewhere). Kept across restarts, so tiles of instances not yet
// loaded look right at once. Calls and do-not-disturb are not kept (they
// hold only while a page reports them).
//
// The rules are rail.js's; here only the file. `fs` and `path` can be
// passed for the tests.
const rules = require("./rail");

const ID = /^[a-z0-9]{1,32}$/;
const MAX_FILE = 4 * 1024 * 1024;

function cleanLook(look) {
  if (!look || typeof look !== "object") return null;
  const out = {
    name: typeof look.name === "string" ? look.name.slice(0, 80) : "",
    emoji: rules.isEmoji(look.emoji) ? look.emoji : null,
    svg: rules.cleanSvg(look.svg),
    imageUrl: typeof look.imageUrl === "string" && look.imageUrl.length <= 2000 ? look.imageUrl : null,
    image: rules.cleanImageUrl(look.image),
    accent: typeof look.accent === "string" && /^#[0-9a-f]{6}$/.test(look.accent) ? look.accent : null,
  };
  // The image belongs to its address: without one, none.
  if (!out.imageUrl) out.image = null;
  return out;
}

function createTileStore({ file, fs = require("node:fs"), path = require("node:path") }) {
  let data = null;
  function load() {
    if (data) return data;
    data = { own: {}, look: {} };
    try {
      if (fs.statSync(file).size <= MAX_FILE) {
        const raw = JSON.parse(fs.readFileSync(file, "utf8"));
        for (const [id, own] of Object.entries(raw?.own || {})) if (ID.test(id) && rules.cleanOwnTile(own)) data.own[id] = rules.cleanOwnTile(own);
        for (const [id, look] of Object.entries(raw?.look || {})) if (ID.test(id) && cleanLook(look)) data.look[id] = cleanLook(look);
      }
    } catch {}
    return data;
  }
  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, ...data }));
      fs.renameSync(temporary, file);
    } catch {}
  }
  return {
    own: (id) => load().own[id] || null,
    look: (id) => load().look[id] || null,
    // { own, look } for rail.railItems.
    tilesOf(ids) {
      const map = new Map();
      for (const id of ids) map.set(id, { own: load().own[id] || null, look: load().look[id] || null });
      return map;
    },
    // null or an empty choice: automatic again ("Reset"). A choice that does
    // not check out is refused (throws).
    setOwn(id, choice) {
      if (!ID.test(String(id))) throw new Error("invalid profile");
      load();
      if (choice === null || choice === undefined) delete data.own[id];
      else {
        const clean = rules.cleanOwnTile(choice);
        if (!clean) throw new Error("invalid tile");
        data.own[id] = clean;
      }
      save();
      return data.own[id] || null;
    },
    // The reported look; true when it changed.
    setLook(id, look) {
      if (!ID.test(String(id))) return false;
      load();
      const clean = cleanLook(look);
      const before = JSON.stringify(data.look[id] || null);
      if (clean) data.look[id] = clean;
      else delete data.look[id];
      if (JSON.stringify(data.look[id] || null) === before) return false;
      save();
      return true;
    },
    // A removed profile: nothing of it stays.
    forget(id) {
      load();
      if (!(id in data.own) && !(id in data.look)) return;
      delete data.own[id];
      delete data.look[id];
      save();
    },
    // Profiles that no longer exist.
    keepOnly(ids) {
      load();
      const keep = new Set(ids);
      let changed = false;
      for (const part of [data.own, data.look])
        for (const id of Object.keys(part))
          if (!keep.has(id)) {
            delete part[id];
            changed = true;
          }
      if (changed) save();
    },
  };
}

module.exports = { createTileStore, cleanLook };
