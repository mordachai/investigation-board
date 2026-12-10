import { MODULE_ID } from "../config.js";

/**
 * Revelation maps — reveal a scene region by region instead of making players explore it.
 *
 * - A scene joins by being dropped on the Case Files "Scene Regions" tab: `flags.investigation-board
 *   .revelation = {enabled, sort, veil}`. Players then see a veil over everything except
 *   the regions revealed to them (drawn client-side, see canvas/revelation-layer.js).
 *   The veil can be switched off (`veil.off`) for a scene that only needs alternate maps.
 * - Regions are ordinary Foundry Regions the GM draws, but only those tagged `mapRegion`
 *   belong to the map (GMs use regions for traps, teleports, sounds…): drawn after the Maps
 *   tab's "Add region" button, or ticked in its region list. Untagged regions are always
 *   under the veil and never listed. A map region's state lives in its flags:
 *   `reveal` ("hidden" | "seers" | "all"), `sight` (a sight id or null: its seers may see
 *   the region before everyone), `image` (an illustration drawn over the region, or null).
 * - Alternate maps (world setting `sights`, so "sight" in code) are named vision layers. A
 *   user is a seer of one when the GM switched them on, or when a character they own carries
 *   its key item (matched by name, so any copy counts). A Maps scene attaches the alternate
 *   maps it uses (`revelation.alternates[sightId] = {[levelId]: src}`, one image per Scene
 *   Level, "" = none there): their seers see the viewed level's image instead of its map, with
 *   the same tokens, tiles, lights and veil as everyone else. Scenes that don't attach one look normal to everybody.
 *   `revelation.everyone` (an attached alternate map's id, or null) shows that one to every
 *   player at once. Switching maps plays a Foundry scene transition (the alternate map's own,
 *   or the world default `mapsTransition`).
 *
 * Like Foundry's own fog, the veil hides the map on screen; the scene's image still reaches
 * every client.
 */

export const REVEAL_LEVELS = ["hidden", "seers", "all"];
export const DEFAULT_VEIL = Object.freeze({
  off: false, blur: 20, desaturate: 0.6, darken: 0.9, tint: "#0f1129", tintAmount: 0.4, feather: 15,
});
/**
 * The GM's view of the veil (GM only; "view as players" shows the real look): in diagonal
 * stripes with the map clear between them, at this opacity. Not in the presets, so picking a
 * preset keeps them. gmOutline: the GM's region outlines on this scene (Scenes tab header toggle).
 */
export const GM_HATCH_DEFAULTS = Object.freeze({ gmHatch: true, gmHatchOpacity: 0.55, gmHatchSize: 100, gmOutline: true });
/** Stripe size limits (one stripe + one gap, world px) and the step of the Scenes tab buttons. */
export const GM_HATCH_SIZE = Object.freeze({ min: 10, max: 500, step: 10 });
export const clampHatchSize = v => Math.clamp(Math.round(Number(v) || GM_HATCH_DEFAULTS.gmHatchSize), GM_HATCH_SIZE.min, GM_HATCH_SIZE.max);
export const VEIL_PRESETS = Object.freeze({
  faint: DEFAULT_VEIL,
  black: { off: false, blur: 0, desaturate: 0, darken: 1, tint: "#000000", tintAmount: 0, feather: 12 },
  none: { off: true },   // keeps the look for when the veil is switched back on
});

const SIGHTS = "sights";
const isGM = () => game.user.isGM;
const flagsOf = doc => doc?.flags?.[MODULE_ID] ?? {};

/* -------------------------------------------- */
/*  Scenes                                      */
/* -------------------------------------------- */

export const mapOf = scene => flagsOf(scene).revelation ?? null;
export const isRevelationScene = scene => !!mapOf(scene)?.enabled;
export const veilOf = scene => ({ ...DEFAULT_VEIL, ...GM_HATCH_DEFAULTS, ...(mapOf(scene)?.veil ?? {}) });
/** Whether players see a veil on the scene (a Maps scene whose veil isn't switched off). */
export const isVeiledScene = scene => isRevelationScene(scene) && !veilOf(scene).off;

const altPath = id => `flags.${MODULE_ID}.revelation.alternates.${id}`;

