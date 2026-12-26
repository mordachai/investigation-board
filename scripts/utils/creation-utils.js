import { MODULE_ID, NOTE_TYPE_LABELS } from "../config.js";
import { BOARD_LAYER, isBoardActive, boardNotes } from "../canvas/board.js";
import { getActorDisplayName, getEffectiveScale, getActiveTheme, getDefaultInk, handoutTextOf } from "./helpers.js";
import { plainText } from "./circled-words.js";
import { cleanDocHtml, paginateDocHtml, readableHtml } from "./doc-text.js";
import { collaborativeCreate, collaborativeCreateMany, collaborativeUpdate } from "./socket-handler.js";
import { getEntry, findEntryBySource } from "./case-files.js";

/**
 * Strips HTML tags from journal page content, preserving paragraph breaks.
 * Used for index card notes where plain PIXI.Text is sufficient.
 * @param {string} html
 * @returns {string}
 */
export function stripHtml(html) {
  const withBreaks = html
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(h[1-6]|li|div|section|blockquote|tr)[^>]*>/gi, '\n');
  const div = document.createElement('div');
  div.innerHTML = withBreaks;
  return (div.textContent || div.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Returns a random cassette sprite path for an audio media note, honoring the active board theme. */
export function getRandomCassetteImage() {
  const images = getActiveTheme().cassetteImages;
  return images[Math.floor(Math.random() * images.length)];
}

/** Returns a random VHS tape sprite path for a video media note, honoring the active board theme. */
export function getRandomVideoImage() {
  const images = getActiveTheme().videoImages;
  return images[Math.floor(Math.random() * images.length)];
}

/**
 * Single source of truth for a note type's default width/height. Sticky/photo/index/
 * handout widths come from settings (with a hardcoded fallback); media/pin/document
 * have no configurable width setting and are always fixed-size.
 * @param {string} noteType
 * @returns {{width: number, height: number}}
 */
export function getNoteDimensions(noteType) {
  const stickyW  = game.settings.get(MODULE_ID, "stickyNoteWidth") || 200;
  const photoW   = game.settings.get(MODULE_ID, "photoNoteWidth") || 225;
  const indexW   = game.settings.get(MODULE_ID, "indexNoteWidth") || 600;
  const handoutW = game.settings.get(MODULE_ID, "handoutNoteWidth") || 400;
  const handoutH = game.settings.get(MODULE_ID, "handoutNoteHeight") || 400;

  switch (noteType) {
    case "photo":    return { width: photoW,   height: Math.round(photoW / (225 / 290)) };
    case "index":    return { width: indexW,   height: Math.round(indexW / (600 / 400)) };
    case "handout":  return { width: handoutW, height: handoutH };
    case "media":    return { width: 400,      height: Math.round(400 * 0.74) };
    case "pin":      return { width: 40,       height: 40 };
    case "document": return { width: 595,      height: 842 };
    case "list":     return { width: indexW,   height: Math.round(indexW * (780 / 600)) };
    default:         return { width: stickyW,  height: stickyW }; // sticky
  }
}

/**
 * A note's document name: its text (its title, for document and list notes), so it can be
 * told apart in the sidebar and the edit window. Players see it: it must never keep text
 * the note no longer shows (a withheld name, a secret).
 */
export function noteName(flags) {
  const text = ["document", "list"].includes(flags.type) ? flags.title
    : flags.type === "handout" ? handoutTextOf(flags)
    : flags.type === "pin" ? "" : flags.text;
  return plainText(text).trim() || NOTE_TYPE_LABELS[flags.type] || "";
}

/**
 * Assembles the Drawing creation payload skeleton shared by every "create a note"
 * helper: author, shape, stroke (always invisible), lock state, and flag wrapping.
 * Callers supply the parts that actually vary between note types/sources.
 * @param {object} opts
 * @param {number} opts.x
 * @param {number} opts.y
 * @param {number} opts.width
 * @param {number} opts.height
 * @param {string} opts.fillColor
 * @param {number} opts.fillAlpha
 * @param {object} opts.flags - Contents of flags[MODULE_ID] (type, text, etc.)
 */
function buildNoteCreateData({ x, y, width, height, fillColor, fillAlpha, flags, name: givenName = "" }) {
  const name = givenName || noteName(flags);

  return {
    type: "r",
    name,
    author: game.user.id,
    x, y,
    shape: { width, height },
    fillColor,
    fillAlpha,
    strokeColor: "#000000",
    strokeWidth: 0,
    strokeAlpha: 0,
    locked: false,
    flags: {
      [MODULE_ID]: flags,
      core: { sheetClass: "investigation-board.CustomDrawingSheet" }
    },
  };
}

/* -------------------------------------------- */
/*  Frames: photo ↔ handout                     */
/* -------------------------------------------- */

/**
 * A picture can sit in two frames: a polaroid (photo note) or nothing (handout note).
 * Alt+drop picks the other frame at creation, and the note context menu swaps an
 * existing note in place (same id, so connections, links and Case Files tracking stay).
 * Returns the other frame, or null for notes that have none.
 */
function otherFrame(type) {
  return type === "photo" ? "handout" : type === "handout" ? "photo" : null;
}

/** Handout size for an image (none = the stand-in the board draws): its natural size, capped at 500px on the long side. */
async function handoutSize(image) {
  try {
    const texture = await PIXI.Assets.load(image || "modules/investigation-board/assets/newhandout.webp");
    if (texture?.width && texture?.height) {
      const cap = Math.min(1, 500 / texture.width, 500 / texture.height);
      return { width: Math.round(texture.width * cap), height: Math.round(texture.height * cap) };
    }
  } catch (err) {
    console.error("Investigation Board: Failed to get image dimensions for handout", err);
  }
  return getNoteDimensions("handout");
}

/**
 * The polaroid caption for a note becoming a photo. A handout keeps the caption it had
 * as a photo, but Case Files renames don't reach handouts, so the entry's label wins;
 * "???" (a withheld name) always stays.
 */
function photoCaption(flags) {
  const linkedUuid = flags.linkedObject?.match(/\[([^\]]+)\]/)?.[1];
  const entry = (flags.revealId && getEntry(flags.revealId)) || (linkedUuid && findEntryBySource(linkedUuid));
  if (flags.text === "???" || entry?.unnamed) return "???";
  if (entry?.label) return entry.label;
  return flags.text || flags.linkedObject?.match(/\{([^}]*)\}/)?.[1] || "";
}

