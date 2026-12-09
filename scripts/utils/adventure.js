import { MODULE_ID } from "../config.js";
import { getEntries, getGroups, importCaseFiles, EXPORT_FORMAT } from "./case-files.js";
import { getSight, importSights } from "./revelation.js";

/**
 * Adventures: Case Files and alternate maps travel inside an Adventure compendium.
 *
 * Both live in world settings, which an Adventure can't hold. Saving an Adventure (core's
 * exporter) stores in its `flags.investigation-board` the Case Files entries tied to its
 * content and the alternate maps its scenes use; importing it merges them into the world.
 * Everything else already travels: notes are Drawings in the scenes, journal controls are
 * page text and page flags, Maps state is scene and region flags, and the Adventure keeps
 * document ids, so UUIDs stay valid.
 *
 * Macro Button buttons (map Notes whose `flags["macro-button"].macroUuids` name macros) on its
 * scenes keep working only if their macros are in the Adventure too: our Case Files macros
 * they use are added on save, with their folders.
 *
 * Files are never part of an Adventure: images (alternate maps, illustrations, handouts)
 * must sit where the importing world can reach them, e.g. in the adventure module's folder.
 */

const FORMAT = "investigation-board.adventure";
const CONTENT = ["actors", "items", "scenes", "journal", "playlists", "macros", "folders"];
const MACRO_BUTTON = "macro-button";
/** How core's exporter turns a world document into Adventure data (keeps ids, folders, flags). */
const TO_COMPENDIUM = {
  clearSort: false, clearFolder: false, clearFlags: false, clearSource: false,
  clearOwnership: true, clearState: true, keepId: true,
};

const flagsOf = d => d?.flags?.[MODULE_ID] ?? {};
const CLUE_RE = /@Clue\[([^\]|]+)/g;

/** What the Adventure contains, as far as Case Files and Maps care. */
function inventory(content) {
  const uuids = new Set();
  const revealIds = new Set();
  const mediaPaths = new Set();
  const clueKeys = new Set();
  const sightIds = new Set();

  for (const a of content.actors ?? []) uuids.add(`Actor.${a._id}`);
  for (const i of content.items ?? []) uuids.add(`Item.${i._id}`);
  for (const j of content.journal ?? []) {
    uuids.add(`JournalEntry.${j._id}`);
    for (const p of j.pages ?? []) {
      uuids.add(`JournalEntry.${j._id}.JournalEntryPage.${p._id}`);
      for (const m of String(p.text?.content ?? "").matchAll(CLUE_RE)) clueKeys.add(m[1]);
      for (const h of flagsOf(p).hotspots ?? []) if (h?.type === "clue" && h.key) clueKeys.add(h.key);
    }
  }
  // Case Files macros: a clue only a macro uses still has to come along.
  for (const m of content.macros ?? []) {
    const c = flagsOf(m).control;
    if (c?.type === "clue" && c.key) clueKeys.add(c.key);
  }
  for (const pl of content.playlists ?? []) {
    uuids.add(`Playlist.${pl._id}`);
    for (const s of pl.sounds ?? []) uuids.add(`Playlist.${pl._id}.PlaylistSound.${s._id}`);
  }
  for (const s of content.scenes ?? []) {
    uuids.add(`Scene.${s._id}`);
    for (const d of s.drawings ?? []) {
      const f = flagsOf(d);
      if (f.revealId) revealIds.add(f.revealId);
      if (f.audioPath) mediaPaths.add(f.audioPath);
      if (f.videoPath) mediaPaths.add(f.videoPath);
    }
    const rev = flagsOf(s).revelation;
    for (const id of Object.keys(rev?.alternates ?? {})) sightIds.add(id);
    if (rev?.everyone) sightIds.add(rev.everyone);
    for (const r of s.regions ?? []) if (flagsOf(r).mapRegion && flagsOf(r).sight) sightIds.add(flagsOf(r).sight);
  }
  return { uuids, revealIds, mediaPaths, clueKeys, sightIds };
}

/** The Investigation Board payload for an Adventure with this content, or null if it has none. */
function payloadFor(content) {
  const inv = inventory(content);
  const entries = getEntries().filter(e =>
    (e.sourceUuid && (inv.uuids.has(e.sourceUuid) || inv.clueKeys.has(e.sourceUuid)))
    || inv.revealIds.has(e.id)
    || inv.clueKeys.has(e.id)
    || (!e.sourceUuid && e.src && inv.mediaPaths.has(e.src)));
  const groupIds = new Set(entries.map(e => e.groupId).filter(Boolean));
  const groups = getGroups().filter(g => groupIds.has(g.id));
  const alternates = [...inv.sightIds].map(getSight).filter(Boolean)
    .map(({ id, name, item, transition, sort }) => ({ id, name, item: item ?? null, transition: transition ?? null, sort }));

  if (!entries.length && !alternates.length) return null;
  return foundry.utils.deepClone({
    format: FORMAT,
    version: 1,
    module: game.modules.get(MODULE_ID)?.version ?? null,
    caseFiles: {
      format: EXPORT_FORMAT, version: 1,
      groups: Object.fromEntries(groups.map(g => [g.id, g])),
      entries: Object.fromEntries(entries.map(e => [e.id, e])),
    },
    alternates,
  });
}

