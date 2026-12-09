import { MODULE_ID } from "../config.js";
import { getEntries, getGroups, clueKey, resolveClue } from "./case-files.js";
import { revelationScenes, isRevelationScene, isMapRegion, sortedRegions, regionImage } from "./revelation.js";

/**
 * Case Files macros: one script macro per journal-control button, made on request (Case Files
 * toolbar, group and Maps scene headers, or the API), for hotbars and macro-button modules.
 * Each one runs `investigationBoard.controls.press(markup, part)`, the same code a click on
 * that journal control runs.
 *
 *   Case Files Macros / Clues / <group>   discovery cycle, Activate: …
 *   Case Files Macros / Scenes / <scene>    each region's reveal cycle, Reveal all: …
 *
 * Macros are tagged `flags.investigation-board.control = {type, key, part}`: making them again
 * updates them in place (name, icon, command, folder) and never duplicates them. A macro whose
 * clue left Case Files (or whose region/scene left Maps) is deleted, and so is any Show macro
 * made by earlier versions; the rest are kept.
 * Folders are tagged `flags.investigation-board.macroFolder` so renaming a group renames its folder.
 */

const ROOT = "Case Files Macros";
const TAG = { clue: "Clue", activate: "Activate", reveal: "Reveal", map: "Map" };
const CLUE_TYPES = new Set(["clue", "activate"]);
const MAP_TYPES = new Set(["reveal", "map"]);

const KIND_IMG = {
  image: "icons/svg/eye.svg",
  text: "icons/svg/book.svg",
  actor: "icons/svg/mystery-man.svg",
  item: "icons/svg/item-bag.svg",
  scene: "icons/svg/village.svg",
  audio: "icons/svg/sound.svg",
  video: "icons/svg/video.svg",
};
const REGION_IMG = "icons/svg/eye.svg";
const MAP_IMG = "icons/svg/village.svg";

const PART_NOTE = {
  reveal: "Discovery / reveal button",
  activate: "Activate scene button",
};

const isGM = () => game.user.isGM;
const safe = s => String(s ?? "").replace(/[[\]{}]/g, "").trim() || "Clue";
const tagOf = m => m.getFlag(MODULE_ID, "control");
const idOf = ({ type, key, part }) => `${type}|${key}|${part}`;
const docAt = uuid => uuid?.includes(".") ? fromUuidSync(uuid, { strict: false }) : null;

/** A still picture (macro icons can't be videos), or null. */
function still(src) {
  if (!src || foundry.helpers.media.VideoHelper.hasVideoExtension(src)) return null;
  return src;
}

function entryImage(entry) {
  const doc = docAt(entry.sourceUuid);
  const fromDoc = doc && (doc.documentName === "Scene" ? (doc.thumb || doc.background?.src)
    : doc.documentName === "JournalEntryPage" ? (doc.type === "image" ? doc.src : null)
    : doc.img);
  return still(entry.image) || still(fromDoc) || KIND_IMG[entry.kind] || "icons/svg/eye.svg";
}

function spec(type, key, label, part, name, img) {
  const markup = `@${TAG[type]}[${key}]{${safe(label)}}`;
  const command = `// Investigation Board: ${PART_NOTE[part]} of the journal control ${markup}\n`
    + `investigationBoard.controls.press(${JSON.stringify(markup)}, ${JSON.stringify(part)});\n`;
  return { control: { type, key, part }, name, img, command };
}

/** The macros of one Case Files entry: discovery, plus Activate for scenes. */
function entrySpecs(entry) {
  const key = clueKey(entry);
  const label = safe(entry.label);
  const img = entryImage(entry);
  const out = [spec("clue", key, label, "reveal", label, img)];
  if (entry.kind === "scene" && entry.sourceUuid) out.push(spec("clue", key, label, "activate", `Activate: ${label}`, img));
  return out;
}

/** The macros of one Maps scene: each region's reveal cycle, and reveal all / veil all. */
function sceneSpecs(scene) {
  const thumb = still(scene.thumb) || still(scene.background?.src) || MAP_IMG;
  return [
    ...sortedRegions(scene).map(r => spec("reveal", r.uuid, r.name, "reveal", safe(r.name), still(regionImage(r)) || REGION_IMG)),
    spec("map", scene.uuid, scene.name, "reveal", `Reveal all: ${safe(scene.name)}`, thumb),
  ];
}

/** Whether a tagged macro's clue / region / map is gone (left Case Files or Maps, or deleted), or it's a Show macro (no longer made). */
function isStale({ type, key, part }) {
  if (part === "show") return true;
  if (CLUE_TYPES.has(type)) return !resolveClue(key);
  const doc = docAt(key);
  if (type === "reveal") return doc?.documentName !== "Region" || !isRevelationScene(doc.parent) || !isMapRegion(doc);
  return doc?.documentName !== "Scene" || !isRevelationScene(doc);
}

/* -------------------------------------------- */
/*  Folders                                     */
/* -------------------------------------------- */