/**
 * Geometry, fill and flag changes that put a note into `frame`, centred where it was.
 * `scale` is the scene scale used to place a new note (1 for an existing document).
 */
async function reframe(flags, frame, { x, y, width, height }, scale = 1) {
  const size = frame === "handout"
    ? await handoutSize(flags.image)
    : getNoteDimensions("photo");
  const changes = { type: frame };
  if (frame === "photo") {
    changes.text = photoCaption(flags);
    changes.textColor = flags.textColor || getDefaultInk();
    changes.image = flags.image || "modules/investigation-board/assets/placeholder.webp";
    if (flags.fontSize > 48) changes.fontSize = 48;     // a handout's text can be larger than a caption
  }
  return {
    x: x + ((width - size.width) * scale) / 2,
    y: y + ((height - size.height) * scale) / 2,
    width: size.width,
    height: size.height,
    fillAlpha: frame === "handout" ? 0.001 : 1,
    name: frame === "photo" ? (plainText(changes.text) || NOTE_TYPE_LABELS.photo) : noteName({ ...flags, type: frame }),
    flags: changes,
  };
}

/**
 * Rewrites a photo/handout create payload into `frame` ("photo", "handout", or "other"
 * for whichever it isn't — what Alt+drop asks for). No-op for any other note type.
 */
async function applyFrame(data, frame) {
  const flags = data.flags[MODULE_ID];
  if (frame === "other") frame = otherFrame(flags.type);
  if (!frame || frame === flags.type || !otherFrame(flags.type)) return data;
  const r = await reframe(flags, frame, { x: data.x, y: data.y, ...data.shape }, getEffectiveScale());
  return {
    ...data,
    x: r.x, y: r.y,
    shape: { ...data.shape, width: r.width, height: r.height },
    fillColor: frame === "photo" ? "#ffffff" : "#000000",
    fillAlpha: r.fillAlpha,
    name: r.name,
    flags: { ...data.flags, [MODULE_ID]: { ...flags, ...r.flags } },
  };
}

/** Swaps an existing photo note to a handout or back, in place. */
export async function swapNoteFrame(drawingDoc) {
  const flags = drawingDoc.flags[MODULE_ID];
  const frame = otherFrame(flags?.type);
  if (!frame) return;
  const r = await reframe(flags, frame, { x: drawingDoc.x, y: drawingDoc.y, ...drawingDoc.shape });
  const update = {
    x: r.x, y: r.y,
    "shape.width": r.width, "shape.height": r.height,
    fillAlpha: r.fillAlpha,
    name: r.name,
  };
  for (const [key, value] of Object.entries(r.flags)) update[`flags.${MODULE_ID}.${key}`] = value;
  await collaborativeUpdate(drawingDoc.id, update, drawingDoc.parent?.id);
}

/**
 * Creates a note of a type, at the view centre unless given a place.
 * @param {boolean} [options.write]  Starts empty, its creator writing on it instead of in the
 *                                   edit dialog (note-writer.js)
 */
