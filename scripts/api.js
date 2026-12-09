import { MODULE_ID } from "./config.js";
import { CaseFiles } from "./apps/case-files.js";
import { BatchEditDialog } from "./apps/batch-edit-dialog.js";
import { createNoteFromEntry } from "./utils/creation-utils.js";
import {
  getEntries, getEntry, getGroups, findEntryBySource, discoveryOf,
  addDocuments, removeEntry, setDiscovery, discoverDocuments, hideDocuments,
  exportCaseFiles, importCaseFiles, showEntryToPlayers, resetDiscovery,
} from "./utils/case-files.js";
import {
  REVEAL_LEVELS, VEIL_PRESETS, revelationScenes, isRevelationScene, addMapScene, removeMapScene, veilOf, updateVeil,
  alternateOf, setAlternate, sceneAlternates, levelIdOf, attachAlternate, detachAlternate, everyoneOf, setEveryone,
  transitionTypes, defaultTransition,
  sortedRegions, isMapRegion, setMapRegions, revealOf, regionSight, regionImage, setReveal, cycleReveal, resetMaps, panToRegion,
  setRegionSight, setRegionImage, getSights, getSight, createSight, updateSight, removeSight,
  userHasSight, holdsSightItem, getGMView, setGMView, isVeiledAt,
} from "./utils/revelation.js";
import { drawRevelation } from "./canvas/revelation-layer.js";
import { pressControl, CONTROL_PARTS } from "./utils/journal-clues.js";
import { makeClueMacros, makeMapMacros } from "./utils/clue-macros.js";

/**
 * Public API — for macros and other modules.
 *
 *   investigationBoard.open.caseFiles();
 *   game.modules.get("investigation-board").api.caseFiles.discover("Actor.abc123", "partial");
 *
 * Anything that changes Case Files is GM-only (it silently does nothing for players),
 * like the UI. Reads work for everyone — the data is a world setting every client has.
 *
 * A "target" can be a Case Files entry (or its id), a Document, or a document UUID.
 */

const LEVELS = ["hidden", "partial", "full"];
const clone = x => foundry.utils.deepClone(x);

/** Entry for a target, or null. */
function entryOf(target) {
  if (!target) return null;
  if (typeof target === "object" && !target.documentName) return getEntry(target.id);
  if (typeof target === "object") return findEntryBySource(target.uuid);
  return getEntry(target) ?? findEntryBySource(target);
}

/** Document for a target that is a Document or a UUID, or null. */
async function docOf(target) {
  if (target?.documentName) return target;
  if (typeof target === "string" && target.includes(".")) return fromUuid(target);
  return null;
}

const many = targets => [].concat(targets ?? []);

/** Group id from an id or a group name (case-insensitive), or null. */
function groupIdOf(group) {
  if (!group) return null;
  const groups = getGroups();
  const g = groups.find(x => x.id === group)
    ?? groups.find(x => x.name.toLowerCase() === String(group).toLowerCase());
  return g?.id ?? null;
}