const folderTag = f => f.getFlag(MODULE_ID, "macroFolder");

/** Our tagged Macro folder under `parent`, created (or renamed) as needed. */
async function folder(tag, name, parent = null) {
  let f = game.folders.find(x => x.type === "Macro" && folderTag(x) === tag && (x.folder?.id ?? null) === (parent?.id ?? null));
  if (!f) {
    f = await CONFIG.Folder.documentClass.create({
      name, type: "Macro", folder: parent?.id ?? null, sorting: "a",
      flags: { [MODULE_ID]: { macroFolder: tag } },
    });
  } else if (f.name !== name) await f.update({ name });
  return f;
}

const isOurs = f => !!f && !!folderTag(f);

/** Remove our group/scene folders left empty (their group or scene is gone or had nothing). */
async function pruneFolders() {
  const empty = game.folders.filter(f => f.type === "Macro" && /^(group|scene):/.test(folderTag(f) ?? "")
    && !f.contents.length && !f.children.length);
  if (empty.length) await CONFIG.Folder.documentClass.deleteDocuments(empty.map(f => f.id));
}

/* -------------------------------------------- */
/*  Sync                                        */
/* -------------------------------------------- */

/**
 * Create or update macros from `batches` = [{folder, specs}], then delete the stale macros of
 * the given control types.
 * @returns {Promise<{created: number, updated: number, removed: number}>}
 */
async function sync(batches, types) {
  const tagged = new Map(game.macros.filter(m => tagOf(m)).map(m => [idOf(tagOf(m)), m]));
  const creates = [];
  const updates = [];
  for (const { folder: f, specs } of batches) {
    for (const s of specs) {
      const data = {
        name: s.name, img: s.img, command: s.command,
        flags: { [MODULE_ID]: { control: s.control } },
      };
      const existing = tagged.get(idOf(s.control));
      if (!existing) { creates.push({ ...data, type: "script", folder: f.id }); continue; }
      const patch = {};
      for (const k of ["name", "img", "command"]) if (existing[k] !== data[k]) patch[k] = data[k];
      // A macro the GM moved out of our folders stays where they put it.
      if (existing.folder?.id !== f.id && (!existing.folder || isOurs(existing.folder))) patch.folder = f.id;
      if (Object.keys(patch).length) updates.push({ _id: existing.id, ...patch });
    }
  }
  const stale = [...tagged.values()].filter(m => types.has(tagOf(m).type) && isStale(tagOf(m)));

  const Macro = CONFIG.Macro.documentClass;
  if (creates.length) await Macro.createDocuments(creates);
  if (updates.length) await Macro.updateDocuments(updates);
  if (stale.length) await Macro.deleteDocuments(stale.map(m => m.id));
  await pruneFolders();
  return { created: creates.length, updated: updates.length, removed: stale.length };
}

function report({ created, updated, removed }) {
  const parts = [];
  if (created) parts.push(`${created} made`);
  if (updated) parts.push(`${updated} updated`);
  if (removed) parts.push(`${removed} removed`);
  ui.notifications.info(`Investigation Board: macros ${parts.length ? parts.join(", ") : "up to date"} (${ROOT}).`);
}

/**
 * Make (or refresh) the Case Files clue macros. GM only.
 * @param {object[]} [entries] - Case Files entries (default: all)
 * @param {{quiet?: boolean}} [options]
 */
export async function makeClueMacros(entries = getEntries(), { quiet = false } = {}) {
  if (!isGM()) return;
  const root = await folder("root", ROOT);
  const clues = await folder("clues", "Clues", root);
  const groups = new Map(getGroups().map(g => [g.id, g]));
  const byGroup = new Map();
  for (const e of entries) {
    const gid = groups.has(e.groupId) ? e.groupId : "";
    if (!byGroup.has(gid)) byGroup.set(gid, []);
    byGroup.get(gid).push(e);
  }
  const batches = [];
  for (const [gid, list] of byGroup) {
    const f = await folder(`group:${gid}`, gid ? groups.get(gid).name || "Group" : "Ungrouped", clues);
    batches.push({ folder: f, specs: list.flatMap(entrySpecs) });
  }
  const result = await sync(batches, CLUE_TYPES);
  if (!quiet) report(result);
  return result;
}

/**
 * Make (or refresh) the Maps macros. GM only.
 * @param {Scene[]} [scenes] - Maps scenes (default: all)
 * @param {{quiet?: boolean}} [options]
 */
export async function makeMapMacros(scenes = revelationScenes(), { quiet = false } = {}) {
  if (!isGM()) return;
  const root = await folder("root", ROOT);
  const maps = await folder("maps", "Scenes", root);   // was "Maps": renamed on the next run
  const batches = [];
  for (const scene of scenes.filter(isRevelationScene)) {
    batches.push({ folder: await folder(`scene:${scene.id}`, scene.name, maps), specs: sceneSpecs(scene) });
  }
  const result = await sync(batches, MAP_TYPES);
  if (!quiet) report(result);
  return result;
}