export async function createNote(noteType, { x = null, y = null, mediaMode = "audio", write = false, levels = null } = {}) {
  const scene = canvas.scene;
  if (!scene) {
    console.error("Cannot create note: No active scene.");
    return;
  }

  const sceneScale = getEffectiveScale();

  // Audio and video are both "media" notes; the mode is chosen here (two toolbar
  // buttons) and never changes afterwards. A video note is shorter (VHS sprite).
  const isVideo = noteType === "media" && mediaMode === "video";
  const { width, height: typeHeight } = getNoteDimensions(noteType);
  const height = isVideo ? Math.round(width * 0.571) : typeHeight;

  // Final coordinates
  let finalX = x;
  let finalY = y;

  if (finalX === null || finalY === null) {
    const viewCenter = canvas.stage.pivot;

    // Cascade offset: each existing IB note shifts the new one diagonally so notes
    // don't stack. Step size is 15% of the note's own dimensions, capped at 80 world
    // units per step, cycling every 6 notes back to the centre.
    const existingCount = boardNotes().length;
    const cascadeStep = existingCount % 6;
    const stepX = Math.min(Math.round(width * 0.15), 80);
    const stepY = Math.min(Math.round(height * 0.15), 80);

    finalX = viewCenter.x - (width * sceneScale) / 2 + cascadeStep * stepX;
    finalY = viewCenter.y - (height * sceneScale) / 2 + cascadeStep * stepY;
  }

  // Get default text from settings (fallback if missing)
  const defaultText = write || ["handout", "pin", "document", "list"].includes(noteType)
                    ? ""
                    : (game.settings.get(MODULE_ID, `${isVideo ? "video" : noteType}NoteDefaultText`) || "Notes");

  const extraFlags = {};

  // Apply default colors from settings
  if (noteType !== "handout" && noteType !== "pin") {
    if (noteType !== "document" && noteType !== "list") {
      extraFlags.tint = game.settings.get(MODULE_ID, "defaultNoteColor") || "#ffffff";
    }
    extraFlags.textColor = getDefaultInk();
  }

  // Set default font size to 9 for index cards
  if (noteType === "index") {
    extraFlags.fontSize = 9;
  }

  // Set default image for handout notes
  if (noteType === "handout") {
    extraFlags.image = "modules/investigation-board/assets/newhandout.webp";
  }

  // Set default background for document notes
  if (noteType === "document") {
    extraFlags.docBackground = "parchment";
    extraFlags.title = "";
  }

  // List notes: a title, one item per line, and the items ticked off (see list-note.js)
  if (noteType === "list") {
    extraFlags.title = "To Do";
    extraFlags.listStyle = "numbered";
    extraFlags.done = {};
    extraFlags.fontSize = 9;   // same scale as index cards (reference: indexNoteWidth)
  }

  // Media notes: audio = cassette with a pin, video = VHS without a pin (no connections)
  if (noteType === "media") {
    extraFlags.mediaMode = isVideo ? "video" : "audio";
    if (isVideo) {
      extraFlags.image = getRandomVideoImage();
      extraFlags.videoPath = "";
      extraFlags.videoFormat = "crt";
      extraFlags.pinColor = "none";
    } else {
      extraFlags.image = getRandomCassetteImage();
      extraFlags.audioPath = "";
    }
  }

  const createData = buildNoteCreateData({
    x: finalX,
    y: finalY,
    width, height,
    fillColor: "#000000",
    fillAlpha: (noteType === "handout" || noteType === "media" || noteType === "pin") ? 0.001 : 1,
    flags: {
      type: noteType,
      text: defaultText,
      linkedObject: "",
      ...extraFlags
    },
  });
  if (levels) createData.levels = [...levels];
  const created = await collaborativeCreate(createData, { skipAutoOpen: write || noteType === "pin", ibWrite: write });

  // Make sure the select tool is active so the user can immediately move the note
  if (isBoardActive() && game.activeTool !== "select") {
    ui.controls.activate({ control: BOARD_LAYER, tool: "select" });
  }

  return created?.[0];
}

/**
 * Creates a Photo Note from an Actor document.
 * @param {Actor} actor - The Actor document to use
 * @param {boolean} isUnknown - Whether to use "????" as the name
 */
export async function createPhotoNoteFromActor(actor, isUnknown = false, { x: dropX = null, y: dropY = null, frame = null } = {}) {
  const scene = canvas.scene;
  if (!scene) {
    ui.notifications.error("Cannot create note: No active scene.");
    return;
  }

  // Get displayName using the helper function
  let displayName = getActorDisplayName(actor);

  // Override if isUnknown is true
  if (isUnknown) {
    displayName = "???";
  }

  const imagePath = actor.img || "modules/investigation-board/assets/placeholder.webp";
  const extraFlags = {
    image: imagePath,
    textColor: getDefaultInk(),
  };

  const { width: photoW, height } = getNoteDimensions("photo");
  const sceneScale = getEffectiveScale();

  const viewCenter = canvas.stage.pivot;
  const x = (dropX ?? viewCenter.x) - (photoW * sceneScale) / 2;
  const y = (dropY ?? viewCenter.y) - (height * sceneScale) / 2;

  const created = await collaborativeCreate(await applyFrame(buildNoteCreateData({
    x, y,
    width: photoW, height,
    fillColor: "#ffffff",
    fillAlpha: 1,
    flags: {
      type: "photo",
      text: displayName,
      linkedObject: `@UUID[${actor.uuid}]{${displayName}}`,
      ...extraFlags
    },
  }), frame), { skipAutoOpen: true });

}

/**
 * Creates a Photo Note from a Scene document.
 * @param {Scene} targetScene - The Scene document to use
 */