const caseFiles = {
  /** Open (or bring to front) the Case Files window. GM only. */
  open: () => CaseFiles.open(),

  /** Close the window if it's open. */
  close: () => foundry.applications.instances.get(CaseFiles.DEFAULT_OPTIONS.id)?.close(),

  /** @returns {object[]} Copies of all entries, in display order. */
  entries: () => clone(getEntries()),

  /** @returns {object|null} A copy of one entry (by entry, entry id, Document or UUID). */
  entry: target => clone(entryOf(target)),

  /** @returns {object[]} Copies of all groups, in display order. */
  groups: () => clone(getGroups()),

  /**
   * How far players have discovered a target.
   * @returns {"hidden"|"partial"|"full"|null} null when it isn't in Case Files
   */
  status(target) {
    const e = entryOf(target);
    return e ? discoveryOf(e) : null;
  },

  /**
   * Add documents (Documents or UUIDs; Journals and Folders expand) to Case Files.
   * @param {Document|string|Array} targets
   * @param {{group?: string}} [options] - group id or name to add them to
   * @returns {Promise<number>} How many entries were added
   */
  async add(targets, { group = null } = {}) {
    const docs = (await Promise.all(many(targets).map(docOf))).filter(Boolean);
    return addDocuments(docs, groupIdOf(group), { quiet: true });
  },

  /** Remove targets from Case Files. Their notes stay on the board. */
  async remove(targets) {
    for (const t of many(targets)) {
      const e = entryOf(t);
      if (e) await removeEntry(e.id);
    }
  },

  /**
   * Set how far players have discovered targets. A Document/UUID not in Case Files yet
   * is added first (same as the sidebar menu). "partial" only applies to actors.
   * @param {*} targets
   * @param {"full"|"partial"|"hidden"} [level="full"]
   */
  async discover(targets, level = "full") {
    if (!LEVELS.includes(level)) throw new Error(`Investigation Board: unknown discovery level "${level}"`);
    const ids = [];
    const docs = [];
    for (const t of many(targets)) {
      const e = entryOf(t);
      if (e) ids.push(e.id);
      else {
        const doc = await docOf(t);
        if (doc) docs.push(doc);
      }
    }
    if (ids.length) await setDiscovery(ids, level);
    if (docs.length) await (level === "hidden" ? hideDocuments(docs) : discoverDocuments(docs, level));
  },

  /** Hide targets from players (their notes are hidden on every scene). */
  hide: targets => caseFiles.discover(targets, "hidden"),

  /**
   * Foundry's "Show to Players" for an entry's picture (actor/item/image; a scene shows
   * its background). A hidden entry is discovered first: partially for actors, fully otherwise.
   * @param {*} target
   */
  async show(target) {
    const e = entryOf(target);
    if (e) await showEntryToPlayers(e);
  },

  /**
   * Back to not discovered: the given targets, or every entry when called with nothing.
   * @param {*} [targets]
   */
  async reset(targets) {
    if (targets === undefined) return resetDiscovery();
    const ids = many(targets).map(t => entryOf(t)?.id).filter(Boolean);
    if (ids.length) await resetDiscovery(ids);
  },

  /**
   * Put a note for an entry on the current scene.
   * @param {*} target
   * @param {{x?: number, y?: number, frame?: "photo"|"handout"}} [at] - world coordinates
   *   (default: view centre); `frame` puts a picture entry in that frame instead of its default
   * @returns {Promise<DrawingDocument|undefined>}
   */
  async place(target, at = {}) {
    if (!game.user.isGM) return;
    const e = entryOf(target);
    return e ? createNoteFromEntry(e, at) : undefined;
  },

  /**
   * Make (or refresh) script macros for clues in the Macros folder "Case Files Macros / Clues / <group>":
   * discovery cycle, plus Activate for scenes.
   * Re-running updates them in place; macros of clues no longer in Case Files are deleted. GM only.
   * @param {*} [targets] - default: every entry
   * @returns {Promise<{created: number, updated: number, removed: number}|undefined>}
   */
  macros(targets) {
    const list = targets === undefined ? getEntries() : many(targets).map(entryOf).filter(Boolean);
    return makeClueMacros(list);
  },

  /** Download all of Case Files as JSON. GM only. */
  export: () => exportCaseFiles(),

  /**
   * Merge a Case Files export (JSON string or parsed object). Never overwrites.
   * @returns {Promise<{added: number, skipped: number, groups: number}>}
   */
  import: data => importCaseFiles(typeof data === "string" ? data : JSON.stringify(data)),
};

/* -------------------------------------------- */
/*  Revelation maps                             */
/* -------------------------------------------- */

const lower = s => String(s ?? "").trim().toLowerCase();

/** Scene from a Scene, UUID, id or name; default the viewed scene. */
function sceneOf(target) {
  if (target === undefined || target === null) return canvas?.scene ?? null;
  if (target?.documentName === "Scene") return target;
  if (typeof target !== "string") return null;
  if (target.includes(".")) return fromUuidSync(target, { strict: false });
  return game.scenes.get(target) ?? game.scenes.find(s => lower(s.name) === lower(target)) ?? null;
}

/**
 * Regions from targets: RegionDocuments, UUIDs, or region names (looked up on `scene`,
 * default the viewed scene). Arrays OK.
 */
function regionsOf(targets, scene) {
  return many(targets).flatMap(t => {
    if (t?.documentName === "Region") return [t];
    if (typeof t !== "string") return [];
    if (t.includes(".")) {
      const doc = fromUuidSync(t, { strict: false });
      return doc?.documentName === "Region" ? [doc] : [];
    }
    const s = sceneOf(scene);
    return s ? s.regions.filter(r => lower(r.name) === lower(t)) : [];
  });
}

/** Alternate map ("sight" in code) from its object, id or name. */
function sightOf(target) {
  if (!target) return null;
  if (typeof target === "object") return getSight(target.id);
  return getSight(target) ?? getSights().find(s => lower(s.name) === lower(target)) ?? null;
}

