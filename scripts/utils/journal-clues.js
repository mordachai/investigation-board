import { MODULE_ID } from "../config.js";
import { getActiveTheme } from "./helpers.js";
import { CASE_ENTRY_DRAG, CaseFiles } from "../apps/case-files.js";
import {
  KIND_ICONS, getEntry, findEntryBySource, addDocuments, discoveryOf, markerInfo,
  clueKey, resolveClue, cycleClue, panToEntry, openEntrySource, showClue, canShowKind,
} from "./case-files.js";
import { MAP_REGION_DRAG, MAP_SCENE_DRAG } from "../apps/case-maps.js";
import {
  revealOf, nextReveal, cycleReveal, panToRegion, regionImage, regionSight, getSight, isRevelationScene,
  isMapRegion, mapRegions, toggleRevealAll, sceneAlternates, everyoneOf, setEveryone, alternateOf,
} from "./revelation.js";

/**
 * Journal clue controls: the GM's case journal becomes a control sheet for Case Files.
 *
 * - Text pages: dropping a Case Files row into the editor writes `@Clue[key]{Label}`, rendered
 *   as a clue-coloured link with a discovery button (green magnifier = click to reveal).
 *   Shift+drop of a scene (row or sidebar) writes `@Activate[sceneUuid]{Label}` instead: a
 *   stand-alone "activate scene" control. A scene clue also carries its own activate button.
 * - Image pages: dropping a row (or an Actor/Item/Scene/page/sound from the sidebar) onto the
 *   image pins the same control there as a hotspot, stored in the page's
 *   `flags.investigation-board.hotspots` = [{id, type, key, label, x, y}] (x/y in 0–1).
 *
 * Revelation maps: `@Reveal[RegionUuid]{Label}` (drag a region row from the Case Files Scenes tab;
 * also as an image-page hotspot) veils/reveals that region of its map; the label pans to it.
 * `@Map[SceneUuid]{Label}` (drag a scene's name from the Scenes tab; also a hotspot) controls a
 * whole map: reveal all / veil all, and a menu showing one of its alternate maps to every
 * player (or the normal map). Its photo is the map everyone sees now.
 *
 * Photo form: `@Clue[key|photo]{Label}` (dropped with the "Drop Clues as Photos" setting, Alt+drop, or right-click → "Show as Photo") renders
 * the same control as a small polaroid in the board's photo-note frame, with the clue's
 * image. Same clicks; the reveal button sits where the pin would be.
 *
 * On a control: the label pans the canvas to the clue's notes (click again for the next one)
 * and opens the asset on double-click; the small icon reveals. Right-click removes the
 * control (text: back to a plain @UUID link). GM only for every change.
 *
 * Who sees what: the GM sees and uses everything. A player with Observer+ on the page sees
 * the same controls, read-only. With less (Limited), labels are redacted and hotspots hidden.
 */

const PATTERN = /@(Clue|Activate|Reveal|Map)\[([^\]]+)\](?:\{([^}]*)\})?/g;
const TYPE = { Clue: "clue", Activate: "activate", Reveal: "reveal", Map: "map" };
const HOTSPOT_TYPES = new Set(Object.values(TYPE));
const HOTSPOTS = "hotspots";
const SIDEBAR_DROPS = ["Actor", "Item", "Scene", "JournalEntryPage", "PlaylistSound"];

const TextEditor = () => foundry.applications.ux.TextEditor.implementation;
const isGM = () => game.user.isGM;

// Discovery: slashed eye (not discovered), detective (partial, actors only), open eye (discovered).
// Show to Players is an image icon, so the eye is free for discovery here.
const LEVEL_ICON = { hidden: "eye-slash", partial: "user-secret", full: "eye" };

/**
 * Icons are `<i class="ib-icon" data-icon="name">`, drawn by our own CSS (glyph per name in
 * style.css), not by Font Awesome's `.fa-*` classes, so a system or theme that restyles
 * those can't hide them. A name without a CSS glyph falls back to the magnifying glass.
 */
const setIcon = (i, name) => { if (i) i.dataset.icon = String(name ?? "").replace(/^fa-/, "") || "magnifying-glass"; };
const LEVEL_TITLE = {
  hidden: "Not discovered",
  partial: "Partially discovered · name hidden",
  full: "Discovered by players",
};

// Reveal controls: a region's level, shown with the same three button states.
const REVEAL_STATE = { hidden: "hidden", seers: "partial", all: "full" };
const REVEAL_ICON = { hidden: "cloud", seers: "layer-group", all: "circle-check" };
const REVEAL_TITLE = { hidden: "Veiled", seers: "Seers only", all: "Revealed" };
const REVEAL_NEXT = { hidden: "veil", seers: "seers only", all: "reveal" };

const regionOf = uuid => {
  const doc = uuid?.includes(".") ? fromUuidSync(uuid, { strict: false }) : null;
  return doc?.documentName === "Region" ? doc : null;
};

/** "gm" (full control), "full" (Observer+: read-only view) or "redacted". */
function accessFor(page) {
  if (isGM()) return "gm";
  if (page?.testUserPermission?.(game.user, "OBSERVER")) return "full";
  return "redacted";
}