export async function createPhotoNoteFromScene(targetScene, { x: dropX = null, y: dropY = null, frame = null } = {}) {
  const scene = canvas.scene;
  if (!scene) {
    ui.notifications.error("Cannot create note: No active scene.");
    return;
  }

  const { width: photoW, height } = getNoteDimensions("photo");
  const sceneScale = getEffectiveScale();

  const viewCenter = canvas.stage.pivot;
  const x = (dropX ?? viewCenter.x) - (photoW * sceneScale) / 2;
  const y = (dropY ?? viewCenter.y) - (height * sceneScale) / 2;

  const displayName = targetScene.navName || targetScene.name || "Unknown Location";
  const imagePath = targetScene.background?.src || "modules/investigation-board/assets/placeholder.webp";

  const extraFlags = {
    image: imagePath,
    textColor: getDefaultInk()
  };

  const created = await collaborativeCreate(await applyFrame(buildNoteCreateData({
    x, y,
    width: photoW, height,
    fillColor: "#ffffff",
    fillAlpha: 1,
    flags: {
      type: "photo",
      text: displayName,
      linkedObject: `@UUID[${targetScene.uuid}]{${displayName}}`,
      ...extraFlags
    },
  }), frame), { skipAutoOpen: true });

}

/**
 * Creates a Handout Note from a Journal Page.
 * @param {JournalEntryPage} page - The Journal Page document
 */
export async function createHandoutNoteFromPage(page, { x: dropX = null, y: dropY = null, frame = null } = {}) {
  const scene = canvas.scene;
  if (!scene) {
    ui.notifications.error("Cannot create note: No active scene.");
    return;
  }

  const imagePath = page.src || "modules/investigation-board/assets/newhandout.webp";
  const { width, height } = await handoutSize(imagePath);
  const sceneScale = getEffectiveScale();
  const viewCenter = canvas.stage.pivot;
  const x = (dropX ?? viewCenter.x) - (width * sceneScale) / 2;
  const y = (dropY ?? viewCenter.y) - (height * sceneScale) / 2;

  const created = await collaborativeCreate(await applyFrame(buildNoteCreateData({
    x, y,
    width, height,
    fillColor: "#000000",
    fillAlpha: 0.001,
    flags: {
      type: "handout",
      text: "",
      linkedObject: `@UUID[${page.uuid}]{${page.name}}`,
      image: imagePath
    },
  }), frame), { skipAutoOpen: true });

}

/**
 * Creates a Photo Note from a PlaylistSound.
 * @param {PlaylistSound} sound - The sound document
 */
export async function createMediaNoteFromSound(sound, { x: dropX = null, y: dropY = null } = {}) {
  const scene = canvas.scene;
  if (!scene) {
    ui.notifications.error("Cannot create note: No active scene.");
    return;
  }

  const { width: mediaW, height } = getNoteDimensions("media");
  const sceneScale = getEffectiveScale();

  const viewCenter = canvas.stage.pivot;
  const x = (dropX ?? viewCenter.x) - (mediaW * sceneScale) / 2;
  const y = (dropY ?? viewCenter.y) - (height * sceneScale) / 2;

  const created = await collaborativeCreate(buildNoteCreateData({
    x, y,
    width: mediaW, height,
    fillColor: "#000000",
    fillAlpha: 0.001,
    flags: {
      type: "media",
      text: sound.name,
      image: getRandomCassetteImage(),
      audioPath: sound.path,
      linkedObject: `@UUID[${sound.uuid}]{${sound.name}}`
    },
  }), { skipAutoOpen: true });

}

/**
 * Creates an audio or video note playing a media file, centred on the drop point
 * (or the view centre). Used for video journal pages and files dragged from the
 * FilePicker. Case Files registers it like any other media note.
 * @param {string} path               The media file
 * @param {"audio"|"video"} mode
 * @param {object} [options]
 * @param {string} [options.label]    Note text (defaults to the file name)
 * @param {string} [options.linkedObject]
 */
export async function createMediaNoteFromFile(path, mode, { x: dropX = null, y: dropY = null, label = null, linkedObject = "" } = {}) {
  if (!canvas.scene) {
    ui.notifications.error("Cannot create note: No active scene.");
    return;
  }

  const video = mode === "video";
  const { width, height: audioH } = getNoteDimensions("media");
  const height = video ? Math.round(width * 0.571) : audioH;
  const sceneScale = getEffectiveScale();
  const viewCenter = canvas.stage.pivot;
  const name = label || decodeURIComponent(path.split("/").pop().split("?")[0]).replace(/\.[^.]+$/, "");

  const created = await collaborativeCreate(buildNoteCreateData({
    x: (dropX ?? viewCenter.x) - (width * sceneScale) / 2,
    y: (dropY ?? viewCenter.y) - (height * sceneScale) / 2,
    width, height,
    fillColor: "#000000",
    fillAlpha: 0.001,
    flags: {
      type: "media",
      text: name,
      mediaMode: mode,
      image: video ? getRandomVideoImage() : getRandomCassetteImage(),
      [video ? "videoPath" : "audioPath"]: path,
      ...(video ? { pinColor: "none", videoFormat: "crt" } : {}),
      textColor: getDefaultInk(),
      linkedObject,
    },
  }), { skipAutoOpen: true });
  return created?.[0];
}

/**
 * A note from any media file: image → handout, video → video note, audio → audio
 * note. Used by FilePicker drops and the toolbar's "Notes from Files" picker.
 * @returns {Promise|false} false when the file is none of those (nothing is created)
 */
