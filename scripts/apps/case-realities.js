import { MODULE_ID } from "../config.js";
import { drawRevelation } from "../canvas/revelation-layer.js";
import {
  revelationScenes, alternateOf, alternateImages, setAlternate, detachAlternate, everyoneOf, setEveryone,
  transitionTypes, defaultTransition, getSights, createSight, updateSight, toggleSeer, removeSight, holdsSightItem,
  getGMView, setGMView,
} from "../utils/revelation.js";
import { ALT_ICON, imageFromDrop } from "./case-maps.js";

/**
 * The Case Files "Alternate Realities" tab: the world's alternate realities ("sights" in code,
 * "alternate maps" in the API) — who sees each one (seers, key item), its transition, and its
 * image on every Maps scene (one per Scene Level). The Scenes tab only shows, per scene, the
 * realities loaded there with their "show to everyone" toggle.
 * Context and handlers only — the window (apps/case-files.js) wires them in.
 */

const VIDEO_EXT = () => Object.keys(CONST.VIDEO_FILE_EXTENSIONS);
const isVideo = src => !!src && VIDEO_EXT().some(ext => src.toLowerCase().split("?")[0].endsWith(`.${ext}`));

const sceneOf = target => game.scenes.get(target?.closest?.("[data-scene-id]")?.dataset.sceneId);
const sightIdOf = target => target?.closest?.("[data-sight-id]")?.dataset.sightId;
/** The Scene Level of an image slot (multi-level scenes), else undefined (the default level). */
const levelOfSlot = target => target?.closest?.("[data-level-id]")?.dataset.levelId || undefined;

/* -------------------------------------------- */
/*  Context                                     */
/* -------------------------------------------- */

/**
 * One Maps scene in a reality's card: its image slot, or one slot per level when the scene
 * has several (an empty slot = that level's normal map for the seers).
 */
function sceneRow(scene, sight) {
  const images = alternateImages(scene, sight.id);
  const levels = (scene.levels?.size ?? 0) > 1 ? scene.levels.sorted : null;
  const slots = levels
    ? levels.map(l => ({ levelId: l.id, levelName: l.name, src: images[l.id] ?? null }))
    : [{ levelId: null, levelName: null, src: alternateOf(scene, sight.id) }];
  for (const s of slots) s.video = isVideo(s.src);
  return {
    sceneId: scene.id,
    name: scene.name,
    slots,
    anySrc: slots.some(s => s.src),
    everyone: everyoneOf(scene) === sight.id,
    search: scene.name.toLowerCase(),
  };
}

/** @param {{collapsed: Set<string>}} state - window-local UI state (folded reality cards) */
export function prepareRealitiesContext({ collapsed }) {
  const sights = getSights();
  const players = game.users.filter(u => !u.isGM);
  const view = getGMView();
  const scenes = revelationScenes();

  const realities = sights.map(s => {
    const rows = scenes.map(scene => sceneRow(scene, s));
    return {
      ...s,
      icon: ALT_ICON,
      collapsed: collapsed.has(s.id),
      previewing: view.sight === s.id,
      transitions: [{ id: "", label: "Default effect" }, ...transitionTypes()]
        .map(t => ({ ...t, selected: (s.transition || "") === t.id })),
      seers: players.map(u => {
        const manual = s.users.includes(u.id);
        const viaItem = holdsSightItem(u, s);
        const tip = viaItem ? `Seer: carries ${s.item.name}` : manual ? "Seer" : "Not a seer";
        return { id: u.id, name: u.name, color: u.color?.css ?? "#888", on: manual || viaItem, manual, viaItem, tip };
      }),
      scenes: rows,
      // Folded card: where it's loaded, a chip per scene (thumbnail: its first image there).
      usedOn: rows.filter(r => r.anySrc).map(r => {
        const src = r.slots.find(x => x.src).src;
        return { sceneId: r.sceneId, name: r.name, src, video: isVideo(src) };
      }),
      search: s.name.toLowerCase(),
    };
  });

  return {
    realities,
    empty: realities.length === 0,
    noScenes: scenes.length === 0,
    altIcon: ALT_ICON,
    transitions: transitionTypes().map(t => ({ ...t, selected: t.id === defaultTransition() })),
  };
}

/**
 * The Scenes tab's chips under a scene header: the realities with an image on this scene.
 * @returns {{id, name, src, video, everyone}[]}
 */