/** `key|photo` → { key, photo }. UUIDs never contain "|". */
function parseKey(raw) {
  const [key, ...opts] = String(raw).split("|");
  return { key, photo: opts.includes("photo") };
}
const rawKey = (key, photo) => photo ? `${key}|photo` : key;

/** Characters that would break `{label}` markup. */
const safeLabel = s => String(s ?? "").replace(/[[\]{}]/g, "").trim() || "Clue";

/** Photo or link form for a drop: the "Drop Clues as Photos" setting, flipped by holding Alt. */
const dropAsPhoto = event => game.settings.get(MODULE_ID, "cluePhotoDefault") !== !!event.altKey;

/** Markup for an entry dropped into a text page. Shift on a scene → activate control. */
function markupFor(entry, { shift = false, photo = false } = {}) {
  if (shift && entry.kind === "scene" && entry.sourceUuid) return `@Activate[${rawKey(entry.sourceUuid, photo)}]{${safeLabel(entry.label)}}`;
  return `@Clue[${rawKey(clueKey(entry), photo)}]{${safeLabel(entry.label)}}`;
}

/* -------------------------------------------- */
/*  Building and refreshing controls            */
/* -------------------------------------------- */

/**
 * A clue / activate control element. State (icons, tooltips) is filled in by `updateControl`
 * so the same element can be refreshed in place when Case Files changes.
 */
function buildControl({ type, key, label, page, hotspot = null, photo = false, access }) {
  const el = document.createElement("span");
  photo &&= !hotspot;
  el.className = `ib-clue ib-clue--${type}${access === "gm" ? " is-gm" : ""}${hotspot ? " ib-hotspot" : ""}${photo ? " ib-clue-photo" : ""}`;
  el.dataset.ibType = type;
  el.dataset.ibClue = key;
  if (photo) el.dataset.ibPhoto = "1";
  el.dataset.ibLabel = label ?? "";
  if (page) el.dataset.ibPage = page.uuid;
  if (hotspot) {
    el.dataset.ibHotspot = hotspot.id;
    el.style.left = `${hotspot.x * 100}%`;
    el.style.top = `${hotspot.y * 100}%`;
  }
  el.innerHTML = photo ? `
    <a class="ib-clue-link"><span class="ib-clue-pic"><i class="ib-icon ib-clue-kind"></i><img alt="" draggable="false" hidden></span><span class="ib-clue-label"></span></a>
    <a class="ib-clue-btn ib-clue-reveal" role="button"><i class="ib-icon"></i></a>
    <a class="ib-clue-btn ib-clue-activate" role="button"><i class="ib-icon" data-icon="person-walking-arrow-right"></i></a>
    <a class="ib-clue-btn ib-clue-show" role="button" hidden><i class="ib-icon" data-icon="image"></i></a>
    <a class="ib-clue-btn ib-clue-alt" role="button" hidden><i class="ib-icon" data-icon="layer-group"></i></a>` : `
    <a class="ib-clue-link"><i class="ib-icon ib-clue-kind"></i><span class="ib-clue-label"></span></a>
    <a class="ib-clue-btn ib-clue-reveal" role="button"><i class="ib-icon"></i></a>
    <a class="ib-clue-btn ib-clue-activate" role="button"><i class="ib-icon" data-icon="person-walking-arrow-right"></i></a>
    <a class="ib-clue-btn ib-clue-show" role="button" hidden><i class="ib-icon" data-icon="image"></i></a>
    <a class="ib-clue-btn ib-clue-alt" role="button" hidden><i class="ib-icon" data-icon="layer-group"></i></a>`;
  el.querySelector(".ib-clue-label").textContent = label || "Clue";
  if (photo) stylePhoto(el, key);
  updateControl(el);
  return el;
}

/** Labels the GM can't read are replaced by a bar of roughly the same width. No text leaks. */
function buildRedacted(label, photo = false) {
  const el = document.createElement("span");
  el.className = `ib-clue-redacted${photo ? " ib-clue-redacted--photo" : ""}`;
  el.textContent = photo ? "" : " ".repeat(Math.max(3, Math.min(40, (label ?? "").length)));
  el.dataset.ibTip = "Redacted";
  return el;
}

/**
 * Photo form: the active theme's photo-note frame, the board's note font and ink, and a small
 * tilt that stays the same for a given clue (seeded from its key) so the page doesn't jump.
 */
function stylePhoto(el, key) {
  const theme = getActiveTheme();
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) | 0;
  el.style.setProperty("--ib-photo-frame", `url("${theme.noteBackgrounds.photo}")`);
  el.style.setProperty("--ib-photo-ink", theme.defaultInk);
  el.style.setProperty("--ib-photo-tilt", `${((Math.abs(h) % 7) - 3) * 0.8}deg`);
  const font = game.settings.get(MODULE_ID, "font");
  if (font) el.style.setProperty("--ib-photo-font", `"${font}"`);
}

/** Picture for a photo-form control: the entry's snapshot, else its source, else a theme default. */
function pictureOf(entry, doc, kind) {
  if (entry?.image) return entry.image;
  const src = doc ?? (entry?.sourceUuid ? fromUuidSync(entry.sourceUuid, { strict: false }) : null);
  const fromDoc = src && (src.documentName === "Scene" ? (src.thumb || src.background?.src)
    : src.documentName === "JournalEntryPage" ? (src.type === "image" ? src.src : null)
    : src.img);
  if (fromDoc) return fromDoc;
  const theme = getActiveTheme();
  if (kind === "audio") return theme.cassetteImages[0];
  if (kind === "video") return theme.videoImages[0];
  return null;   // text pages: the kind icon on a dark photo
}