export function createNoteFromFile(src, at = {}) {
  const { VideoHelper, ImageHelper } = foundry.helpers.media;
  // Video before audio: .webm counts as both.
  if (VideoHelper.hasVideoExtension(src)) return createMediaNoteFromFile(src, "video", at);
  if (foundry.audio.AudioHelper.hasAudioExtension(src)) return createMediaNoteFromFile(src, "audio", at);
  if (ImageHelper.hasImageExtension(src)) return createHandoutNoteFromImage(src, at);
  return false;
}

/**
 * Opens a FilePicker: the chosen file becomes a note at the view centre, and files
 * dragged from the open picker onto the board become notes where they're dropped.
 */
export function openNoteFilePicker() {
  const FilePicker = foundry.applications.apps.FilePicker.implementation;
  new FilePicker({
    type: "any",
    callback: path => {
      const made = createNoteFromFile(path);
      if (made === false) ui.notifications.warn("Investigation Board: only image, video and audio files can become notes.");
    },
  }).render(true);
}

/**
 * Creates a Photo Note from an Item document.
 * @param {Item} item - The Item document to use
 */
export async function createPhotoNoteFromItem(item, { x: dropX = null, y: dropY = null, frame = null } = {}) {
  const scene = canvas.scene;
  if (!scene) {
    ui.notifications.error("Cannot create note: No active scene.");
    return;
  }

  const { width: photoW, height } = getNoteDimensions("photo");
  const sceneScale = getEffectiveScale();

  const viewCenter = canvas.stage.pivot;
  const x = (dropX ?? viewCenter.x) - (photoW * sceneScale) / 2;
  const y = (dropY ?? viewCenter.y) - (height * sceneScale) / 2;

  const displayName = item.name || "Unknown Item";
  const imagePath = item.img || "modules/investigation-board/assets/placeholder.webp";

  const extraFlags = {
    image: imagePath,
    textColor: getDefaultInk()
  };

  const created = await collaborativeCreate(await applyFrame(buildNoteCreateData({
    x, y,
    width: photoW, height,
    fillColor: "#ffffff",
    fillAlpha: 1,
    flags: {
      type: "photo",
      text: displayName,
      linkedObject: `@UUID[${item.uuid}]{${displayName}}`,
      ...extraFlags
    },
  }), frame), { skipAutoOpen: true });

}

/**
 * Imports all documents from a folder as notes (Top level only).
 * @param {Folder} folder - The folder to import
 */
export async function importFolderAsNotes(folder) {
  const type = folder.type; // "Actor", "Item", "Scene", "Playlist"
  
  // Get documents from top level only
  let documents = [];
  if (type === "Playlist") {
    // folder.contents contains Playlist documents, we want the sounds
    for (let playlist of folder.contents) {
      documents.push(...playlist.sounds);
    }
  } else {
    documents.push(...folder.contents);
  }

  if (documents.length === 0) {
    ui.notifications.warn(`Investigation Board: No ${type === "Playlist" ? "sounds" : "items"} found in folder "${folder.name}".`);
    return;
  }

  // Application V2 Dialog for confirmation with optional checkbox for lo-fi
  const isPlaylistFolder = type === "Playlist";
  
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `Bulk Import: ${folder.name}` },
    content: `
      <p>Do you want to import all <b>${documents.length}</b> ${isPlaylistFolder ? "sounds" : "items"} from the folder "<b>${folder.name}</b>" as investigation notes?</p>
      ${isPlaylistFolder ? `
        <div class="form-group" style="margin-top: 10px;">
          <label class="checkbox">
            <input type="checkbox" name="applyLoFi" checked> Apply lo-fi sound effects to all
          </label>
        </div>
      ` : ""}
      <p>They will be placed in a grid starting from the center of the screen.</p>
    `,
    classes: ["investigation-board-dialog"],
    buttons: [{
      action: "import",
      label: "Import",
      default: true,
      callback: (event, button, dialog) => {
        const applyLoFi = isPlaylistFolder ? dialog.element.querySelector('input[name="applyLoFi"]')?.checked : false;
        return {
          confirmed: true,
          applyLoFi: applyLoFi
        };
      }
    }, {
      action: "cancel",
      label: "Cancel",
      callback: () => ({ confirmed: false })
    }],
    rejectClose: false,
    modal: true
  });

  if (!result || !result.confirmed) return;
  const applyLoFi = result.applyLoFi;

  const { width: photoW, height: photoH } = getNoteDimensions("photo");
  const { width: mediaW, height: mediaH } = getNoteDimensions("media");
  const sceneScale = getEffectiveScale();

  const viewCenter = canvas.stage.pivot;
  const startX = viewCenter.x - (photoW * sceneScale) / 2;
  const startY = viewCenter.y - (photoH * sceneScale) / 2;

  const cols = Math.ceil(Math.sqrt(documents.length));
  const spacing = 40;

  const createDataArray = [];

  for (let i = 0; i < documents.length; i++) {
    const doc = documents[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    
    let width = photoW;
    let height = photoH;
    if (type === "Playlist") {
      width = mediaW;
      height = mediaH;
    }

    const x = startX + col * (width + spacing);
    const y = startY + row * (height + spacing);

    let noteData = null;
    const defaultInk = getDefaultInk();

    if (type === "Actor") {
      const displayName = getActorDisplayName(doc);
      const imagePath = doc.img || "modules/investigation-board/assets/placeholder.webp";
      noteData = {
        type: "photo",
        text: displayName,
        linkedObject: `@UUID[${doc.uuid}]{${displayName}}`,
        image: imagePath,
        textColor: defaultInk,
        tint: "#ffffff"
      };
    } else if (type === "Item") {
      const displayName = doc.name || "Unknown Item";
      const imagePath = doc.img || "modules/investigation-board/assets/placeholder.webp";
      noteData = {
        type: "photo",
        text: displayName,
        linkedObject: `@UUID[${doc.uuid}]{${displayName}}`,
        image: imagePath,
        textColor: defaultInk,
        tint: "#ffffff"
      };
    } else if (type === "Scene") {
      const displayName = doc.navName || doc.name || "Unknown Location";
      const imagePath = doc.background?.src || "modules/investigation-board/assets/placeholder.webp";
      noteData = {
        type: "photo",
        text: displayName,
        linkedObject: `@UUID[${doc.uuid}]{${displayName}}`,
        image: imagePath,
        textColor: defaultInk,
        tint: "#ffffff"
      };
    } else if (type === "Playlist") { // doc is a PlaylistSound
      noteData = {
        type: "media",
        text: doc.name,
        image: getRandomCassetteImage(),
        audioPath: doc.path,
        linkedObject: `@UUID[${doc.uuid}]{${doc.name}}`,
        audioEffectEnabled: applyLoFi,
        textColor: defaultInk
      };
    }

    if (noteData) {
      createDataArray.push(buildNoteCreateData({
        x, y, width, height,
        fillColor: type === "Playlist" ? "#000000" : "#ffffff",
        fillAlpha: type === "Playlist" ? 0.001 : 1,
        flags: noteData,
      }));
    }
  }

  if (createDataArray.length > 0) {
    await collaborativeCreateMany(createDataArray, { skipAutoOpen: true });
    ui.notifications.info(`Investigation Board: Successfully imported ${createDataArray.length} notes.`);
  }
}