export function sceneRealities(scene) {
  const everyone = everyoneOf(scene);
  return getSights().map(s => {
    const images = alternateImages(scene, s.id);
    const src = alternateOf(scene, s.id) ?? Object.values(images)[0] ?? null;
    return src ? { id: s.id, name: s.name, icon: ALT_ICON, src, video: isVideo(src), everyone: everyone === s.id } : null;
  }).filter(Boolean);
}

/* -------------------------------------------- */
/*  Actions (bound to the CaseFiles window)     */
/* -------------------------------------------- */

/** Flash an element (restarting the animation if it's already running). */
function flash(el) {
  el.classList.remove("is-flash");
  void el.offsetWidth;
  el.classList.add("is-flash");
  el.addEventListener("animationend", () => el.classList.remove("is-flash"), { once: true });
}

export const REALITIES_ACTIONS = {
  async addSight() {
    const id = await createSight();
    if (!id) return;
    this._realitiesState.collapsed.delete(id);
    this._focusAfterRender({ key: `sname:${id}`, select: true });
  },
  removeSight: (event, target) => removeSight(sightIdOf(target)),
  clearSightItem: (event, target) => updateSight(sightIdOf(target), { item: null }),
  toggleSeer: (event, target) => toggleSeer(sightIdOf(target), target.dataset.userId),

  /** See (only you) what a reality's seers see. */
  previewSight(event, target) {
    const id = sightIdOf(target);
    setGMView({ sight: getGMView().sight === id ? null : id });
    drawRevelation();
    this.render();
  },

  toggleRealityCollapse(event, target) {
    const id = sightIdOf(target);
    if (!id) return;
    const { collapsed } = this._realitiesState;
    collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
    this.render();
  },

  /** Show this reality to every player on the scene, or back to the normal map. */
  toggleEveryone(event, target) {
    const scene = sceneOf(target), id = sightIdOf(target);
    if (scene && id) return setEveryone(scene, everyoneOf(scene) === id ? null : id);
  },

  /** A reality's image on a scene (on the slot's level, if it has several): Foundry's FilePicker. */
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
  /** Clear a reality's image on a scene (or one level of it): its seers see the normal map there. */
  clearAlternate(event, target) {
    const scene = sceneOf(target), id = sightIdOf(target);
    if (!scene || !id) return;
    const level = levelOfSlot(target);
    return level ? setAlternate(scene, id, "", level) : detachAlternate(scene, id);
  },

  /**
   * A chip naming a reality on a scene (Scenes tab, or a folded card's "On:" line): open its card
   * in the Alternate Realities tab and flash that scene's slots.
   */
  async gotoReality(event, target) {
    const sceneId = target.closest("[data-scene-id]")?.dataset.sceneId, id = sightIdOf(target);
    if (!id) return;
    this._realitiesState.collapsed.delete(id);
    await this.showTab("realities");
    const card = this.element.querySelector(`.ib-sight[data-sight-id="${id}"]`);
    const row = sceneId && card?.querySelector(`.ib-reality-scene[data-scene-id="${sceneId}"]`);
    const el = row || card;
    if (!el) return;
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    flash(el);
  },
};

/* -------------------------------------------- */
/*  Fields                                      */
/* -------------------------------------------- */

/** A committed field in the Alternate Realities tab. @returns {boolean} whether it was one of ours */
export function onRealitiesChange(target) {
  switch (target.name) {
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
  return false;
}

/* -------------------------------------------- */
/*  Drag & drop                                 */
/* -------------------------------------------- */

export const realitiesDropTarget = event => event.target.closest?.(".ib-sight-item, .ib-map-alt");

export async function onRealitiesDrop(event, data) {
  const target = realitiesDropTarget(event);
  if (!target) return;

  if (target.matches(".ib-sight-item")) {
    const item = data?.type === "Item" && data.uuid ? await fromUuid(data.uuid) : null;
    if (!item) return ui.notifications.warn("Investigation Board: drop an Item here. Whoever's character carries one by that name is a seer.");
    return updateSight(sightIdOf(target), { item });
  }

  const scene = sceneOf(target), level = levelOfSlot(target);
  const src = await imageFromDrop(data, { scenes: true, levelName: level && scene?.levels?.get(level)?.name });
  if (!src) return ui.notifications.warn("Investigation Board: drop an image or a Scene (its map is used) here.");
  return setAlternate(scene, sightIdOf(target), src, level);
}