const DOC_KIND = { Actor: "actor", Item: "item", Scene: "scene", PlaylistSound: "audio" };

const sceneOf = uuid => {
  const doc = uuid?.includes(".") ? fromUuidSync(uuid, { strict: false }) : null;
  return doc?.documentName === "Scene" ? doc : null;
};

/** A reveal control: its region's level (veiled / seers only / revealed) and picture. */
function updateRevealControl(el) {
  const gm = isGM();
  const region = regionOf(el.dataset.ibClue);
  const label = el.querySelector(".ib-clue-label");
  if (el.dataset.ibHotspot && region) label.textContent = region.name;
  setIcon(el.querySelector(".ib-clue-kind"), "game-board");   // Foundry's Regions tool icon
  el.classList.toggle("is-missing", !region);

  const level = region ? revealOf(region) : "hidden";
  const scene = region?.parent;
  setPreview(el, region && (gm || level !== "hidden") ? (regionImage(region) || sceneArt(scene)) : null);
  if (el.dataset.ibPhoto) {
    // The photo shows the region's illustration, or the scene's map.
    const img = el.querySelector(".ib-clue-pic img");
    const pic = region ? (regionImage(region) || scene.thumb || scene.background?.src) : null;
    img.onerror = () => { img.hidden = true; };
    if (pic && img.getAttribute("src") !== pic) img.src = pic;
    img.hidden = !pic;
  }

  setLinkTip(el, gm ? "Find on map · double-click: Scene Regions" : "Find on map");

  const reveal = el.querySelector(".ib-clue-reveal");
  const state = REVEAL_STATE[level];
  reveal.hidden = false;
  el.dataset.ibLevel = state;
  reveal.className = `ib-clue-btn ib-clue-reveal is-${state}`;
  setIcon(reveal.querySelector("i"), REVEAL_ICON[level]);
  let tip = "Region deleted";
  if (region) {
    const sight = level === "seers" ? getSight(regionSight(region))?.name : null;
    tip = `${REVEAL_TITLE[level]}${sight ? ` (${sight})` : ""}`;
    if (!isRevelationScene(region.parent) || !isMapRegion(region)) tip += " · not in Scene Regions";
    else if (gm) tip += ` · click: ${REVEAL_NEXT[nextReveal(region)]}`;
  }
  reveal.dataset.ibTip = tip;
  el.querySelector(".ib-clue-show").hidden = true;
  el.querySelector(".ib-clue-activate").hidden = true;
}

/** A scene's full map (better than its thumbnail in a large preview). */
const sceneArt = scene => scene ? (scene.background?.src || scene.thumb || null) : null;

/**
 * Hover preview: the picture in a large dark balloon (`data-ib-tip-image`, see tips.js).
 * Link form: on the kind icon, captioned with the name. Photo form: on the whole photo,
 * whose own tooltip (name + actions) becomes the caption.
 */
function setPreview(el, src) {
  const photo = !!el.dataset.ibPhoto;
  const target = el.querySelector(photo ? ".ib-clue-link" : ".ib-clue-kind");
  if (!target) return;
  if (src) target.dataset.ibTipImage = src;
  else delete target.dataset.ibTipImage;
  if (photo) return;
  if (src) target.dataset.ibTip = `<strong>${foundry.utils.escapeHTML(el.querySelector(".ib-clue-label").textContent)}</strong>`;
  else delete target.dataset.ibTip;
}

/** The label tooltip; photos lead with their name (the caption may be cut short). */
function setLinkTip(el, tip) {
  const link = el.querySelector(".ib-clue-link");
  link.dataset.ibTip = el.dataset.ibPhoto
    ? `<strong>${foundry.utils.escapeHTML(el.querySelector(".ib-clue-label").textContent)}</strong><br>${tip}`
    : tip;
}

/** The scene's alternate maps that have an image there, on any level (the ones that can be shown to everyone). */
const showableAlternates = scene => sceneAlternates(scene).filter(a => Object.keys(a.images).length);