/**
 * Alternate map images are per Scene Level (v14): `alternates[sightId] = {[levelId]: src}`
 * ("" = no image on that level: its seers see the level's normal map there). A plain string
 * (stored before levels) is the image of the scene's initial level.
 */
const NO_LEVEL = "_";
/** The level an image belongs to when none is named: the viewed one on the viewed scene, else the initial. */
function defaultLevelId(scene) {
  return scene?._view || scene?.initialLevel?.id || scene?.levels?.sorted?.[0]?.id || NO_LEVEL;
}
/** A Level of the scene from a Level, id or name; undefined = the default level. */
export function levelIdOf(scene, level) {
  if (level == null || level === "") return undefined;
  if (level.documentName === "Level") return level.id;
  return scene?.levels?.get(level)?.id ?? scene?.levels?.find(l => l.name === level)?.id;
}

/** An alternate map's images on a scene, by level id (only levels that have one). */
export function alternateImages(scene, sightId) {
  const v = mapOf(scene)?.alternates?.[sightId];
  if (!v) return {};
  if (typeof v === "string") return { [scene.initialLevel?.id || scene.levels?.sorted?.[0]?.id || NO_LEVEL]: v };
  return Object.fromEntries(Object.entries(v).filter(([, src]) => typeof src === "string" && src));
}

/**
 * A sight's alternate map image on a scene and level (image or video path), or null (none on
 * that level, or not chosen yet). Level: id, default the viewed level (else the initial one).
 * A scene with a single level uses whatever image it has, so images survive a level being
 * replaced.
 */
export function alternateOf(scene, sightId, levelId) {
  const images = alternateImages(scene, sightId);
  const own = images[levelId ?? defaultLevelId(scene)];
  if (own) return own;
  if ((scene?.levels?.size ?? 0) <= 1) return Object.values(images)[0] ?? null;
  return null;
}

/** Whether the scene uses this alternate map: it has an image there, on at least one level. */
export const hasAlternate = (scene, sightId) =>
  !!getSight(sightId) && Object.keys(alternateImages(scene, sightId)).length > 0;

/**
 * The alternate maps a scene uses (those with an image there), in their order: `[{sight, src, images}]` (src: the image on
 * the viewed / initial level, null = none; images: by level id, levels with one only).
 */
export function sceneAlternates(scene) {
  return getSights().filter(s => hasAlternate(scene, s.id))
    .map(sight => ({ sight, src: alternateOf(scene, sight.id), images: alternateImages(scene, sight.id) }));
}

/**
 * Set an alternate map's image on a scene and level (null/"" = none there: its seers see that
 * level's normal map). A scene uses an alternate map exactly while it has an image there, so
 * clearing the last one takes it off the scene. Level: id, default the viewed level on the
 * viewed scene, else the initial one.
 */
export function setAlternate(scene, sightId, src, levelId) {
  if (!isGM() || !scene || !getSight(sightId)) return;
  const images = alternateImages(scene, sightId);
  const id = levelId ?? defaultLevelId(scene);
  // One level: it has a single image, so blank any other (one stored under a replaced level).
  if ((scene.levels?.size ?? 0) <= 1) for (const k of Object.keys(images)) images[k] = "";
  images[id] = src || "";
  if (!Object.values(images).some(Boolean)) return detachAlternate(scene, sightId);
  return scene.update({ [altPath(sightId)]: images });
}

/**
 * Kept for the API: an alternate map is used on a scene once it has an image there, so this
 * changes nothing (set an image with `setAlternate()`).
 */
export function attachAlternate(scene, sightId) {}

/** Take an alternate map off a scene (its image too): its seers see the scene's own map there. */
export function detachAlternate(scene, sightId) {
  if (!isGM() || !scene || mapOf(scene)?.alternates?.[sightId] === undefined) return;
  const update = { [altPath(sightId)]: foundry.data.operators.ForcedDeletion.create() };
  if (mapOf(scene)?.everyone === sightId) update[`flags.${MODULE_ID}.revelation.everyone`] = null;
  return scene.update(update);
}