const userOf = target => target?.documentName === "User" ? target
  : game.users.get(target) ?? game.users.find(u => lower(u.name) === lower(target)) ?? null;

const regionData = r => ({
  id: r.id, uuid: r.uuid, name: r.name, scene: r.parent.id,
  reveal: revealOf(r), alternate: regionSight(r), image: regionImage(r), onMap: isMapRegion(r),
});

/** An image path, or a Scene whose map is used. */
const srcOf = src => src?.documentName === "Scene" ? src.background?.src ?? null : src;

/**
 * Alternate realities (first called "alternate maps", the name the API keeps; both work:
 * `investigationBoard.realities` = `investigationBoard.maps.alternates`): a different map that
 * only its seers see, on the scenes that have an image of it
 * (everyone else, on the same scene, sees the normal map with the same tokens and lights).
 * Given as object, id or name.
 */
const alternates = {
  /** @returns {object[]} Copies of every alternate map. */
  list: () => clone(getSights()),

  /** @returns {object|null} A copy of one alternate map (by id or name). */
  get: target => clone(sightOf(target)),

  /**
   * Create an alternate map. GM only.
   * @param {string} name
   * @param {{item?: Item|string, users?: Array<User|string>}} [options] - key item (Item or UUID), seers
   * @returns {Promise<string|undefined>} the new alternate map's id
   */
  async create(name, { item, users } = {}) {
    const id = await createSight(name);
    if (id && (item || users)) await alternates.update(id, { item, users });
    return id;
  },

  /**
   * Change an alternate map. `transition`: a `maps.transitions()` id, "none", or null for the
   * world default. `item`: an Item, its UUID, or null to clear (any item by that name
   * counts). `users`: the seers the GM switched on (Users, ids or names; replaces the list).
   */
  async update(target, { name, item, users, transition } = {}) {
    const sight = sightOf(target);
    if (!sight) return;
    const patch = { name, transition };
    if (item !== undefined) patch.item = typeof item === "string" ? await fromUuid(item) : item;
    if (users !== undefined) patch.users = many(users).map(u => userOf(u)?.id).filter(Boolean);
    return updateSight(sight.id, patch);
  },

  remove: target => { const s = sightOf(target); if (s) return removeSight(s.id); },

  /** Switch a player on (or off) as a seer, on top of key-item holders. */
  async addSeer(target, user) {
    const s = sightOf(target), u = userOf(user);
    if (s && u && !s.users.includes(u.id)) return updateSight(s.id, { users: [...s.users, u.id] });
  },
  async removeSeer(target, user) {
    const s = sightOf(target), u = userOf(user);
    if (s && u) return updateSight(s.id, { users: s.users.filter(id => id !== u.id) });
  },

  /** @returns {string[]} ids of every seer now (switched on or carrying the key item). */
  seers: target => {
    const s = sightOf(target);
    return s ? game.users.filter(u => userHasSight(u, s.id)).map(u => u.id) : [];
  },

  /** Whether a user is a seer of it (default: the current user). */
  has: (target, user = game.user) => { const s = sightOf(target); return !!s && userHasSight(userOf(user), s.id); },

  /** Whether a user's character carries its key item. */
  carries: (target, user = game.user) => { const s = sightOf(target); return !!s && holdsSightItem(userOf(user), s); },

  /**
   * The alternate maps a scene uses (those with an image there). Images are per Scene Level: `src` is the one on the viewed
   * level (another scene: its initial level), null = none there; `images` = {levelId: src}.
   * @returns {{id: string, name: string, src: string|null, images: object}[]}
   */
  onScene: scene => sceneAlternates(sceneOf(scene))
    .map(({ sight, src, images }) => ({ id: sight.id, name: sight.name, src, images: { ...images } })),

  /**
   * @param {{level?: Level|string}} [options] - a Level, id or name (default: the viewed level,
   *   another scene: its initial level)
   * @returns {string|null} Its image on a scene and level (null: not used there, or no image there).
   */
  image: (scene, target, { level } = {}) => {
    const s = sightOf(target), sc = sceneOf(scene);
    return s && sc ? alternateOf(sc, s.id, levelIdOf(sc, level)) : null;
  },

  /**
   * Use it on a scene: set its image there. A scene uses an alternate map while it has an
   * image there, so without `src` this changes nothing. GM only.
   * @param {*} scene
   * @param {*} target - id or name
   * @param {string|Scene} [src] - image/video path, or a Scene whose map is used
   * @param {{level?: Level|string}} [options] - the level the image is for (default as in `image()`)
   */
  attach(scene, target, src, { level } = {}) {
    const s = sightOf(target), sc = sceneOf(scene);
    if (!s || !sc) return;
    return src === undefined ? attachAlternate(sc, s.id) : setAlternate(sc, s.id, srcOf(src), levelIdOf(sc, level));
  },

  /**
   * Set its image on a scene and level (uses it there if it wasn't). null = no image there (its
   * seers see that level's normal map; the last one cleared, the scene stops using it). GM only.
   */
  setImage: (scene, target, src, options) => alternates.attach(scene, target, src ?? null, options),

  /** @returns {string|null} The id of the alternate map every player sees on a scene, or null. */
  everyone: scene => everyoneOf(sceneOf(scene)),

  /**
   * Show one of a scene's alternate maps (with an image there) to every player, with its
   * transition; null = back to the normal map (seers keep seeing their own). GM only.
   */
  showToEveryone: (scene, target) => setEveryone(sceneOf(scene), target ? sightOf(target)?.id ?? null : null),

  /** Stop using it on a scene. GM only. */
  detach: (scene, target) => { const s = sightOf(target); if (s) return detachAlternate(sceneOf(scene), s.id); },
};