/** A map control: the scene's reveal count and the alternate map everyone sees. */
function updateMapControl(el) {
  const gm = isGM();
  const scene = sceneOf(el.dataset.ibClue);
  if (el.dataset.ibHotspot && scene) el.querySelector(".ib-clue-label").textContent = scene.name;
  setIcon(el.querySelector(".ib-clue-kind"), "map");
  el.classList.toggle("is-missing", !scene);
  const inMaps = !!scene && isRevelationScene(scene);
  const everyone = inMaps ? everyoneOf(scene) : null;
  setPreview(el, scene ? ((everyone && alternateOf(scene, everyone)) || sceneArt(scene)) : null);

  if (el.dataset.ibPhoto) {
    const img = el.querySelector(".ib-clue-pic img");
    const pic = scene ? ((everyone && alternateOf(scene, everyone)) || scene.thumb || scene.background?.src) : null;
    img.onerror = () => { img.hidden = true; };
    if (pic && img.getAttribute("src") !== pic) img.src = pic;
    img.hidden = !pic;
  }
  setLinkTip(el, gm ? "View (only you) · double-click: Scene Regions" : "Map");

  // Reveal all / veil all
  const reveal = el.querySelector(".ib-clue-reveal");
  const regions = inMaps ? mapRegions(scene) : [];
  const shown = regions.filter(r => revealOf(r) !== "hidden").length;
  const all = regions.length > 0 && regions.every(r => revealOf(r) === "all");
  const state = all ? "full" : shown ? "partial" : "hidden";
  reveal.hidden = !regions.length;
  el.dataset.ibLevel = state;
  reveal.className = `ib-clue-btn ib-clue-reveal is-${state}`;
  setIcon(reveal.querySelector("i"), all ? "circle-check" : "cloud");
  reveal.dataset.ibTip = `${shown}/${regions.length} revealed${gm ? ` · ${all ? "veil all" : "reveal all"}` : ""}`;

  // Alternate reality shown to everyone
  const alt = el.querySelector(".ib-clue-alt");
  alt.hidden = !(gm && inMaps && showableAlternates(scene).length);
  alt.classList.toggle("is-active", !!everyone);
  alt.dataset.ibTip = everyone ? `Everyone sees ${getSight(everyone)?.name ?? "?"}` : "Alternate reality for everyone";
  if (!inMaps && scene) reveal.dataset.ibTip = "Not in Scene Regions";

  el.querySelector(".ib-clue-show").hidden = true;
  el.querySelector(".ib-clue-activate").hidden = true;
}

/** Sync a control's icons, state and tooltips with Case Files and the scene's active state. */
function updateControl(el) {
  const { ibType: type, ibClue: key } = el.dataset;
  if (type === "reveal") return updateRevealControl(el);
  if (type === "map") return updateMapControl(el);
  const gm = isGM();
  const entry = type === "clue" ? resolveClue(key) : null;
  const doc = !entry && key.includes(".") ? fromUuidSync(key, { strict: false }) : null;
  const kind = entry?.kind ?? DOC_KIND[doc?.documentName] ?? (doc?.documentName === "JournalEntryPage" ? doc.type : null);

  // Hotspots show the entry's current label (text pages keep what the GM wrote).
  if (el.dataset.ibHotspot && entry?.label) el.querySelector(".ib-clue-label").textContent = entry.label;
  setIcon(el.querySelector(".ib-clue-kind"), type === "activate" ? "map-location-dot" : KIND_ICONS[kind]);
  el.classList.toggle("is-missing", type === "clue" ? !entry && !doc : !sceneOf(key));
  const shownScene = type === "activate" ? sceneOf(key) : (kind === "scene" ? sceneOf(entry?.sourceUuid ?? key) : null);
  // Players (read-only view of the GM's journal) only get previews of what they've discovered.
  const previewable = gm || type === "activate" || discoveryOf(entry) !== "hidden";
  setPreview(el, !previewable ? null : shownScene ? sceneArt(shownScene) : pictureOf(entry, doc, kind));

  if (el.dataset.ibPhoto) {
    const img = el.querySelector(".ib-clue-pic img");
    const scene = type === "activate" ? sceneOf(key) : null;
    const pic = scene ? (scene.thumb || scene.background?.src) : pictureOf(entry, doc, kind);
    img.onerror = () => { img.hidden = true; };
    if (pic && img.getAttribute("src") !== pic) img.src = pic;
    img.hidden = !pic;
  }

  setLinkTip(el, type === "activate"
    ? (gm ? "View (only you)" : "Scene")
    : "Find notes · double-click: open");

  // Discovery button
  const reveal = el.querySelector(".ib-clue-reveal");
  reveal.hidden = type !== "clue";
  if (type === "clue") {
    const level = discoveryOf(entry);
    el.dataset.ibLevel = level;
    reveal.className = `ib-clue-btn ib-clue-reveal is-${level}`;
    setIcon(reveal.querySelector("i"), LEVEL_ICON[level]);
    let tip = entry ? LEVEL_TITLE[level] : "Not in Case Files yet";
    if (gm) {
      const next = entry ? markerInfo(entry).next : (kind === "actor" ? "partial" : "full");
      tip += ` · click: ${{ hidden: "hide", partial: "partial", full: "reveal" }[next]}`;
    }
    reveal.dataset.ibTip = tip;
  }

  // Show to Players (GM): the clue's picture in Foundry's shared image popout
  const show = el.querySelector(".ib-clue-show");
  show.hidden = !(gm && type === "clue" && canShowKind(kind) && (entry || doc));
  if (!show.hidden) {
    show.dataset.ibTip = "Show to players";
  }

  // Activate button: stand-alone control, or any scene clue
  const scene = type === "activate" ? sceneOf(key) : (kind === "scene" ? sceneOf(entry?.sourceUuid ?? key) : null);
  const act = el.querySelector(".ib-clue-activate");
  act.hidden = !scene;
  if (scene) {
    act.classList.toggle("is-active", !!scene.active);
    act.dataset.ibTip = scene.active ? "Active scene" : (gm ? "Activate scene" : "Scene");
  }
}

