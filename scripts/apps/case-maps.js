import { MODULE_ID } from "../config.js";
import { drawRevelation } from "../canvas/revelation-layer.js";
import {
  VEIL_PRESETS, GM_HATCH_SIZE, clampHatchSize, revelationScenes, addMapScene, removeMapScene, veilOf, updateVeil,
  sortedRegions, allSortedRegions, isMapRegion, setMapRegions, toggleRevealAll,
  revealOf, nextReveal, regionSight, regionImage, cycleReveal, resetMaps,
  setRegionSight, setRegionImage, panToRegion, isRevelationScene, alternateOf, setAlternate,
  sceneAlternates, attachAlternate, detachAlternate, everyoneOf, setEveryone,
  transitionTypes, defaultTransition, getSights, createSight, updateSight, toggleSeer, removeSight, holdsSightItem, anySightItem,
  getGMView, setGMView, levelToView,
} from "../utils/revelation.js";
import { makeMapMacros } from "../utils/clue-macros.js";

/**
 * The Case Files "Maps" tab: revelation scenes, their regions and the world's alternate maps
 * ("sights" in code). Context and handlers only — the window (apps/case-files.js) wires them in.
 */

/** Drag payload of a region row: into a journal page (reveal control) or onto an image page. */
export const MAP_REGION_DRAG = "IBMapRegion";
/** Drag payload of a Maps scene (its name): into a journal page, a map control. */
export const MAP_SCENE_DRAG = "IBMapScene";
/** Drag payload of an alternate map (from the Alternate Maps section onto a scene). */
export const ALT_MAP_DRAG = "IBAltMap";
/** Font Awesome icon of alternate maps and of the "seers only" state. */
export const ALT_ICON = "fa-layer-group";

const MARKERS = {
  hidden: { icon: "fa-cloud", cls: "", title: "Veiled" },
  seers: { icon: ALT_ICON, cls: " is-partial", title: "Seers only" },
  all: { icon: "fa-circle-check", cls: " is-revealed", title: "Revealed" },
};
const NEXT_HINT = { hidden: "veil", seers: "seers only", all: "reveal" };

const pct = v => Math.round((v ?? 0) * 100);
const VIDEO_EXT = () => Object.keys(CONST.VIDEO_FILE_EXTENSIONS);
const isVideo = src => !!src && VIDEO_EXT().some(ext => src.toLowerCase().split("?")[0].endsWith(`.${ext}`));
const altSectionCollapsed = () => game.settings.get(MODULE_ID, "mapsAltCollapsed");

/**
 * Foundry's Scene Levels (v14): on a scene with more than one, which level group a region is
 * in. One group per set of levels: a single level, several ("Ground + Upstairs"), or all of
 * them (no levels set = every level). Returns null for a single-level scene (no grouping).
 */
function levelGrouper(scene) {
  const levels = scene.levels?.sorted ?? [];
  if (levels.length < 2) return null;
  const index = new Map(levels.map((l, i) => [l.id, i]));
  return region => {
    const ids = [...(region.levels ?? [])].filter(id => index.has(id)).sort((a, b) => index.get(a) - index.get(b));
    if (!ids.length || ids.length === levels.length) return { key: "all", label: "All levels", order: [-1] };
    return {
      key: ids.join("+"),
      label: ids.map(id => scene.levels.get(id).name).join(" + "),
      order: ids.map(id => index.get(id)),
    };
  };
}