const maps = {
  /** Open Case Files on the Scenes tab. GM only. */
  open: () => CaseFiles.open({ tab: "maps" }),

  /** @returns {object[]} Every Maps scene with its veil and regions. */
  scenes: () => revelationScenes().map(s => ({
    id: s.id, uuid: s.uuid, name: s.name, veil: veilOf(s), regions: sortedRegions(s).map(regionData),
    alternates: alternates.onScene(s), everyone: everyoneOf(s),
  })),

  /** @returns {object[]} A scene's map regions (default: the viewed scene). Other regions are left out. */
  regions: scene => sortedRegions(sceneOf(scene)).map(regionData),

  /**
   * Make regions map regions (listed in the Scenes tab, revealable). Only map regions take part
   * in the veil: the GM's other regions (traps, teleports…) stay under it. GM only.
   * @param {*} regions - Regions, UUIDs or names (on `options.scene`, default the viewed scene)
   */
  addRegions: (regions, { scene } = {}) => setMapRegions(regionsOf(regions, scene), true),

  /** Take regions off the map (their reveal state is kept for a re-add). GM only. */
  removeRegions: (regions, { scene } = {}) => setMapRegions(regionsOf(regions, scene), false),

  /** Whether a region (Region, UUID or name on `scene`) is a map region. */
  isMapRegion: (region, scene) => { const r = regionsOf(region, scene)[0]; return r ? isMapRegion(r) : false; },

  /** Whether a scene (default: viewed) is in Maps. */
  isMap: scene => isRevelationScene(sceneOf(scene)),

  /** Put a scene in Maps (it gets a veil). GM only. */
  add: scene => addMapScene(sceneOf(scene)),

  /** Take a scene out of Maps (no veil any more; region states are kept). GM only. */
  remove: scene => removeMapScene(sceneOf(scene)),

  /**
   * Change a scene's veil. GM only.
   * @param {*} scene
   * @param {{off?: boolean, blur?: number, desaturate?: number, darken?: number, tint?: string, tintAmount?: number, feather?: number}|"faint"|"black"|"none"} look
   *   amounts 0–1 (darken 1 = black), blur/feather in map pixels, or a preset name ("none" = no veil)
   */
  setVeil: (scene, look) => updateVeil(sceneOf(scene), typeof look === "string" ? VEIL_PRESETS[look] ?? {} : look),

  /**
   * @returns {"hidden"|"seers"|"all"|null} a region's level (UUID, Region, or name on `scene`)
   */
  status: (region, scene) => { const r = regionsOf(region, scene)[0]; return r ? revealOf(r) : null; },

  /**
   * Reveal map regions (others are skipped). GM only.
   * @param {*} regions - Regions, UUIDs or names (on `options.scene`, default the viewed scene)
   * @param {"all"|"seers"|"hidden"} [level="all"] - "seers": only the seers of the region's alternate map
   * @param {{scene?: *}} [options]
   */
  async reveal(regions, level = "all", { scene } = {}) {
    if (!REVEAL_LEVELS.includes(level)) throw new Error(`Investigation Board: unknown reveal level "${level}"`);
    return setReveal(regionsOf(regions, scene), level);
  },

  /** Veil regions again. GM only. */
  veil: (regions, { scene } = {}) => setReveal(regionsOf(regions, scene), "hidden"),

  /** Step a region to its next level, like its toggle. GM only. */
  cycle: (region, { scene } = {}) => { const r = regionsOf(region, scene)[0]; if (r) return cycleReveal(r); },

  /** Veil every map region of the given scenes, or of every Maps scene when called with nothing. GM only. */
  reset: scenes => resetMaps(scenes === undefined ? revelationScenes() : many(scenes).map(sceneOf).filter(Boolean)),

  /** Set (or clear with null) a region's illustration (everyone who sees the region sees it). GM only. */
  setIllustration: (region, src, { scene } = {}) => setRegionImage(regionsOf(region, scene)[0], src),

  /** Let an alternate map's seers (id or name) see a region before everyone ("seers" level), or null for none. GM only. */
  setSeersFirst: (region, alternate, { scene } = {}) =>
    setRegionSight(regionsOf(region, scene)[0], alternate ? sightOf(alternate)?.id ?? null : null),

  /** @returns {{id: string, label: string}[]} The transitions an alternate map can play ("none" = instant). */
  transitions: () => transitionTypes(),

  /** @returns {string} The world default transition id. */
  defaultTransition: () => defaultTransition(),

  /** Set the world default transition (an id from `transitions()`). GM only. */
  setDefaultTransition(id) {
    if (!game.user.isGM || !transitionTypes().some(t => t.id === id)) return;
    return game.settings.set(MODULE_ID, "mapsTransition", id);
  },

  /**
   * Make (or refresh) script macros in "Case Files Macros / Scenes / <scene>": each region's reveal
   * cycle and the scene's reveal all / veil all. Macros of regions or scenes no longer in Maps
   * are deleted. GM only.
   * @param {*} [scenes] - default: every Maps scene
   */
  macros: scenes => makeMapMacros(scenes === undefined ? revelationScenes() : many(scenes).map(sceneOf).filter(Boolean)),

  /** Pan to a region (the GM switches scene if needed). */
  panTo: (region, { scene } = {}) => panToRegion(regionsOf(region, scene)[0]),

  /** Whether a point of the viewed scene is under the veil for the current (player) user. */
  isVeiled: point => isVeiledAt(point),

  /** This GM client's view: `{asPlayer, alternate}` (alternate: the id previewed, or null). */
  view: () => { const v = getGMView(); return { asPlayer: v.asPlayer, alternate: v.sight }; },

  /**
   * Change this GM client's view (only this screen). GM only.
   * @param {{asPlayer?: boolean, alternate?: string|null}} patch - alternate: id or name to preview, null for none
   */
  setView({ asPlayer, alternate } = {}) {
    if (!game.user.isGM) return;
    const patch = {};
    if (asPlayer !== undefined) patch.asPlayer = !!asPlayer;
    if (alternate !== undefined) patch.sight = alternate ? sightOf(alternate)?.id ?? null : null;
    setGMView(patch);
    drawRevelation();
    foundry.applications.instances.get("ib-case-files")?.render();
  },

  alternates: Object.freeze(alternates),
};