/** Refresh every clue control on screen (Case Files changed, a scene was activated…). */
export function refreshClueControls() {
  document.querySelectorAll(".ib-clue").forEach(el => {
    try { updateControl(el); } catch (err) { console.error("Investigation Board: clue refresh failed", err); }
  });
}
const refreshSoon = foundry.utils.debounce(refreshClueControls, 50);

/* -------------------------------------------- */
/*  Interaction                                 */
/* -------------------------------------------- */

/** Entry a control stands for, or a bare stand-in so a non-Case-Files document still pans/opens. */
function targetOf(key) {
  return resolveClue(key) ?? { id: key, sourceUuid: key.includes(".") ? key : null, kind: null };
}

/** What a control stands for: `{type, key, label}` (no element needed, so macros can press it too). */
function controlOf(el) {
  return {
    type: el.dataset.ibType,
    key: el.dataset.ibClue,
    label: el.querySelector(".ib-clue-label")?.textContent || el.dataset.ibLabel || "",
  };
}

async function activate(c) {
  if (!isGM()) return;
  const entry = c.type === "clue" ? resolveClue(c.key) : null;
  const scene = sceneOf(entry?.sourceUuid ?? c.key);
  if (!scene) return ui.notifications.warn("Investigation Board: that scene no longer exists.");
  if (scene.active) return ui.notifications.info(`Investigation Board: "${scene.name}" is already the active scene.`);
  await scene.activate();
}

async function onLinkClick(c) {
  if (c.type === "map" || c.type === "activate") {
    if (isGM()) await sceneOf(c.key)?.view();
    return;
  }
  if (c.type === "reveal") {
    const region = regionOf(c.key);
    if (region && await panToRegion(region)) return;
    return ui.notifications.info(`Investigation Board: "${c.label}" ${!region ? "no longer exists" : isGM() ? "can't be shown" : "isn't revealed on this map"}.`);
  }
  if (await panToEntry(targetOf(c.key))) return;
  ui.notifications.info(`Investigation Board: "${c.label}" has no ${isGM() ? "" : "visible "}note on the board${isGM() ? " yet" : " here"}.`);
}

async function onLinkOpen(c) {
  if (c.type === "reveal" || c.type === "map") {
    if (isGM()) return CaseFiles.open({ tab: "maps" });
    return onLinkClick(c);
  }
  if (c.type === "activate") {
    if (isGM()) await sceneOf(c.key)?.view();
    return;
  }
  await openEntrySource(targetOf(c.key));
}

/** `@Clue[key]{Label}` (or `|photo` form) → `{type, key, label}`, or null. */
function parseControl(markup) {
  const m = String(markup ?? "").trim().match(/^@(Clue|Activate|Reveal|Map)\[([^\]]+)\](?:\{([^}]*)\})?$/);
  return m ? { type: TYPE[m[1]], key: parseKey(m[2]).key, label: m[3] ?? "" } : null;
}

/** The parts of a control a click (or a macro) can press. */
export const CONTROL_PARTS = ["reveal", "activate", "show", "label", "open"];

/**
 * Press a journal control without the journal: exactly what clicking that part does.
 * Used by the click handlers themselves and by macros (`investigationBoard.controls.press`).
 * @param {string|{type: string, key: string, label?: string}} control - its markup, e.g. `@Clue[Actor.abc]{Mr. X}`
 * @param {"reveal"|"activate"|"show"|"label"|"open"} [part="reveal"] - the discovery/reveal button,
 *   the activate button, Show to Players, a click on the label, a double-click on it
 */
export async function pressControl(control, part = "reveal") {
  const c = typeof control === "string" ? parseControl(control) : control;
  if (!c?.type || !c.key || !HOTSPOT_TYPES.has(c.type)) {
    return ui.notifications.warn("Investigation Board: not a journal control.");
  }
  c.label ||= "Clue";
  switch (part) {
    case "reveal": {
      if (!isGM()) return;
      if (c.type === "map") return toggleMapReveal(c);
      if (c.type !== "reveal") return cycleClue(c.key);
      const region = regionOf(c.key);
      if (!region) return ui.notifications.warn("Investigation Board: that region no longer exists.");
      if (!isMapRegion(region)) return ui.notifications.warn(`Investigation Board: "${region.name}" isn't a map region (Scene Regions tab → List regions).`);
      return cycleReveal(region);
    }
    case "activate": return activate(c);
    case "show": return isGM() && showClue(c.key);
    case "label": return onLinkClick(c);
    case "open": return onLinkOpen(c);
    default: throw new Error(`Investigation Board: unknown control part "${part}"`);
  }
}

/**
 * Delegated click handling for every control inside `container`. A single click on the label
 * waits a moment so a double-click (open) doesn't also pan.
 */