/** The alternate map every player sees on this scene right now, or null (each sees their own). */
export function everyoneOf(scene) {
  const id = mapOf(scene)?.everyone;
  return id && hasAlternate(scene, id) ? id : null;
}

/** Show one of the scene's alternate maps to every player (null: back to the normal map). */
export function setEveryone(scene, sightId) {
  if (!isGM() || !scene) return;
  if (sightId && !hasAlternate(scene, sightId)) return;
  if ((mapOf(scene)?.everyone ?? null) === (sightId || null)) return;
  return scene.update({ [`flags.${MODULE_ID}.revelation.everyone`]: sightId || null });
}

/* -------------------------------------------- */
/*  Transitions                                 */
/* -------------------------------------------- */

/** Foundry's scene transitions, plus "none" (an instant cut). */
export function transitionTypes() {
  const list = Object.values(CONFIG.Canvas?.sceneTransitions ?? {})
    .map(t => ({ id: t.id, label: game.i18n.localize(t.label) }));
  return [{ id: "none", label: "None" }, ...list];
}

export const defaultTransition = () => game.settings.get(MODULE_ID, "mapsTransition") || "fade";

/**
 * The transition played when switching to or from an alternate map: its own, else the
 * world default. @returns {{type: string, duration: number}|null} null = instant
 */
export function transitionOf(sightId) {
  const id = getSight(sightId)?.transition || defaultTransition();
  const t = CONFIG.Canvas?.sceneTransitions?.[id];
  return t ? { type: t.filterType ?? id, duration: t.defaultDuration ?? 1500 } : null;
}

/** Scenes in the Scenes tab, in the GM's order. */
export function revelationScenes() {
  return game.scenes.filter(isRevelationScene)
    .sort((a, b) => ((mapOf(a).sort ?? 0) - (mapOf(b).sort ?? 0)) || a.name.localeCompare(b.name));
}

export async function addMapScene(scene) {
  if (!isGM() || scene?.documentName !== "Scene") return false;
  if (isRevelationScene(scene)) {
    ui.notifications.info(`Investigation Board: "${scene.name}" is already in Scene Regions.`);
    return false;
  }
  const sort = revelationScenes().reduce((m, s) => Math.max(m, mapOf(s).sort ?? 0), 0) + 10;
  await scene.update({ [`flags.${MODULE_ID}.revelation`]: { enabled: true, sort, veil: veilOf(scene) } });
  return true;
}

/** Take a scene out of the Scenes tab: no veil any more. Its regions keep their state for a re-add. */
export function removeMapScene(scene) {
  if (!isGM() || !scene) return;
  return scene.update({ [`flags.${MODULE_ID}.revelation.enabled`]: false });
}

export function updateVeil(scene, patch) {
  if (!isGM() || !scene) return;
  return scene.update({ [`flags.${MODULE_ID}.revelation.veil`]: { ...veilOf(scene), ...patch } });
}

/* -------------------------------------------- */
/*  Regions                                     */
/* -------------------------------------------- */

/** Whether a region belongs to its scene's map (tagged), as opposed to the GM's other regions. */
export const isMapRegion = region => !!flagsOf(region).mapRegion;

/** A scene's map regions (tagged ones only). */
export const mapRegions = scene => scene?.regions.filter(isMapRegion) ?? [];

/** Add regions to their map (`on`) or take them out (their reveal state stays for a re-add). */
export async function setMapRegions(regions, on) {
  if (!isGM()) return;
  const perScene = new Map();
  for (const r of [].concat(regions).filter(Boolean)) {
    if (isMapRegion(r) === !!on) continue;
    if (!perScene.has(r.parent)) perScene.set(r.parent, []);
    perScene.get(r.parent).push({ _id: r.id, [`flags.${MODULE_ID}.mapRegion`]: !!on });
  }
  for (const [scene, updates] of perScene) await scene.updateEmbeddedDocuments("Region", updates);
}

export const regionImage = region => flagsOf(region).image || null;

/** The region's sight id (its seers may see it before everyone), if that sight still exists. */
export function regionSight(region) {
  const id = flagsOf(region).sight;
  return id && getSight(id) ? id : null;
}

/**
 * "hidden" | "seers" | "all". "Seers" without a (living) sight counts as hidden, and so does
 * every region that isn't a map region.
 */