/** Level groups in level order: all levels first, then by lowest level, single before several. */
function compareOrder(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/**
 * Sort a scene's region items by level group (stable: the order within a group is kept) and
 * mark the first item of each group with `levelHead` (its label). Unchanged without levels.
 * @param {Scene} scene
 * @param {{doc: RegionDocument}[]} items
 */
function groupByLevel(scene, items) {
  const groupOf = levelGrouper(scene);
  if (!groupOf) return items;
  const keyed = items.map(item => ({ item, group: groupOf(item.doc) }));
  keyed.sort((a, b) => compareOrder(a.group.order, b.group.order));
  let last = null;
  return keyed.map(({ item, group }) => {
    const head = group.key !== last ? group.label : null;
    last = group.key;
    return { ...item, levelKey: group.key, levelHead: head };
  });
}

/* -------------------------------------------- */
/*  Context                                     */
/* -------------------------------------------- */

/**
 * @param {{collapsed: Set<string>, veilOpen: Set<string>, listOpen: Set<string>, altPicker: string|null}} state
 *   window-local UI state
 */
export function prepareMapsContext({ collapsed, veilOpen, listOpen, altPicker }) {
  const sights = getSights();
  const sightName = new Map(sights.map(s => [s.id, s.name]));
  const players = game.users.filter(u => !u.isGM);
  const view = getGMView();

  const sightViews = sights.map(s => ({
    ...s,
    icon: ALT_ICON,
    transitions: [{ id: "", label: "Default effect" }, ...transitionTypes()]
      .map(t => ({ ...t, selected: (s.transition || "") === t.id })),
    previewing: view.sight === s.id,
    seers: players.map(u => {
      const manual = s.users.includes(u.id);
      const viaItem = holdsSightItem(u, s);
      const tip = viaItem ? `Seer: carries ${s.item.name}` : manual ? "Seer" : "Not a seer";
      return { id: u.id, name: u.name, color: u.color?.css ?? "#888", on: manual || viaItem, manual, viaItem, tip };
    }),
  }));

  const scenes = revelationScenes().map(scene => {
    const attached = sceneAlternates(scene);
    const multiLevel = (scene.levels?.size ?? 0) > 1;
    const used = new Set(attached.map(a => a.sight.id));
    const everyone = everyoneOf(scene);
    const regions = groupByLevel(scene, sortedRegions(scene).map(r => {
      const level = revealOf(r);
      const sight = regionSight(r);
      const m = MARKERS[level];
      return {
        doc: r,
        id: r.id,
        sceneId: scene.id,
        name: r.name,
        color: r.color?.css ?? "#888888",
        image: regionImage(r),
        sight,
        sightName: sightName.get(sight) ?? null,
        icon: ALT_ICON,
        level,
        marker: { ...m, hint: `${m.title} · click: ${NEXT_HINT[nextReveal(r)]}` },
        // The scene's alternate maps (and the region's own, should it no longer be attached).
        sightOptions: sights.filter(s => used.has(s.id) || s.id === sight)
          .map(s => ({ id: s.id, name: s.name, selected: s.id === sight })),
        search: r.name.toLowerCase(),
      };
    })).map(({ doc, ...item }) => item);
    const revealedCount = regions.filter(r => r.level !== "hidden").length;
    const listing = listOpen.has(scene.id);
    // The region list: every region of the scene as a tag, "on" when it belongs to the map,
    // grouped by level (each group with its own All/None) when the scene has several.
    let allRegions = listing ? groupByLevel(scene, allSortedRegions(scene).map(r => ({
      doc: r, id: r.id, sceneId: scene.id, name: r.name, color: r.color?.css ?? "#888888", on: isMapRegion(r),
    }))) : [];
    if (allRegions.some(r => r.levelHead)) {
      const onIn = new Map();
      for (const r of allRegions) onIn.set(r.levelKey, (onIn.get(r.levelKey) ?? true) && r.on);
      for (const r of allRegions) if (r.levelHead) r.levelAllOn = onIn.get(r.levelKey);
    }
    allRegions = allRegions.map(({ doc, ...item }) => item);
    const v = veilOf(scene);
    return {
      id: scene.id,
      name: scene.name,
      current: scene === canvas.scene,
      regions,
      count: regions.length,
      revealedCount,
      totalRegions: scene.regions.size,
      listing,
      allRegions,
      allOn: allRegions.length > 0 && allRegions.every(r => r.on),
      // One image per Scene Level: a slot per level when the scene has several.
      alternates: attached.map(({ sight, src, images }) => {
        const levels = multiLevel ? scene.levels.sorted.map(l => {
          const s = images[l.id] ?? null;
          return { id: l.id, name: l.name, src: s, video: isVideo(s) };
        }) : null;
        return {
          id: sight.id, name: sight.name, src, video: isVideo(src), icon: ALT_ICON, everyone: everyone === sight.id,
          levels, anySrc: Object.keys(images).length > 0,
        };
      }),
      picking: altPicker === scene.id,
      pickable: sights.filter(s => !used.has(s.id)).map(s => ({ id: s.id, name: s.name })),
      veilOff: v.off,
      outlines: v.gmOutline !== false,
      allRevealed: regions.length > 0 && regions.every(r => r.level === "all"),
      collapsed: collapsed.has(scene.id),
      veilOpen: veilOpen.has(scene.id),
      veil: {
        blur: v.blur, feather: v.feather, tint: v.tint,
        desaturate: pct(v.desaturate), darken: pct(v.darken), tintAmount: pct(v.tintAmount),
        gmHatch: !!v.gmHatch, gmHatchOpacity: pct(v.gmHatchOpacity), gmHatchSize: clampHatchSize(v.gmHatchSize),
        hatchMin: GM_HATCH_SIZE.min, hatchMax: GM_HATCH_SIZE.max, hatchStep: GM_HATCH_SIZE.step,
        hatchAtMin: clampHatchSize(v.gmHatchSize) <= GM_HATCH_SIZE.min,
        hatchAtMax: clampHatchSize(v.gmHatchSize) >= GM_HATCH_SIZE.max,
      },
      search: scene.name.toLowerCase(),
    };
  });

  return {
    sights: sightViews,
    hasSights: sights.length > 0,
    sightCount: sights.length,
    altCollapsed: altSectionCollapsed(),
    altIcon: ALT_ICON,
    transitions: transitionTypes().map(t => ({ ...t, selected: t.id === defaultTransition() })),
    scenes,
    asPlayer: view.asPlayer,
    anyRevealed: scenes.some(s => s.revealedCount),
    empty: scenes.length === 0,
  };
}

/* -------------------------------------------- */
/*  Lookups                                     */
/* -------------------------------------------- */

const sceneOf = target => game.scenes.get(target?.closest?.("[data-scene-id]")?.dataset.sceneId);
const regionOf = target => {
  const row = target?.closest?.("[data-region-id]");
  return row ? game.scenes.get(row.dataset.sceneId)?.regions.get(row.dataset.regionId) ?? null : null;
};

/**
 * Regions drawn on this scene (id) while the Regions tools stay active after the Maps tab's
 * "Add region" button join the map. Client-side; dropped when the Regions layer is left.
 */
let drawingFor = null;

/** Select a region on the canvas: its scene viewed, the Regions tools active, panned to it. */
async function selectOnMap(region) {
  const scene = region?.parent;
  if (!scene) return;
  // On a scene with Levels, view one the region is on (its own placeable only exists there).
  const level = levelToView(region);
  if (scene !== canvas.scene || level) await scene.view(level ? { level } : {});
  ui.controls?.activate({ control: "regions", tool: "select" });
  const placeable = region.object;
  if (!placeable) return;
  placeable.control({ releaseOthers: true });
  const b = region.bounds;
  if (b?.width) canvas.animatePan({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
}
const sightIdOf = target => target?.closest?.("[data-sight-id]")?.dataset.sightId;
/** The Scene Level of an alternate-map slot (multi-level scenes), else undefined (the default level). */
const levelOfSlot = target => target?.closest?.("[data-level-id]")?.dataset.levelId || undefined;

/** Show a just-made alternate map with its name ready to type (opens the section if folded). */
async function focusNewAlternate(app, id) {
  if (altSectionCollapsed()) await game.settings.set(MODULE_ID, "mapsAltCollapsed", false);
  app._focusAfterRender({ key: `sname:${id}`, select: true });
  app.render();
}

/** Re-draw this client's canvas for a GM-view change and re-render the window. */
function applyView(app, patch) {
  setGMView(patch);
  drawRevelation();
  app.render();
}

/* -------------------------------------------- */
/*  Actions (bound to the CaseFiles window)     */
/* -------------------------------------------- */

export const MAPS_ACTIONS = {
  /** "View as players": the full veil on this client, as an ordinary player sees it. */
  toggleAsPlayer() { applyView(this, { asPlayer: !getGMView().asPlayer }); },

  /** See (only you) what an alternate map's seers see. */
  previewSight(event, target) {
    const id = sightIdOf(target);
    applyView(this, { sight: getGMView().sight === id ? null : id });
  },

  async addSight() {
    const id = await createSight();
    await focusNewAlternate(this, id);
  },
  async toggleAltSection(event, target) {
    const collapsed = !altSectionCollapsed();
    target.closest(".ib-map-sights")?.classList.toggle("collapsed", collapsed);
    await game.settings.set(MODULE_ID, "mapsAltCollapsed", collapsed);
  },
  removeSight: (event, target) => removeSight(sightIdOf(target)),
  clearSightItem: (event, target) => updateSight(sightIdOf(target), { item: null }),
  toggleSeer: (event, target) => toggleSeer(sightIdOf(target), target.dataset.userId),

  resetMaps: () => resetMaps(),
  makeMapMacros: () => makeMapMacros(),
  makeSceneMacros: (event, target) => { const s = sceneOf(target); if (s) return makeMapMacros([s]); },
  resetScene: (event, target) => resetMaps(sceneOf(target)),
  removeScene: (event, target) => removeMapScene(sceneOf(target)),

  toggleSceneCollapse(event, target) {
    const id = sceneOf(target)?.id;
    if (!id) return;
    this._mapsState.collapsed.has(id) ? this._mapsState.collapsed.delete(id) : this._mapsState.collapsed.add(id);
    target.closest(".ib-case-group")?.classList.toggle("collapsed");
  },
  toggleVeilPanel(event, target) {
    const id = sceneOf(target)?.id;
    if (!id) return;
    const open = this._mapsState.veilOpen;
    open.has(id) ? open.delete(id) : open.add(id);
    this.render();
  },
  /** The GM's region outlines on this scene (on by default). */
  toggleOutlines(event, target) {
    const scene = sceneOf(target);
    if (scene) updateVeil(scene, { gmOutline: veilOf(scene).gmOutline === false });
  },
  veilPreset: (event, target) => updateVeil(sceneOf(target), VEIL_PRESETS[target.dataset.preset] ?? {}),
  /** GM stripes: the − / + buttons beside the size. */
  hatchSize(event, target) {
    const scene = sceneOf(target);
    if (!scene) return;
    const step = Number(target.dataset.step) || 0;
    if (!step) return;
    // Land on a multiple of the step, so an older size (e.g. 24) moves to 30 / 20.
    const size = clampHatchSize(veilOf(scene).gmHatchSize);
    const grid = GM_HATCH_SIZE.step;
    const next = step > 0 ? Math.floor(size / grid) * grid + grid : Math.ceil(size / grid) * grid - grid;
    updateVeil(scene, { gmHatchSize: clampHatchSize(next) });
  },

  /** The scene's region list: every region, ticked when it belongs to the map. */
  toggleRegionList(event, target) {
    const id = sceneOf(target)?.id;
    if (!id) return;
    const open = this._mapsState.listOpen;
    open.has(id) ? open.delete(id) : open.add(id);
    this.render();
  },
  selectRegion: (event, target) => selectOnMap(regionOf(target)),
  toggleMapRegion(event, target) {
    const r = regionOf(target);
    if (r) return setMapRegions(r, !isMapRegion(r));
  },
  /** Every region of the scene on the map, or none once they all are. */
  toggleAllMapRegions(event, target) {
    const regions = sceneOf(target)?.regions.contents ?? [];
    return setMapRegions(regions, !regions.every(isMapRegion));
  },
  /** The same for one level group of the region list. */
  toggleLevelMapRegions(event, target) {
    const scene = sceneOf(target);
    const groupOf = scene && levelGrouper(scene);
    if (!groupOf) return;
    const key = target.dataset.levelKey;
    const regions = scene.regions.filter(r => groupOf(r).key === key);
    if (regions.length) return setMapRegions(regions, !regions.every(isMapRegion));
  },

  /** The scene's "+": choose an alternate map to use here (or make the first one straight away). */
  async openAltPicker(event, target) {
    const scene = sceneOf(target);
    if (!scene) return;
    if (!getSights().length) {
      const id = await createSight();
      if (!id) return;
      await attachAlternate(scene, id);
      return focusNewAlternate(this, id);
    }
    this._mapsState.altPicker = this._mapsState.altPicker === scene.id ? null : scene.id;
    this.render();
  },
  async attachAlternate(event, target) {
    this._mapsState.altPicker = null;
    await attachAlternate(sceneOf(target), sightIdOf(target));
    this.render();
  },
  /** The picker's "New": a new alternate map (listed in the Alternate Maps section) used on this scene. */
  async newAlternateHere(event, target) {
    const scene = sceneOf(target);
    this._mapsState.altPicker = null;
    const id = await createSight();
    if (!id) return;
    await attachAlternate(scene, id);
    await focusNewAlternate(this, id);
  },
  detachAlternate: (event, target) => detachAlternate(sceneOf(target), sightIdOf(target)),
  /** Show this alternate map to every player on the scene, or back to the normal map. */
  toggleEveryone(event, target) {
    const scene = sceneOf(target), id = sightIdOf(target);
    if (scene && id) return setEveryone(scene, everyoneOf(scene) === id ? null : id);
  },

  /**
   * An alternate map's image on this scene (on the slot's level, if the scene has several):
   * pick an image or video with Foundry's FilePicker.
   */
  pickAlternate(event, target) {
    const scene = sceneOf(target), id = sightIdOf(target), level = levelOfSlot(target);
    if (!scene || !id) return;
    const FilePicker = foundry.applications.apps.FilePicker.implementation;
    new FilePicker({
      type: "imagevideo",
      current: alternateOf(scene, id, level) ?? "",
      callback: path => setAlternate(scene, id, path, level),
    }).render({ force: true });
  },
  /** Remove an alternate map's image from one level (its seers see that level's normal map). */
  clearAlternateLevel(event, target) {
    const scene = sceneOf(target), id = sightIdOf(target), level = levelOfSlot(target);
    if (scene && id && level) return setAlternate(scene, id, "", level);
  },

  /** Reveal every map region of the scene to everyone, or veil them all once they all are. */
  toggleSceneReveal: (event, target) => toggleRevealAll(sceneOf(target)),

  viewScene: (event, target) => sceneOf(target)?.view(),
  /**
   * Start a new map region: Regions tools with the rectangle picked and nothing selected (core
   * adds a drawn shape to the selected region, and selects each region it creates, so every
   * click starts a separate region). Regions drawn until the Regions tools are left join the map.
   */
  async addRegion(event, target) {
    const scene = sceneOf(target);
    if (!scene) return;
    if (scene !== canvas.scene) await scene.view();
    if (canvas.scene?.id !== scene.id) return;
    ui.controls?.activate({ control: "regions", tool: "rectangle" });
    if (canvas.regions.templateMode) canvas.regions.templateMode = false;
    canvas.regions.releaseAll();
    drawingFor = scene.id;
  },

  cycleReveal: (event, target) => { const r = regionOf(target); if (r) return cycleReveal(r); },
  panToRegion: (event, target) => panToRegion(regionOf(target)),
  clearImage: (event, target) => setRegionImage(regionOf(target), null),

  /** The illustration slot: pick an image or video with Foundry's FilePicker. */
  pickImage(event, target) {
    const region = regionOf(target);
    if (!region) return;
    const FilePicker = foundry.applications.apps.FilePicker.implementation;
    new FilePicker({
      type: "imagevideo",
      current: regionImage(region) ?? "",
      callback: path => setRegionImage(region, path),
    }).render({ force: true });
  },
};

/* -------------------------------------------- */
/*  Fields                                      */
/* -------------------------------------------- */

const VEIL_FIELDS = {
  "veil.blur": v => ({ blur: Number(v) }),
  "veil.feather": v => ({ feather: Number(v) }),
  "veil.desaturate": v => ({ desaturate: Number(v) / 100 }),
  "veil.darken": v => ({ darken: Number(v) / 100 }),
  "veil.tintAmount": v => ({ tintAmount: Number(v) / 100 }),
  "veil.tint": v => ({ tint: v }),
  "veil.gmHatch": (v, t) => ({ gmHatch: t.checked }),
  "veil.gmHatchOpacity": v => ({ gmHatchOpacity: Number(v) / 100 }),
  "veil.gmHatchSize": v => ({ gmHatchSize: clampHatchSize(v) }),
};

/** A committed field in the Maps tab. @returns {boolean} whether it was one of ours */
export function onMapsChange(target) {
  switch (target.name) {
    case "regionName": {
      const r = regionOf(target);
      const name = target.value.trim();
      if (r && name && name !== r.name) r.update({ name });
      return true;
    }
    case "regionSight":
      setRegionSight(regionOf(target), target.value || null);
      return true;
    case "sightName":
      updateSight(sightIdOf(target), { name: target.value });
      return true;
    case "sightTransition":
      updateSight(sightIdOf(target), { transition: target.value || null });
      return true;
    case "defaultTransition":
      game.settings.set(MODULE_ID, "mapsTransition", target.value);
      return true;
  }
  const veil = VEIL_FIELDS[target.name];
  if (!veil) return false;
  updateVeil(sceneOf(target), veil(target.value, target));
  return true;
}

/** Slider readouts follow the thumb while it's dragged (saved on release). */
export function onMapsInput(target) {
  if (!target.name?.startsWith("veil.") || target.type !== "range") return false;
  const out = target.parentElement?.querySelector("output");
  if (out) out.textContent = target.value;
  return true;
}

/* -------------------------------------------- */
/*  Drag & drop                                 */
/* -------------------------------------------- */

export function onMapsDragStart(event) {
  const handle = event.target.closest?.(".ib-sight-preview");
  const altId = sightIdOf(handle);
  if (altId) {
    event.dataTransfer.setData("text/plain", JSON.stringify({ type: ALT_MAP_DRAG, id: altId }));
    event.dataTransfer.effectAllowed = "copy";
    return true;
  }
  const name = event.target.closest?.(".ib-map-scene-name");
  const scene = sceneOf(name);
  if (scene) {
    event.dataTransfer.setData("text/plain", JSON.stringify({ type: MAP_SCENE_DRAG, uuid: scene.uuid }));
    event.dataTransfer.effectAllowed = "copy";
    return true;
  }
  const thumb = event.target.closest?.(".ib-map-thumb");
  const row = thumb?.closest("[data-region-id]");
  const region = regionOf(row);
  if (!region) return false;
  event.dataTransfer.setData("text/plain", JSON.stringify({ type: MAP_REGION_DRAG, uuid: region.uuid }));
  event.dataTransfer.effectAllowed = "copy";
  return true;
}

export const mapsDropTarget = event => event.target.closest?.(".ib-sight-item, .ib-map-thumb, .ib-map-alt, .ib-map-scene, .ib-case-body");

/**
 * Image path a drop can give an illustration or alternate map, or null.
 * @param {object} data
 * @param {{scenes?: boolean, levelName?: string}} [options] - scenes: a dropped Scene gives its
 *   map (its level of that name, if it has one)
 */
async function imageFromDrop(data, { scenes = false, levelName } = {}) {
  if (data?.type === "Tile") return data.texture?.src ?? null;     // FilePicker / tile browser
  if (data?.type === "IBCaseEntry") {
    const { getEntry } = await import("../utils/case-files.js");
    return getEntry(data.entryId)?.image ?? null;
  }
  if (!data?.uuid) return null;
  const doc = await fromUuid(data.uuid);
  if (doc?.documentName === "JournalEntryPage") return doc.type === "image" ? doc.src : null;
  if (doc?.documentName === "Scene") {
    if (!scenes) return null;
    const level = levelName && doc.levels?.find(l => l.name === levelName);
    return level?.background?.src || doc.background?.src || null;
  }
  return doc?.img ?? null;
}

export async function onMapsDrop(event, data) {
  const target = mapsDropTarget(event);
  if (!target) return;

  if (data?.type === ALT_MAP_DRAG) {
    const scene = sceneOf(target);
    if (!scene) return ui.notifications.warn("Investigation Board: drop an alternate map on a scene to use it there.");
    return attachAlternate(scene, data.id);
  }

  if (target.matches(".ib-sight-item")) {
    const item = data?.type === "Item" && data.uuid ? await fromUuid(data.uuid) : null;
    if (!item) return ui.notifications.warn("Investigation Board: drop an Item here. Whoever's character carries one by that name is a seer.");
    return updateSight(sightIdOf(target), { item });
  }

  if (target.matches(".ib-map-alt")) {
    const scene = sceneOf(target), level = levelOfSlot(target);
    const src = await imageFromDrop(data, { scenes: true, levelName: level && scene?.levels?.get(level)?.name });
    if (!src) return ui.notifications.warn("Investigation Board: drop an image or a Scene (its map is used) to set this alternate map's image.");
    return setAlternate(scene, sightIdOf(target), src, level);
  }

  if (target.matches(".ib-map-thumb")) {
    const src = await imageFromDrop(data);
    if (!src) return ui.notifications.warn("Investigation Board: drop an image (from the file browser, a Case Files clue or an image page).");
    return setRegionImage(regionOf(target), src);
  }

  if (data?.type === MAP_REGION_DRAG || data?.type === MAP_SCENE_DRAG) return;
  if (data?.type !== "Scene" || !data.uuid) {
    return ui.notifications.warn("Investigation Board: drop a Scene here to reveal it region by region.");
  }
  const scene = await fromUuid(data.uuid);
  if (scene) await addMapScene(scene);
}

/* -------------------------------------------- */
/*  Live re-render                              */
/* -------------------------------------------- */

export function registerMapsHooks() {
  // Regions drawn after the "Add region" button join the map. Not template-mode regions
  // (measured templates), which are also Regions in v14.
  Hooks.on("preCreateRegion", (region, data, options, userId) => {
    if (userId !== game.user.id || !game.user.isGM || !drawingFor) return;
    if (region.parent?.id !== drawingFor || !canvas.regions?.active || canvas.regions.templateMode) return;
    if (foundry.utils.hasProperty(data, `flags.${MODULE_ID}.mapRegion`)) return;
    region.updateSource({ [`flags.${MODULE_ID}.mapRegion`]: true });
  });
  Hooks.on("deactivateRegionLayer", () => { drawingFor = null; });
  Hooks.on("canvasTearDown", () => { drawingFor = null; });

  const app = () => foundry.applications.instances.get("ib-case-files");
  const rerender = foundry.utils.debounce(() => {
    const a = app();
    if (a?.rendered && a.tab === "maps") a.render();
  }, 120);

  const onScene = (scene, changes) => {
    if (!changes || "name" in changes || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.revelation`)) rerender();
  };
  Hooks.on("updateScene", onScene);
  Hooks.on("deleteScene", () => rerender());
  const onRegion = region => { if (isRevelationScene(region.parent)) rerender(); };
  Hooks.on("createRegion", onRegion);
  Hooks.on("updateRegion", onRegion);
  Hooks.on("deleteRegion", onRegion);
  // Scene Levels: the region list and rows are grouped by level (names, order, count).
  const onLevel = level => { if (isRevelationScene(level.parent)) rerender(); };
  Hooks.on("createLevel", onLevel);
  Hooks.on("updateLevel", onLevel);
  Hooks.on("deleteLevel", onLevel);
  const onSetting = setting => { if (setting.key === `${MODULE_ID}.sights`) rerender(); };
  Hooks.on("createSetting", onSetting);
  Hooks.on("updateSetting", onSetting);
  Hooks.on("canvasReady", () => rerender());

  // Seer chips show who carries a sight's item.
  const onCarry = () => { if (anySightItem()) rerender(); };
  Hooks.on("createItem", onCarry);
  Hooks.on("deleteItem", onCarry);
  Hooks.on("updateItem", (item, changes) => { if ("name" in changes) onCarry(); });
  Hooks.on("updateActor", (actor, changes) => { if ("ownership" in changes) onCarry(); });
  Hooks.on("updateUser", () => rerender());
}