function bindControls(container, { signal } = {}) {
  container.addEventListener("click", event => {
    const el = event.target.closest?.(".ib-clue");
    const part = event.target.closest?.(".ib-clue-reveal, .ib-clue-activate, .ib-clue-show, .ib-clue-alt, .ib-clue-link");
    if (!el || !part || !container.contains(el)) return;
    event.preventDefault();
    event.stopPropagation();
    if (el._ibDragged) { el._ibDragged = false; return; }
    if (part.matches(".ib-clue-alt")) return isGM() && openAltMenu(el, part);
    const c = controlOf(el);
    if (part.matches(".ib-clue-reveal")) return pressControl(c, "reveal");
    if (part.matches(".ib-clue-activate")) return pressControl(c, "activate");
    if (part.matches(".ib-clue-show")) return pressControl(c, "show");
    clearTimeout(el._ibClickTimer);
    el._ibClickTimer = setTimeout(() => pressControl(c, "label"), 250);
  }, { signal });

  container.addEventListener("dblclick", event => {
    const el = event.target.closest?.(".ib-clue");
    if (!el || !container.contains(el)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.target.closest(".ib-clue-link")) return;
    clearTimeout(el._ibClickTimer);
    pressControl(controlOf(el), "open");
  }, { signal });

  // The menu listener can't be aborted, so add it once even if the element reconnects.
  if (container._ibClueMenu) return;
  container._ibClueMenu = true;
  const canEdit = el => {
    const page = fromUuidSync(el?.dataset.ibPage ?? "", { strict: false });
    return !!page && (isGM() || page.canUserModify(game.user, "update"));
  };
  const inText = el => !!el && !el.dataset.ibHotspot;
  new foundry.applications.ux.ContextMenu(container, ".ib-clue", [
    {
      label: "Show as Photo",
      icon: "fa-solid fa-camera-polaroid",
      visible: el => inText(el) && !el.dataset.ibPhoto && canEdit(el),
      onClick: (event, el) => setPhoto(el, true),
    },
    {
      label: "Show as Link",
      icon: "fa-solid fa-link",
      visible: el => inText(el) && !!el.dataset.ibPhoto && canEdit(el),
      onClick: (event, el) => setPhoto(el, false),
    },
    {
      label: "Remove Clue Control",
      icon: "fa-solid fa-link-slash",
      visible: el => canEdit(el),
      onClick: (event, el) => removeControl(el),
    },
  ], { jQuery: false, fixed: true });
}

/** A map control's reveal button: reveal every map region to everyone, or veil them all once they all are. */
const toggleMapReveal = c => toggleRevealAll(sceneOf(c.key));

/**
 * A map control's menu: the normal map or one of the scene's alternate maps, for every player.
 * A small list under the button; closes on a choice, a click elsewhere or Escape.
 */
function openAltMenu(el, button) {
  document.querySelector(".ib-alt-menu")?.remove();
  const scene = sceneOf(el.dataset.ibClue);
  if (!scene) return;
  const current = everyoneOf(scene);
  const choices = [{ id: null, name: "Normal map", src: scene.thumb || scene.background?.src }, ...showableAlternates(scene)
    .map(({ sight, src, images }) => ({ id: sight.id, name: sight.name, src: src || Object.values(images)[0] }))];

  const menu = document.createElement("div");
  menu.className = "ib-alt-menu";
  const heading = document.createElement("div");
  heading.className = "ib-alt-menu-title";
  heading.textContent = "Everyone sees";
  menu.append(heading);
  for (const c of choices) {
    const item = document.createElement("a");
    item.className = `ib-alt-menu-item${c.id === current ? " is-current" : ""}`;
    const img = document.createElement("img");
    img.alt = "";
    if (c.src) img.src = c.src;
    else img.hidden = true;
    const name = document.createElement("span");
    name.textContent = c.name;
    const check = document.createElement("i");
    check.className = "fa-solid fa-check";
    item.append(img, name, check);
    item.addEventListener("click", event => {
      event.preventDefault();
      close();
      setEveryone(scene, c.id);
    });
    menu.append(item);
  }
  document.body.append(menu);
  const r = button.getBoundingClientRect();
  const w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.left = `${Math.max(4, Math.min(window.innerWidth - w - 4, r.left + r.width / 2 - w / 2))}px`;
  menu.style.top = `${r.bottom + h + 6 < window.innerHeight ? r.bottom + 4 : Math.max(4, r.top - h - 4)}px`;

  const ac = new AbortController();
  function close() { ac.abort(); menu.remove(); }
  setTimeout(() => {
    document.addEventListener("pointerdown", ev => { if (!menu.contains(ev.target)) close(); }, { capture: true, signal: ac.signal });
    document.addEventListener("keydown", ev => { if (ev.key === "Escape") close(); }, { capture: true, signal: ac.signal });
  }, 0);
}

/**
 * Take a control off its page. A hotspot is deleted; a text control becomes a plain
 * `@UUID[key]{Label}` link (or plain text for a bare media file). When the same control
 * appears several times on a page, the one clicked is the one removed.
 */
async function removeControl(el) {
  const page = fromUuidSync(el.dataset.ibPage ?? "", { strict: false });
  if (!page) return;
  if (el.dataset.ibHotspot) {
    const list = (page.getFlag(MODULE_ID, HOTSPOTS) ?? []).filter(h => h.id !== el.dataset.ibHotspot);
    return page.update({ [`flags.${MODULE_ID}.${HOTSPOTS}`]: list });
  }
  await rewriteInText(el, page, (tag, key, label) => {
    const text = label || el.dataset.ibLabel || "";
    return tag !== "Reveal" && key.includes(".") ? `@UUID[${key}]{${safeLabel(text)}}` : text;
  });
}