/**
 * Imports all sounds from a Playlist document as notes.
 * @param {Playlist} playlist - The playlist to import
 */
export async function importPlaylistAsNotes(playlist) {
  const documents = playlist.sounds.contents;

  if (documents.length === 0) {
    ui.notifications.warn(`Investigation Board: No sounds found in playlist "${playlist.name}".`);
    return;
  }

  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `Bulk Import: ${playlist.name}` },
    content: `
      <p>Do you want to import all <b>${documents.length}</b> sounds from the playlist "<b>${playlist.name}</b>" as investigation notes?</p>
      <div class="form-group" style="margin-top: 10px;">
        <label class="checkbox">
          <input type="checkbox" name="applyLoFi" checked> Apply lo-fi sound effects to all
        </label>
      </div>
      <p>They will be placed in a grid starting from the center of the screen.</p>
    `,
    classes: ["investigation-board-dialog"],
    buttons: [{
      action: "import",
      label: "Import",
      default: true,
      callback: (event, button, dialog) => {
        return {
          confirmed: true,
          applyLoFi: dialog.element.querySelector('input[name="applyLoFi"]')?.checked
        };
      }
    }, {
      action: "cancel",
      label: "Cancel",
      callback: () => ({ confirmed: false })
    }],
    rejectClose: false,
    modal: true
  });

  if (!result || !result.confirmed) return;
  const applyLoFi = result.applyLoFi;

  const { width: mediaW, height: mediaH } = getNoteDimensions("media");
  const sceneScale = getEffectiveScale();

  const viewCenter = canvas.stage.pivot;
  const startX = viewCenter.x - (mediaW * sceneScale) / 2;
  const startY = viewCenter.y - (mediaH * sceneScale) / 2;

  const cols = Math.ceil(Math.sqrt(documents.length));
  const spacing = 40;

  const createDataArray = [];
  const defaultInk = getDefaultInk();

  for (let i = 0; i < documents.length; i++) {
    const doc = documents[i];
    const col = i % cols;
    const row = Math.floor(i / cols);

    const x = startX + col * (mediaW + spacing);
    const y = startY + row * (mediaH + spacing);

    createDataArray.push(buildNoteCreateData({
      x, y,
      width: mediaW, height: mediaH,
      fillColor: "#000000",
      fillAlpha: 0.001,
      flags: {
        type: "media",
        text: doc.name,
        image: getRandomCassetteImage(),
        audioPath: doc.path,
        linkedObject: `@UUID[${doc.uuid}]{${doc.name}}`,
        audioEffectEnabled: applyLoFi,
        textColor: defaultInk
      },
    }));
  }

  if (createDataArray.length > 0) {
    await collaborativeCreateMany(createDataArray, { skipAutoOpen: true });
    ui.notifications.info(`Investigation Board: Successfully imported ${createDataArray.length} notes.`);
  }
}

/**
 * Creates a Handout Note from a raw image path (e.g. uploaded from clipboard or drag-drop).
 * @param {string} imagePath - The path to the uploaded image
 * @param {object} [options]
 * @param {number|null} [options.x] - Canvas world X to center the note on. Defaults to viewport center.
 * @param {number|null} [options.y] - Canvas world Y to center the note on. Defaults to viewport center.
 */