/**
 * Journal clue controls (`@Clue`, `@Activate`, `@Reveal`, `@Map`), pressed without the journal.
 * This is what Case Files macros run.
 */
const controls = {
  /** The parts that can be pressed. */
  parts: () => [...CONTROL_PARTS],

  /**
   * Do exactly what clicking a part of a journal control does.
   * @param {string} markup - the control as written in the journal, e.g. `@Clue[Actor.abc]{Mr. X}`
   * @param {"reveal"|"activate"|"show"|"label"|"open"} [part="reveal"] - the discovery/reveal
   *   button, the activate button, Show to Players, a click on the label, a double-click on it
   */
  press: (markup, part = "reveal") => pressControl(markup, part),
};

export const api = Object.freeze({
  open: Object.freeze({
    caseFiles: () => caseFiles.open(),
    maps: () => maps.open(),
    scenes: () => maps.open(),
    realities: () => CaseFiles.open({ tab: "realities" }),
    batchEdit: () => new BatchEditDialog().render(true),
  }),
  caseFiles: Object.freeze(caseFiles),
  maps: Object.freeze(maps),
  scenes: maps,   // same object: the tab was called Maps before
  realities: maps.alternates,
  controls: Object.freeze(controls),
});

/** Expose the API on the module and as the `investigationBoard` global. */
export function registerApi() {
  game.modules.get(MODULE_ID).api = api;
  globalThis.investigationBoard = api;
  Hooks.callAll("investigationBoard.apiReady", api);
}