/** Switch a text control between its link and photo forms. */
async function setPhoto(el, photo) {
  const page = fromUuidSync(el.dataset.ibPage ?? "", { strict: false });
  if (!page || el.dataset.ibHotspot) return;
  await rewriteInText(el, page, (tag, key, label) =>
    `@${tag}[${rawKey(key, photo)}]${label !== undefined ? `{${label}}` : ""}`);
}

/**
 * Replace the markup of one text control on its page. When the same control appears several
 * times, the one clicked (nth among identical rendered controls) is the one changed.
 * @param {(tag: string, key: string, label?: string) => string} replace
 */
async function rewriteInText(el, page, replace) {
  const { ibType: type, ibClue: key } = el.dataset;
  const photo = !!el.dataset.ibPhoto;
  const root = el.closest(".journal-entry-page") ?? el.ownerDocument;
  const same = [...root.querySelectorAll(".ib-clue:not(.ib-hotspot)")]
    .filter(c => c.dataset.ibPage === page.uuid && c.dataset.ibType === type
      && c.dataset.ibClue === key && !!c.dataset.ibPhoto === photo);
  const nth = Math.max(0, same.indexOf(el));
  let i = 0;
  const raw = page.text?.content ?? "";
  const next = raw.replace(new RegExp(PATTERN.source, "g"), (match, tag, k, label) => {
    const parsed = parseKey(k);
    if (TYPE[tag] !== type || parsed.key !== key || parsed.photo !== photo || i++ !== nth) return match;
    return replace(tag, parsed.key, label);
  });
  if (next !== raw) await page.update({ "text.content": next });
}

/* -------------------------------------------- */
/*  Text pages: enricher + editor drop          */
/* -------------------------------------------- */

async function enrichClue(match, options) {
  const [, tag, raw, label] = match;
  const { key, photo } = parseKey(raw);
  const page = options?.relativeTo?.documentName === "JournalEntryPage" ? options.relativeTo : null;
  const access = accessFor(page);
  if (access === "redacted") return buildRedacted(label, photo);
  return buildControl({ type: TYPE[tag], key, label: label ?? "", page, photo, access });
}

/**
 * A drop on a ProseMirror editor: a Case Files row becomes a clue control, and Shift+drop
 * of a scene (row or sidebar) an activate control. Photo or link form per the
 * "Drop Clues as Photos" setting; holding Alt gives the other one.
 * Anything else is left to core.
 * Must decide synchronously — ProseMirror only asks once.
 */
function onEditorDrop(view, event, slice, moved) {
  if (moved || !isGM()) return false;
  const data = TextEditor().getDragEventData(event);
  let markup = null;
  if (data?.type === CASE_ENTRY_DRAG) {
    const entry = getEntry(data.entryId);
    if (entry) markup = markupFor(entry, { shift: event.shiftKey, photo: dropAsPhoto(event) });
  } else if (data?.type === MAP_REGION_DRAG && data.uuid) {
    const region = regionOf(data.uuid);
    if (region) markup = `@Reveal[${rawKey(region.uuid, dropAsPhoto(event))}]{${safeLabel(region.name)}}`;
  } else if (data?.type === MAP_SCENE_DRAG && data.uuid) {
    const scene = sceneOf(data.uuid);
    if (scene) markup = `@Map[${rawKey(scene.uuid, dropAsPhoto(event))}]{${safeLabel(scene.name)}}`;
  } else if (data?.type === "Scene" && event.shiftKey && data.uuid) {
    markup = `@Activate[${rawKey(data.uuid, dropAsPhoto(event))}]{${safeLabel(fromUuidSync(data.uuid, { strict: false })?.name ?? "Scene")}}`;
  }
  if (!markup) return false;

  const pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
  const tr = view.state.tr;
  if (pos) tr.insertText(markup, pos.pos);
  else tr.replaceSelectionWith(view.state.schema.text(markup));
  view.dispatch(tr);
  setTimeout(() => view.focus(), 0);
  event.preventDefault();
  event.stopPropagation();
  return true;
}

/* -------------------------------------------- */
/*  Image pages: hotspots                       */
/* -------------------------------------------- */

function decorateImagePage(page, root) {
  const access = accessFor(page);
  if (access === "redacted") return;   // Limited sees the picture only
  const img = root.querySelector("figure img");
  if (!img) return;
  const hotspots = page.getFlag(MODULE_ID, HOTSPOTS) ?? [];
  if (!hotspots.length && access !== "gm") return;

  const frame = document.createElement("div");
  frame.className = "ib-hotspot-frame";
  img.replaceWith(frame);
  frame.append(img);
  img.draggable = false;
  for (const h of hotspots) {
    const type = HOTSPOT_TYPES.has(h.type) ? h.type : "clue";
    frame.append(buildControl({ type, key: h.key, label: h.label, page, hotspot: h, access }));
  }
  bindControls(frame);
  if (access !== "gm") return;
  bindHotspotDrop(frame, img, page);
  bindHotspotMove(frame, img, page);
}

const clamp01 = n => Math.min(1, Math.max(0, n));
function pointIn(img, event) {
  const r = img.getBoundingClientRect();
  return { x: clamp01((event.clientX - r.left) / r.width), y: clamp01((event.clientY - r.top) / r.height) };
}