export async function createHandoutNoteFromImage(imagePath, { x: dropX = null, y: dropY = null } = {}) {
  const scene = canvas.scene;
  if (!scene) {
    ui.notifications.error("Cannot create note: No active scene.");
    return;
  }

  const { width: handoutW, height: handoutH } = getNoteDimensions("handout");
  const sceneScale = getEffectiveScale();

  // Attempt to get natural dimensions for better initial sizing
  let finalWidth = handoutW;
  let finalHeight = handoutH;
  try {
    const texture = await PIXI.Assets.load(imagePath);
    if (texture) {
      finalWidth = texture.width;
      finalHeight = texture.height;

      // Apply 500px height cap
      if (finalHeight > 500) {
        const scale = 500 / finalHeight;
        finalWidth = Math.round(finalWidth * scale);
        finalHeight = 500;
      }
      // Apply 500px width cap
      if (finalWidth > 500) {
        const scale = 500 / finalWidth;
        finalHeight = Math.round(finalHeight * scale);
        finalWidth = 500;
      }
    }
  } catch (err) {
    console.error("Investigation Board: Failed to get image dimensions for handout", err);
  }

  // Center the note on the drop point, or fall back to viewport center
  let x, y;
  if (dropX !== null && dropY !== null) {
    x = dropX - (finalWidth * sceneScale) / 2;
    y = dropY - (finalHeight * sceneScale) / 2;
  } else {
    const viewCenter = canvas.stage.pivot;
    x = viewCenter.x - (finalWidth * sceneScale) / 2;
    y = viewCenter.y - (finalHeight * sceneScale) / 2;
  }

  const created = await collaborativeCreate(buildNoteCreateData({
    x, y,
    width: finalWidth, height: finalHeight,
    fillColor: "#000000",
    fillAlpha: 0.001,
    flags: {
      type: "handout",
      text: "",
      linkedObject: "",
      image: imagePath
    },
  }), { skipAutoOpen: true });

}

/**
 * Creates an Index Card note from a text-type Journal Page.
 * Strips HTML and prefixes the page title. Opens the edit dialog so the user
 * can trim/adjust the text before saving.
 * @param {JournalEntryPage} page
 */
export async function createTextIndexFromPage(page, { x: dropX = null, y: dropY = null } = {}) {
  const scene = canvas.scene;
  if (!scene) { ui.notifications.error("Cannot create note: No active scene."); return; }

  const body = stripHtml(readableHtml(page.text?.content));
  const text = page.name ? `${page.name}\n\n${body}` : body;

  const { width: indexW, height: indexH } = getNoteDimensions("index");
  const sceneScale = getEffectiveScale();
  const viewCenter = canvas.stage.pivot;

  const created = await collaborativeCreate(buildNoteCreateData({
    x: (dropX ?? viewCenter.x) - (indexW * sceneScale) / 2,
    y: (dropY ?? viewCenter.y) - (indexH * sceneScale) / 2,
    width: indexW, height: indexH,
    fillColor: "#ffffff",
    fillAlpha: 1,
    flags: {
      type: "index",
      text,
      fontSize: 9,
      tint: game.settings.get(MODULE_ID, "defaultNoteColor") || "#ffffff",
      textColor: getDefaultInk(),
      linkedObject: `@UUID[${page.uuid}]{${page.name}}`,
    },
  }));

}

/**
 * Creates a Document Note from a text-type Journal Page.
 * Title comes from the page name; body preserves bold/italic/alignment as PIXI.HTMLText markup.
 * If the text is too long for one page, multiple notes are created in a horizontal row.
 * @param {JournalEntryPage} page
 * @param {"parchment"|"oldpaper"|"whitepaper"} [background]
 */
export async function createDocNoteFromPage(page, background = "parchment") {
  const scene = canvas.scene;
  if (!scene) { ui.notifications.error("Cannot create note: No active scene."); return; }

  const body = cleanDocHtml(page.text?.content || "");
  const sceneScale = getEffectiveScale();
  const viewCenter = canvas.stage.pivot;
  const { width: docW, height: docH } = getNoteDimensions("document");
  const fontSize = 14;
  const titleStr = page.name || "";
  const textColor = getDefaultInk();
  // Notes created here don't set a per-note font override, so they render with
  // whatever the global default is — the pages are measured in that font.
  const font = game.settings.get(MODULE_ID, "font");

  const pageTexts = await paginateDocHtml(body, { width: docW, height: docH, fontSize, font, title: titleStr });

  if (pageTexts.length <= 1) {
    // Single page — original behaviour, opens edit dialog
    const created = await collaborativeCreate(buildNoteCreateData({
      x: viewCenter.x - (docW * sceneScale) / 2,
      y: viewCenter.y - (docH * sceneScale) / 2,
      width: docW, height: docH,
      fillColor: "#000000",
      fillAlpha: 1,
      flags: {
        type: "document",
        title: titleStr,
        text: body,
        docBackground: background,
        textColor,
        fontSize,
        linkedObject: `@UUID[${page.uuid}]{${page.name}}`,
      },
    }), { skipAutoOpen: false });

    return;
  }

  // Multiple pages — lay them out in a horizontal row centred on the viewport. The row stays
  // on the canvas, its pages overlapping if they must: core stops notes at the canvas edge,
  // which would stack the last pages exactly on top of each other.
  const room = Math.max(0, canvas.dimensions.width - docW);
  const step = Math.min(docW + 40, room / (pageTexts.length - 1));
  const rowWidth = step * (pageTexts.length - 1);
  const startX = Math.clamp(viewCenter.x - (rowWidth + docW) / 2, 0, room - rowWidth);
  const startY = viewCenter.y - (docH * sceneScale) / 2;

  // Only the first page shows the title; the name tells the pages apart in the edit window
  // and the sidebar, and `page` keeps the number when a page is renamed.
  const createDataArray = pageTexts.map((pageText, idx) => buildNoteCreateData({
    name: `${titleStr} ${idx + 1}/${pageTexts.length}`.trim(),
    x: startX + idx * step,
    y: startY,
    width: docW, height: docH,
    fillColor: "#000000",
    fillAlpha: 1,
    flags: {
      type: "document",
      title: idx === 0 ? titleStr : "",
      page: `${idx + 1}/${pageTexts.length}`,
      text: pageText,
      docBackground: background,
      textColor,
      fontSize,
      linkedObject: `@UUID[${page.uuid}]{${page.name}}`,
    },
  }));

  await collaborativeCreateMany(createDataArray, { skipAutoOpen: true });
  ui.notifications.info(
    `Investigation Board: Created ${pageTexts.length} document pages from "${page.name}".`
  );
}