export function revealOf(region) {
  if (!isMapRegion(region)) return "hidden";
  const r = flagsOf(region).reveal;
  if (r === "all") return "all";
  if (r === "seers" && regionSight(region)) return "seers";
  return "hidden";
}

/** Next step of the reveal toggle: hidden → seers → everyone with a sight, else hidden ↔ everyone. */
export function nextReveal(region) {
  const level = revealOf(region);
  if (regionSight(region)) return { hidden: "seers", seers: "all", all: "hidden" }[level];
  return level === "hidden" ? "all" : "hidden";
}

/**
 * The level to view to see a region: undefined when it's on the level already viewed (or
 * the scene has no levels), else its lowest level.
 */
export function levelToView(region) {
  const scene = region.parent;
  if (scene === canvas.scene && onViewedLevel(region)) return undefined;
  const level = scene.levels?.sorted?.find(l => region.includedInLevel?.(l.id));
  return level && level.id !== canvas.level?.id ? level.id : undefined;
}

/**
 * Pan to a region. The GM switches to its scene (and level) if needed; players only reach
 * regions revealed to them on the scene and level they're viewing.
 * @returns {Promise<boolean>} Whether it panned
 */
export async function panToRegion(region) {
  const scene = region?.parent;
  if (!scene) return false;
  if (!isGM() && (scene !== canvas.scene || !onViewedLevel(region))) return false;
  if (isGM()) {
    const level = levelToView(region);
    if (scene !== canvas.scene || level) await scene.view(level ? { level } : {});
  }
  if (!isGM() && isVeiledScene(scene) && !isRevealedToViewer(region)) return false;
  const b = region.bounds;
  if (!b?.width) return false;
  canvas.animatePan({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  return true;
}

const byName = (a, b) => a.name.localeCompare(b.name, game.i18n.lang, { sensitivity: "base", numeric: true });

/** A scene's map regions, by name. */
export const sortedRegions = scene => mapRegions(scene).sort(byName);

/** Every region of a scene, map or not, by name (the Scenes tab's region list). */
export const allSortedRegions = scene => [...(scene?.regions ?? [])].sort(byName);

/**
 * Set the reveal level of map regions (any scenes). "seers" on a region without a sight means
 * everyone. Regions that aren't map regions are skipped.
 */
export async function setReveal(regions, level) {
  if (!isGM() || !REVEAL_LEVELS.includes(level)) return;
  const perScene = new Map();
  for (const r of [].concat(regions).filter(isMapRegion)) {
    const l = level === "seers" && !regionSight(r) ? "all" : level;
    if (revealOf(r) === l) continue;
    if (!perScene.has(r.parent)) perScene.set(r.parent, []);
    perScene.get(r.parent).push({ _id: r.id, [`flags.${MODULE_ID}.reveal`]: l });
  }
  for (const [scene, updates] of perScene) await scene.updateEmbeddedDocuments("Region", updates);
}

export const cycleReveal = region => setReveal(region, nextReveal(region));

/** Every map region of the given scenes (default: all Maps scenes) back to veiled. */
export function resetMaps(scenes = revelationScenes()) {
  return setReveal([].concat(scenes).flatMap(mapRegions), "hidden");
}

/** Reveal every map region of a scene to everyone, or veil them all once they all are. */
export function toggleRevealAll(scene) {
  const regions = mapRegions(scene);
  if (!regions.length) return;
  return setReveal(regions, regions.every(r => revealOf(r) === "all") ? "hidden" : "all");
}

export function setRegionSight(region, sightId) {
  if (!isGM() || !region) return;
  const update = { [`flags.${MODULE_ID}.sight`]: sightId || null };
  // Revealed to "the seers" of no sight would silently become hidden: make it explicit.
  if (!sightId && flagsOf(region).reveal === "seers") update[`flags.${MODULE_ID}.reveal`] = "hidden";
  return region.update(update);
}

export function setRegionImage(region, src) {
  if (!isGM() || !region) return;
  return region.update({ [`flags.${MODULE_ID}.image`]: src || null });
}

/* -------------------------------------------- */
/*  Sights                                      */
/* -------------------------------------------- */

const readSights = () => game.settings.get(MODULE_ID, SIGHTS) ?? {};

export function getSights() {
  return Object.values(readSights()).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
}
export const getSight = id => readSights()[id] ?? null;

let sightQueue = Promise.resolve();
function mutateSights(fn) {
  const run = sightQueue.then(async () => {
    const data = foundry.utils.deepClone(readSights());
    const result = await fn(data);
    if (result === false) return undefined;
    await game.settings.set(MODULE_ID, SIGHTS, data);
    return result;
  });
  sightQueue = run.catch(() => {});
  return run;
}

export function createSight(name = "New Alternate Reality") {
  if (!isGM()) return;
  return mutateSights(data => {
    const id = foundry.utils.randomID();
    const sort = Object.values(data).reduce((m, s) => Math.max(m, s.sort ?? 0), 0) + 10;
    data[id] = { id, name, item: null, users: [], sort };
    return id;
  });
}

export function updateSight(id, { name, item, users, transition } = {}) {
  if (!isGM()) return;
  return mutateSights(data => {
    const s = data[id];
    if (!s) return false;
    if (name !== undefined) s.name = String(name).trim() || s.name;
    if (item !== undefined) s.item = item ? { name: item.name, img: item.img ?? null } : null;
    if (users !== undefined) s.users = [...new Set(users)];
    if (transition !== undefined) s.transition = transition || null;   // null = the world default
  });
}

/**
 * Add alternate maps brought by an Adventure, keeping their ids (its scenes refer to them).
 * One that already exists here is left as it is. Seers are never imported: user ids belong
 * to the world they were made in.
 * @param {object[]} list - {id, name, item, transition}
 * @returns {Promise<number>} how many were added
 */
export async function importSights(list) {
  if (!isGM() || !list?.length) return 0;
  const added = await mutateSights(data => {
    let sort = Object.values(data).reduce((m, s) => Math.max(m, s.sort ?? 0), 0) + 10;
    let n = 0;
    for (const s of list) {
      if (!s?.id || data[s.id]) continue;
      data[s.id] = {
        id: s.id, name: String(s.name || "Alternate Reality"),
        item: s.item?.name ? { name: s.item.name, img: s.item.img ?? null } : null,
        users: [], sort, transition: s.transition || null,
      };
      sort += 10;
      n++;
    }
    return n || false;
  });
  return added ?? 0;
}

export function toggleSeer(id, userId) {
  const s = getSight(id);
  if (!s) return;
  const users = s.users.includes(userId) ? s.users.filter(u => u !== userId) : [...s.users, userId];
  return updateSight(id, { users });
}

/** Delete a sight. Its regions and alternate maps are ignored from then on (their ids no longer resolve). */
export function removeSight(id) {
  if (!isGM()) return;
  return mutateSights(data => {
    if (!data[id]) return false;
    delete data[id];
  });
}

const norm = s => String(s ?? "").trim().toLowerCase();

/** Whether a character the user owns carries an item with this sight's item name. */
export function holdsSightItem(user, sight) {
  const name = norm(sight?.item?.name);
  if (!name || !user || user.isGM) return false;
  return game.actors.some(a => a.hasPlayerOwner && a.testUserPermission(user, "OWNER")
    && a.items.some(i => norm(i.name) === name));
}

/** Whether a user has a sight: switched on by the GM, or carrying its item. GMs preview instead. */
export function userHasSight(user, sightId) {
  const sight = getSight(sightId);
  if (!sight || !user || user.isGM) return false;
  return sight.users.includes(user.id) || holdsSightItem(user, sight);
}

/** The ids of every sight the user has. */
export function sightsOf(user = game.user) {
  return new Set(getSights().filter(s => userHasSight(user, s.id)).map(s => s.id));
}

/** Whether any sight is tied to an item (so item/ownership changes can change who sees what). */
export const anySightItem = () => getSights().some(s => s.item?.name);

/* -------------------------------------------- */
/*  Viewer                                      */
/* -------------------------------------------- */

/**
 * What this client sees. Players: their own sights. The GM sees the whole map under a light
 * veil, unless "view as players" is on; previewing a sight shows what its seers see.
 * Client-only, never stored.
 */
const gmView = { asPlayer: false, sight: null };
let mySights = null;   // cached sightsOf(game.user), dropped by invalidateViewer()

export const getGMView = () => ({ ...gmView });
export function setGMView(patch) {
  Object.assign(gmView, patch);
  if (gmView.sight && !getSight(gmView.sight)) gmView.sight = null;
  invalidateViewer();
}

export function viewerSights() {
  if (isGM()) return new Set(gmView.sight && getSight(gmView.sight) ? [gmView.sight] : []);
  return (mySights ??= sightsOf(game.user));
}

/** Whether this client sees the region uncovered. */
export function isRevealedToViewer(region) {
  const level = revealOf(region);
  return level === "all" || (level === "seers" && viewerSights().has(regionSight(region)));
}

/** Whether this client sees the region's illustration: whoever sees the region, and the GM. */
export function showsArt(region) {
  if (!isMapRegion(region) || !regionImage(region)) return false;
  return isRevealedToViewer(region) || (isGM() && !gmView.asPlayer);
}

/**
 * The alternate map this client sees on a scene: the GM's preview, else the one shown to
 * everyone, else (players) their first, in order, that has an image here.
 * @returns {{id: string, src: string}|null}
 */
export function viewerAlternate(scene) {
  if (!isRevelationScene(scene)) return null;
  const pick = id => { const src = id && alternateOf(scene, id); return src ? { id, src } : null; };
  if (isGM() && gmView.sight) { const p = pick(gmView.sight); if (p) return p; }
  const all = pick(everyoneOf(scene));
  if (all || isGM()) return all;
  const mine = viewerSights();
  for (const s of getSights()) {
    const p = mine.has(s.id) && pick(s.id);
    if (p) return p;
  }
  return null;
}

/* -------------------------------------------- */
/*  Veil test (placeable visibility)            */
/* -------------------------------------------- */

let regionCache = null;   // {sceneId, levelId, revealed, veiled} map regions, for this client

export function invalidateViewer() {
  mySights = null;
  regionCache = null;
}

/**
 * Whether a region is on the level this client is viewing (Foundry v14 Scene Levels): a region
 * set to some levels only covers, reveals or shows its illustration on those levels; one with
 * no levels set is on every level. Always true for a scene that isn't the one being viewed.
 */
export function onViewedLevel(region) {
  const scene = region.parent;
  if (!scene?._view || typeof region.includedInLevel !== "function") return true;
  return region.includedInLevel(scene._view);
}

/**
 * This client's map regions on a scene, split into revealed and veiled. Only map regions
 * are veiled: the rest of the scene is never covered. Where a revealed and a veiled region
 * overlap, the revealed one wins. Only the regions on the viewed level count.
 * @returns {{revealed: Region[], veiled: Region[]}}
 */
export function viewerRegions(scene) {
  const levelId = scene._view ?? null;
  if (regionCache?.sceneId !== scene.id || regionCache.levelId !== levelId) {
    const revealed = [], veiled = [];
    for (const region of mapRegions(scene)) {
      if (!onViewedLevel(region)) continue;
      (isRevealedToViewer(region) ? revealed : veiled).push(region);
    }
    regionCache = { sceneId: scene.id, levelId, revealed, veiled };
  }
  return regionCache;
}

/**
 * Whether a point of the viewed scene is under the veil as this client's viewer rules see it
 * (GM: the previewed alternate map), ignoring the GM's own exemption.
 * @param {{x: number, y: number}} point
 */
export function isVeiledForViewer(point) {
  const scene = canvas?.scene;
  if (!scene || !isVeiledScene(scene)) return false;
  const { revealed, veiled } = viewerRegions(scene);
  const inside = region => region.polygonTree.testPoint(point);
  return veiled.some(inside) && !revealed.some(inside);
}

/**
 * Whether a point of the viewed scene is under the veil for this (player) client: inside a
 * map region not revealed to them (and in no revealed one). Always false for the GM and on
 * scenes that aren't in Maps.
 * @param {{x: number, y: number}} point
 */
export function isVeiledAt(point) {
  return !isGM() && isVeiledForViewer(point);
}