/** GM drops a Case Files row or a sidebar document on the image → new hotspot there. */
function bindHotspotDrop(frame, img, page) {
  frame.addEventListener("dragover", event => {
    event.preventDefault();
    frame.classList.add("is-drop-target");
  });
  frame.addEventListener("dragleave", event => {
    if (!frame.contains(event.relatedTarget)) frame.classList.remove("is-drop-target");
  });
  frame.addEventListener("drop", async event => {
    frame.classList.remove("is-drop-target");
    event.preventDefault();
    event.stopPropagation();
    const { x, y } = pointIn(img, event);
    const data = TextEditor().getDragEventData(event);
    let control = null;

    if (data?.type === CASE_ENTRY_DRAG) {
      const entry = getEntry(data.entryId);
      if (!entry) return;
      control = event.shiftKey && entry.kind === "scene" && entry.sourceUuid
        ? { type: "activate", key: entry.sourceUuid, label: entry.label }
        : { type: "clue", key: clueKey(entry), label: entry.label };
    } else if (data?.type === MAP_REGION_DRAG) {
      const region = regionOf(data.uuid);
      if (!region) return;
      control = { type: "reveal", key: region.uuid, label: region.name };
    } else if (data?.type === MAP_SCENE_DRAG) {
      const scene = sceneOf(data.uuid);
      if (!scene) return;
      control = { type: "map", key: scene.uuid, label: scene.name };
    } else if (data?.uuid && SIDEBAR_DROPS.includes(data.type)) {
      const doc = await fromUuid(data.uuid);
      if (!doc) return;
      if (doc.documentName === "Scene" && event.shiftKey) {
        control = { type: "activate", key: doc.uuid, label: doc.name };
      } else {
        await addDocuments([doc], null, { quiet: true });
        const entry = findEntryBySource(doc.uuid);
        if (!entry) return ui.notifications.warn(`Investigation Board: "${doc.name}" can't be a Case Files clue.`);
        control = { type: "clue", key: clueKey(entry), label: entry.label };
      }
    } else {
      return ui.notifications.warn("Investigation Board: drop a Case Files clue, a map or region, or an Actor, Item, Scene, page or sound.");
    }

    const list = [...(page.getFlag(MODULE_ID, HOTSPOTS) ?? []), { id: foundry.utils.randomID(), ...control, x, y }];
    await page.update({ [`flags.${MODULE_ID}.${HOTSPOTS}`]: list });
  });
}

/** GM drags a hotspot by its label to move it. A drag swallows the click that follows. */
function bindHotspotMove(frame, img, page) {
  frame.addEventListener("pointerdown", event => {
    const el = event.target.closest?.(".ib-hotspot");
    if (!el || event.button !== 0 || event.target.closest(".ib-clue-btn")) return;
    const start = { x: event.clientX, y: event.clientY };
    let moved = false;
    el.setPointerCapture(event.pointerId);

    const onMove = ev => {
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
      moved = true;
      el.classList.add("is-dragging");
      const p = pointIn(img, ev);
      el.style.left = `${p.x * 100}%`;
      el.style.top = `${p.y * 100}%`;
    };
    const onUp = async ev => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.classList.remove("is-dragging");
      if (!moved) return;
      el._ibDragged = true;
      setTimeout(() => { el._ibDragged = false; }, 300);
      const p = pointIn(img, ev);
      const list = (page.getFlag(MODULE_ID, HOTSPOTS) ?? []).map(h => h.id === el.dataset.ibHotspot ? { ...h, ...p } : h);
      await page.update({ [`flags.${MODULE_ID}.${HOTSPOTS}`]: list });
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
  });
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

/** Call during `init`: the enricher must be in CONFIG before any journal is enriched. */
export function registerJournalClues() {
  CONFIG.TextEditor.enrichers.push({
    id: "ib-clue",
    pattern: PATTERN,
    enricher: enrichClue,
    onRender: (element, { signal } = {}) => bindControls(element, { signal }),
  });

  // Put our drop handler ahead of core's content-link plugin, which would otherwise claim
  // (and drop) every drag payload it doesn't recognise.
  Hooks.on("createProseMirrorEditor", (uuid, plugins) => {
    if (!isGM()) return;
    const ours = new foundry.prosemirror.state.Plugin({ props: { handleDrop: onEditorDrop } });
    const rest = { ...plugins };
    for (const k of Object.keys(plugins)) delete plugins[k];
    Object.assign(plugins, { ibClueDrop: ours }, rest);
  });

  Hooks.on("renderJournalEntryPageImageSheet", (app, element) => {
    if (!app.isView) return;
    try { decorateImagePage(app.document, element instanceof HTMLElement ? element : app.element); }
    catch (err) { console.error("Investigation Board: hotspot render failed", err); }
  });

  // Live state (every client): discovery and sights, scene activation and Maps membership,
  // region reveal levels and names.
  const watched = new Set([`${MODULE_ID}.caseFiles`, `${MODULE_ID}.sights`]);
  const onSetting = setting => { if (watched.has(setting.key)) refreshSoon(); };
  Hooks.on("createSetting", onSetting);
  Hooks.on("updateSetting", onSetting);
  Hooks.on("updateScene", (scene, changes) => {
    if ("active" in changes || foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.revelation`)) refreshSoon();
  });
  for (const hook of ["createRegion", "updateRegion", "deleteRegion"]) Hooks.on(hook, () => refreshSoon());
}