/**
 * Text shown on an index card made from a Case Files text page: the GM-chosen label
 * (never the source page name) followed by the live body.
 * @param {{label?: string, text?: string}} entry
 */
export function composeEntryText(entry) {
  return entry.label ? `${entry.label}

${entry.text ?? ""}` : (entry.text ?? "");
}

/**
 * Creates a note from a Case Files entry. The note stores the image path / snapshot
 * text plus `revealId`, and starts hidden unless the entry is revealed. The active GM
 * client keeps these notes in sync when the source changes (see case-files.js).
 * @param {object} entry - An entry from the caseFiles setting
 * @param {{x?: number, y?: number}} [at] - World-space drop point (defaults to view centre)
 */
export async function createNoteFromEntry(entry, { x: dropX = null, y: dropY = null, frame = null } = {}) {
  if (!canvas.scene) {
    ui.notifications.error("Cannot create note: No active scene.");
    return;
  }

  const sceneScale = getEffectiveScale();
  const centre = canvas.stage.pivot;
  const place = (w, h) => ({
    x: (dropX ?? centre.x) - (w * sceneScale) / 2,
    y: (dropY ?? centre.y) - (h * sceneScale) / 2,
  });
  const ink = getDefaultInk();
  let data;

  if (entry.kind === "image") {
    const { width, height } = await handoutSize(entry.image);
    data = buildNoteCreateData({
      ...place(width, height), width, height,
      fillColor: "#000000", fillAlpha: 0.001,
      flags: { type: "handout", text: "", linkedObject: "", image: entry.image, revealId: entry.id, revealSource: entry.sourceUuid ?? null },
    });
  } else if (entry.kind === "text") {
    const { width, height } = getNoteDimensions("index");
    data = buildNoteCreateData({
      ...place(width, height), width, height,
      fillColor: "#ffffff", fillAlpha: 1,
      flags: {
        type: "index",
        text: composeEntryText(entry),
        fontSize: 9,
        tint: game.settings.get(MODULE_ID, "defaultNoteColor") || "#ffffff",
        textColor: ink,
        linkedObject: "",
        revealId: entry.id, revealSource: entry.sourceUuid ?? null,
      },
    });
  } else if (["actor", "item", "scene"].includes(entry.kind)) {
    const { width, height } = getNoteDimensions("photo");
    data = buildNoteCreateData({
      ...place(width, height), width, height,
      fillColor: "#ffffff", fillAlpha: 1,
      flags: {
        type: "photo",
        text: entry.unnamed ? "???" : entry.label, // partially discovered actor: face only
        image: entry.image || "modules/investigation-board/assets/placeholder.webp",
        textColor: ink,
        linkedObject: "",
        revealId: entry.id, revealSource: entry.sourceUuid ?? null,
      },
    });
  } else if (entry.kind === "audio" || entry.kind === "video") {
    const video = entry.kind === "video";
    const src = entry.src ?? fromUuidSync(entry.sourceUuid, { strict: false })?.path;
    if (!src) return ui.notifications.warn("Investigation Board: this clue has no media file.");
    const { width } = getNoteDimensions("media");
    const height = Math.round(width * (video ? 0.571 : 0.74));
    data = buildNoteCreateData({
      ...place(width, height), width, height,
      fillColor: "#000000", fillAlpha: 0.001,
      flags: {
        type: "media",
        text: entry.label,
        image: video ? getRandomVideoImage() : getRandomCassetteImage(),
        mediaMode: entry.kind,
        [video ? "videoPath" : "audioPath"]: src,
        ...(video ? { pinColor: "none", videoFormat: "crt" } : {}),
        linkedObject: "",
        revealId: entry.id, revealSource: entry.sourceUuid ?? null,
      },
    });
  }
  if (!data) return;

  data = await applyFrame(data, frame);
  data.hidden = !entry.revealed;
  const created = await collaborativeCreate(data, { skipAutoOpen: true });
  return created?.[0];
}