/** The macros a Macro Button note runs (current and legacy single-macro format). */
function buttonMacroIds(note) {
  const f = note?.flags?.[MACRO_BUTTON];
  if (!f?.isMacroButton) return [];
  const uuids = Array.isArray(f.macroUuids) ? f.macroUuids : (f.macroUuid ? [f.macroUuid] : []);
  return uuids.map(u => /^Macro\.([^.]+)$/.exec(u ?? "")?.[1]).filter(Boolean);
}

/**
 * Our Case Files macros used by Macro Button notes on the Adventure's scenes but missing
 * from it, added with their folder chain. Returns the new `macros` / `folders` arrays, or
 * null when nothing is missing.
 */
function withButtonMacros(content, pack) {
  const has = list => new Set(list.map(d => d._id ?? d.id));
  const macroIds = has(content.macros);
  const folderIds = has(content.folders);
  const macros = [...content.macros];
  const folders = [...content.folders];
  let added = 0;
  for (const scene of content.scenes) {
    for (const note of scene.notes ?? []) {
      for (const id of buttonMacroIds(note)) {
        const macro = game.macros.get(id);
        if (!macro || macroIds.has(id) || !flagsOf(macro).control) continue;
        macros.push(macro.toCompendium(pack, TO_COMPENDIUM));
        macroIds.add(id);
        added++;
        for (let f = macro.folder; f && !folderIds.has(f.id); f = f.folder) {
          folders.push(f.toCompendium(pack, TO_COMPENDIUM));
          folderIds.add(f.id);
        }
      }
    }
  }
  return added ? { macros, folders, added } : null;
}

/** The Adventure's content fields from create data or update changes (falling back to the stored ones). */
function contentOf(data, adventure = null) {
  const out = {};
  for (const k of CONTENT) {
    const v = data[k] ?? adventure?._source?.[k] ?? [];
    out[k] = Array.isArray(v) ? v : [...v];
  }
  return out;
}

function notifyAdded(n) {
  ui.notifications.info(`Investigation Board: added ${n} Case Files macro${n === 1 ? "" : "s"} used by macro buttons on its scenes.`);
}

function onPreCreate(adventure, data, options, userId) {
  if (userId !== game.user.id || !game.user.isGM) return;
  const content = contentOf(data);
  const extra = withButtonMacros(content, adventure.collection);
  if (extra) {
    Object.assign(content, extra);
    adventure.updateSource({ macros: extra.macros, folders: extra.folders });
    notifyAdded(extra.added);
  }
  const payload = payloadFor(content);
  if (payload) adventure.updateSource({ [`flags.${MODULE_ID}`]: payload });
}

function onPreUpdate(adventure, changes, options, userId) {
  if (userId !== game.user.id || !game.user.isGM) return;
  // Only the exporter's save: it sends the whole content.
  if (!CONTENT.some(k => k in changes)) return;
  const content = contentOf(changes, adventure);
  const extra = withButtonMacros(content, adventure.collection);
  if (extra) {
    Object.assign(content, extra);
    changes.macros = extra.macros;
    changes.folders = extra.folders;
    notifyAdded(extra.added);
  }
  const payload = payloadFor(content);
  const flags = foundry.utils.deepClone(changes.flags ?? adventure._source.flags ?? {});
  if (payload) flags[MODULE_ID] = payload;
  else delete flags[MODULE_ID];
  // The exporter updates without recursion, so flags are sent whole.
  changes.flags = flags;
}

/** Whether an imported entry's source made it into this world (or it has none, e.g. a bare media file). */
function resolvable(entry) {
  if (!entry.sourceUuid) return true;
  try { return !!fromUuidSync(entry.sourceUuid, { strict: false }); } catch { return false; }
}

async function onImport(adventure) {
  if (!game.user.isGM) return;
  const data = flagsOf(adventure);
  if (data.format !== FORMAT) return;
  try {
    // Alternate maps first: the imported scenes refer to them by id.
    const alts = await importSights(data.alternates ?? []);
    const cf = data.caseFiles;
    const entries = Object.fromEntries(Object.entries(cf?.entries ?? {}).filter(([, e]) => resolvable(e)));
    const res = Object.keys(entries).length
      ? await importCaseFiles({ ...cf, entries })
      : { added: 0 };
    const parts = [];
    if (res.added) parts.push(`${res.added} clue${res.added === 1 ? "" : "s"}`);
    if (alts) parts.push(`${alts} alternate realit${alts === 1 ? "y" : "ies"}`);
    if (parts.length) ui.notifications.info(`Investigation Board: ${parts.join(" and ")} added from "${adventure.name}".`);
  } catch (err) {
    console.error("Investigation Board: adventure import failed", err);
    ui.notifications.error("Investigation Board: couldn't import Case Files from this adventure. See the console.");
  }
}

export function registerAdventureHooks() {
  Hooks.on("preCreateAdventure", onPreCreate);
  Hooks.on("preUpdateAdventure", onPreUpdate);
  Hooks.on("importAdventure", onImport);
}
