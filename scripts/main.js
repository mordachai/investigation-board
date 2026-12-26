import { MODULE_ID, SOCKET_NAME, MODULE_FONTS } from "./config.js";
import { registerBoardLayer } from "./canvas/board-layer.js";
import { isBoardActive, boardNotes, getBoardLayer } from "./canvas/board.js";
import { registerNoteWriter } from "./canvas/note-writer.js";
import { registerSettings } from "./settings.js";
import { CustomDrawing } from "./canvas/custom-drawing.js";
import { CustomDrawingSheet } from "./apps/drawing-sheet.js";
import {
  requestGlobalRedraw,
  cleanupConnectionLines,
  resetPinConnectionState,
  clearConnectionNumbers,
  clearConnectionPreview,
  isInConnectionMode,
  bindGlobalConnectionInteractions,
  isInAnchorOrRewireDrag,
  cancelAnchorOrRewireDrag
} from "./canvas/connection-manager.js";
import { initSocket, socket, collaborativeUpdate } from "./utils/socket-handler.js";
import { CASE_ENTRY_DRAG } from "./apps/case-files.js";
import { registerCaseHooks, reconcileCaseFiles, getEntry, findEntryBySource, attachNotes } from "./utils/case-files.js";
import { registerJournalClues } from "./utils/journal-clues.js";
import { registerAdventureHooks } from "./utils/adventure.js";
import { registerRevelation } from "./canvas/revelation-layer.js";
import { registerMapsHooks, MAP_REGION_DRAG, MAP_SCENE_DRAG } from "./apps/case-maps.js";
import { registerTips } from "./utils/tips.js";
import { registerApi } from "./api.js";
import { getActorDisplayName, getDefaultInk } from "./utils/helpers.js";
import {
  createPhotoNoteFromActor,
  createPhotoNoteFromScene,
  createPhotoNoteFromItem,
  createHandoutNoteFromPage,
  createTextIndexFromPage,
  createDocNoteFromPage,
  createMediaNoteFromSound,
  createMediaNoteFromFile,
  createNoteFromFile,
  createHandoutNoteFromImage,
  createNoteFromEntry,
  importFolderAsNotes,
  importPlaylistAsNotes,
  noteName
} from "./utils/creation-utils.js";

// v13 namespaced imports
const DocumentSheetConfig = foundry.applications.apps.DocumentSheetConfig;
const DrawingDocument = foundry.documents.DrawingDocument;
const FilePicker = foundry.applications.apps.FilePicker.implementation;

/**
 * Robust helper to find a page and its journal from the context menu element
 */
function _getJournalPageFromLi(li) {
  const el = li instanceof HTMLElement ? li : li[0];
  if (!el) return null;

  // Try every possible ID attribute used in Foundry lists
  const pageId = el.dataset?.pageId || 
                 el.dataset?.documentId || 
                 el.dataset?.entryId || 
                 el.dataset?.id ||
                 el.getAttribute?.("data-page-id") ||
                 el.getAttribute?.("data-document-id") ||
                 el.getAttribute?.("data-id");
                 
  if (!pageId) return null;

  // Search through all journal entries for this page - most reliable way
  const journal = game.journal.find(j => j.pages.has(pageId));
  if (!journal) return null;

  return journal.pages.get(pageId);
}

/**
 * Robust helper to find a playlist sound from the context menu element
 */
function _getPlaylistSoundFromLi(li) {
  const el = li instanceof HTMLElement ? li : li[0];
  if (!el) return null;

  // Try various ID attributes used in v13
  const soundId = el.dataset.soundId || el.dataset.documentId || el.dataset.entryId || el.getAttribute("data-sound-id");
  
  if (!soundId) return null;

  // Search through all playlists to find the sound with this ID
  for (let playlist of game.playlists) {
    const sound = playlist.sounds.get(soundId);
    if (sound) return sound;
  }
  
  return null;
}

// Creates a note at the drop point from a dragged sidebar document. Alt+drop puts the
// picture in the other frame: actors/items/scenes as handouts, image pages as photos.
async function _createNoteFromDrop(data, event) {
  const doc = await fromUuid(data.uuid);
  if (!doc) return;
  const at = { x: data.x, y: data.y, frame: event?.altKey ? "other" : null };

  switch (doc.documentName) {
    case "Actor": return createPhotoNoteFromActor(doc, false, at);
    case "Item": return createPhotoNoteFromItem(doc, at);
    case "Scene": return createPhotoNoteFromScene(doc, at);
    case "JournalEntry": {
      const page = doc.pages.contents.find(p => p.type === "image") ?? doc.pages.contents.find(p => p.type === "text");
      if (!page) return ui.notifications.warn("Investigation Board: this journal has no image or text page.");
      return _createNoteFromPage(page, at);
    }
    case "JournalEntryPage": return _createNoteFromPage(doc, at);
    case "PlaylistSound": return createMediaNoteFromSound(doc, at);
  }
  // Nothing to make from it (the drop was still consumed, so say so).
  ui.notifications.warn(`Investigation Board: a ${doc.documentName} can't become a note.`);
}

async function _createNoteFromPage(page, at) {
  if (page.type === "image") return createHandoutNoteFromPage(page, at);
  if (page.type === "text") return createTextIndexFromPage(page, at);
  if (page.type === "video") {
    // The video player is a plain <video>: a YouTube page has no file to play.
    if (!page.src || !foundry.helpers.media.VideoHelper.hasVideoExtension(page.src)) {
      return ui.notifications.warn("Investigation Board: only video files can become video notes, not YouTube links.");
    }
    return createMediaNoteFromFile(page.src, "video", {
      ...at, label: page.name, linkedObject: `@UUID[${page.uuid}]{${page.name}}`,
    });
  }
  ui.notifications.warn("Investigation Board: only image, text and video pages can become notes.");
}


// Actor dropped onto a photo note: confirm, then take over its photo, name and link.
// A note showing "???" stays "???" — dropping an actor only puts a face to it.
async function _replacePhotoNoteWithActor(note, actor) {
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: "Replace Photo Note" },
    content: "<p>Replace this note's photo and name with the dropped actor?</p>",
    classes: ["investigation-board-dialog"],
    rejectClose: false,
  });
  if (!ok) return;

  const flags = note.flags[MODULE_ID];
  // Also "???" while the actor is only partially discovered in Case Files.
  const unknown = flags.text === "???" || !!findEntryBySource(actor.uuid)?.unnamed;
  const name = unknown ? "???" : getActorDisplayName(actor);
  await collaborativeUpdate(note.id, {
    [`flags.${MODULE_ID}.image`]: actor.img || flags.image,
    [`flags.${MODULE_ID}.text`]: name,
    [`flags.${MODULE_ID}.linkedObject`]: `@UUID[${actor.uuid}]{${name}}`,
    // The note now stands for this actor (and its Case Files entry), not the one it came from.
    [`flags.${MODULE_ID}.revealId`]: null,
    [`flags.${MODULE_ID}.revealSource`]: null,
  });
}

// The note under a world point, if any.
function _noteAt(x, y) {
  return boardNotes().find(d => {
    const b = d.bounds;
    return (x >= b.x) && (x <= b.x + b.width) && (y >= b.y) && (y <= b.y + b.height);
  }) ?? null;
}

// Hook to handle dragging objects onto notes directly
Hooks.on("dropCanvasData", (canvas, data, event) => {
  // A row dragged out of Case Files → note at the drop point (hidden unless revealed).
  // Alt+drop: the other frame (image → photo, actor/item/scene → handout).
  // Onto an existing note (not a pin): that note joins the entry instead.
  if (data.type === CASE_ENTRY_DRAG) {
    const entry = game.user.isGM && getEntry(data.entryId);
    const target = entry && _noteAt(data.x, data.y);
    if (target && target.document.flags[MODULE_ID]?.type !== "pin") {
      attachNotes(entry.id, [target.document]).then(done => {
        if (done) ui.notifications.info(`Investigation Board: note joined "${entry.label}" in Case Files.`);
      }).catch(err => {
        console.error("Investigation Board: could not join the note", err);
        ui.notifications.warn("Investigation Board: could not join that note to the entry.");
      });
      return false;
    }
    if (entry) {
      createNoteFromEntry(entry, { x: data.x, y: data.y, frame: event?.altKey ? "other" : null }).catch(err => {
        console.error("Investigation Board: drop failed", err);
        ui.notifications.warn("Investigation Board: could not create a note from that entry.");
      });
    }
    return false;
  }

  // A Maps region row is meant for journals (reveal control); on the canvas it does nothing.
  if ([MAP_REGION_DRAG, MAP_SCENE_DRAG].includes(data.type)) return false;

  if (!isBoardActive()) return true;

  // A file from the FilePicker: a note instead of core's Tile (anything else: core's).
  if (data.type === "Tile" && data.fromFilePicker && data.texture?.src) {
    // core labels any FilePicker file a "Tile", images or not
    const made = createNoteFromFile(data.texture.src, { x: data.x, y: data.y });
    if (made === false) return true;
    made.catch(err => {
      console.error("Investigation Board: drop failed", err);
      ui.notifications.warn("Investigation Board: could not create a note from that file.");
    });
    return false;
  }

  if (!data.uuid) return true;
  console.debug("Investigation Board | drop", data.type, data.uuid);

  // Find if we dropped on a note
  const result = _noteAt(data.x, data.y);

  if (!result) {
    // Dropped on empty canvas: create a note from the dragged document
    _createNoteFromDrop(data, event).catch(err => {
      console.error("Investigation Board: drop failed", err);
      ui.notifications.warn("Investigation Board: could not create a note from that drop.");
    });
    return false;
  }

  if (result) {
    (async () => {
      const doc = await fromUuid(data.uuid);

      // Actor dropped on a photo note → offer to replace its photo and name.
      const noteFlags = result.document.flags[MODULE_ID];
      if (doc?.documentName === "Actor" && noteFlags?.type === "photo") {
        return _replacePhotoNoteWithActor(result.document, doc);
      }

      const link = doc ? `@UUID[${doc.uuid}]{${doc.name}}` : `@UUID[${data.uuid}]`;
      
      const update = { [`flags.${MODULE_ID}.linkedObject`]: link };
      // Linked to a possible clue now: it follows that document's Case Files entry, not
      // the one it was made from. (A link to anything else leaves its entry alone.)
      const clueDoc = ["Actor", "Item", "Scene", "PlaylistSound"].includes(doc?.documentName)
        || (doc?.documentName === "JournalEntryPage" && ["image", "text"].includes(doc.type));
      if (clueDoc) {
        update[`flags.${MODULE_ID}.revealId`] = null;
        update[`flags.${MODULE_ID}.revealSource`] = null;
      }
      await collaborativeUpdate(result.document.id, update);
      ui.notifications.info(`Linked ${doc?.name || "object"} to note.`);
    })();
    return false; // Prevent default drop behavior
  }
  return true;
});

Hooks.once("init", () => {
  // Notes get their own canvas layer and toolbar group (canvas/board-layer.js).
  registerBoardLayer();

  // Core only lets users with TOKEN_CREATE drag Actors out of the sidebar. While the
  // Investigation Board is active, anyone may drag them to make a note.
  const ActorDir = foundry.applications.sidebar.tabs.ActorDirectory;
  const originalCanDragStart = ActorDir.prototype._canDragStart;
  ActorDir.prototype._canDragStart = function (selector) {
    if (isBoardActive()) return true;
    return originalCanDragStart.call(this, selector);
  };

  // Kick off font downloads immediately — the earlier they start, the less
  // likely canvasReady fires before they arrive.
  MODULE_FONTS.forEach(f => document.fonts.load(`1em "${f}"`).catch(() => {}));

  registerSettings();
  registerCaseHooks();
  registerJournalClues();
  registerNoteWriter();   // writing directly on a note
  registerTips();         // delayed, above-the-element tooltips (data-ib-tip)
  registerRevelation();   // revelation maps: veil, illustrations, what players can see
  registerMapsHooks();    // Case Files Scenes / Alternate Realities tabs live refresh
  registerAdventureHooks(); // Case Files + alternate maps travel inside Adventure compendiums
  registerApi(); // investigationBoard.* / game.modules.get("investigation-board").api
  CONFIG.Drawing.objectClass = CustomDrawing;

  DocumentSheetConfig.registerSheet(DrawingDocument, "investigation-board", CustomDrawingSheet, {
    label: "Note Drawing Sheet",
    types: ["base"],
    makeDefault: false,
  });

  // Configurable keybinding to cancel an in-progress yarn connection.
  // Returns false when not in connection mode so Foundry's default Escape behaviour
  // (close dialogs, deselect tokens, etc.) still fires normally.
  game.keybindings.register(MODULE_ID, "cancelConnection", {
    name: "Cancel Connection",
    hint: "Cancel the in-progress yarn connection.",
    editable: [{ key: "Escape" }],
    onDown: () => {
      if (isInConnectionMode()) {
        resetPinConnectionState();
        return true; // consume the event
      }
      if (isInAnchorOrRewireDrag()) {
        cancelAnchorOrRewireDrag();
        return true; // consume the event
      }
      return false; // let Foundry handle Escape normally
    }
  });

});

// Hook to initialize socket for collaborative editing
Hooks.once("ready", async () => {
  // Force-load module fonts so PIXI.Text can use them before the canvas renders.
  // CSS @font-face fonts load asynchronously — without this, PIXI falls back to
  // a system font if it tries to render text before the font download completes.
  await Promise.all(MODULE_FONTS.map(f => document.fonts.load(`16px "${f}"`).catch(() => {})));

  initSocket();

  // defaultInkColor is client-scoped and only follows a theme change on clients that were
  // online then; a stale one (e.g. Sci-Fi's white ink on Classic) is reset to the theme's.
  const ink = getDefaultInk();
  if (game.settings.get(MODULE_ID, "defaultInkColor") !== ink) {
    game.settings.set(MODULE_ID, "defaultInkColor", ink).catch(() => {});
  }

  // Migrate legacy pinColor setting — old system stored colour names ("red",
  // "blue", "yellow", "green") that were used to build filenames at render time.
  // The new system only uses "random" / "none"; anything else becomes "random".
  // Per-note pinColor flags store bare filenames ("redPin.webp") and are already
  // compatible with the new resolvePinImage() helper — no note-level migration needed.
  if (game.user.isGM) {
    const pinColorSetting = game.settings.get(MODULE_ID, "pinColor");
    if (!["random", "none"].includes(pinColorSetting)) {
      await game.settings.set(MODULE_ID, "pinColor", "random");
    }
  }

  // Catch up on source edits made while no GM was online (Case Files entries stay hot).
  reconcileCaseFiles().catch(err => console.error("Investigation Board: case files reconcile failed", err));

  // Paste Listener for Handout Notes
  document.addEventListener("paste", async (e) => {
    if (!isBoardActive()) return;

    // Ignore if focus is on an input element
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.isContentEditable) {
      return;
    }

    if (!e.clipboardData) return;
    const items = e.clipboardData.items;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.indexOf("image") !== -1) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) continue;

        ui.notifications.info("Investigation Board: Processing clipboard image...");
        try {
          const path = await _uploadImageHandout(file, "pasted");
          if (path) {
            await createHandoutNoteFromImage(path);
            ui.notifications.info("Investigation Board: Created handout from clipboard.");
          }
        } catch (err) {
          console.error("Investigation Board: Paste failed", err);
          ui.notifications.warn("Investigation Board: Failed to upload pasted image. Check console for details.");
        }

        // Only handle the first image
        return;
      }
    }
  });

  // Drag-and-drop image listener — creates a handout note at the drop position.
  // Handles file drops (WhatsApp, Google Images, desktop) and URL-only drops (Discord web).
  // Attached to document (like the paste listener) so it works regardless of canvas init timing.
  document.addEventListener("dragover", (e) => {
    if (!isBoardActive()) return;
    if (e.target?.id !== "board") return; // only intercept drags over the game canvas

    const hasImageFile = [...e.dataTransfer.items].some(i => i.kind === "file" && i.type.startsWith("image/"));
    const hasUriList = e.dataTransfer.types.includes("text/uri-list");
    if (hasImageFile || hasUriList) e.preventDefault();
  });

  document.addEventListener("drop", async (e) => {
    if (!isBoardActive()) return;
    if (e.target?.id !== "board") return; // only intercept drags over the game canvas
    // A FilePicker file is handled by dropCanvasData; a browser may also attach its
    // thumbnail as a URL, which would upload a second copy here.
    if (e.dataTransfer.getData("text/plain").includes('"fromFilePicker":true')) return;

    // Convert screen coordinates to canvas world coordinates
    const boardEl = e.target;
    const rect = boardEl.getBoundingClientRect();
    const worldPos = canvas.stage.toLocal(new PIXI.Point(e.clientX - rect.left, e.clientY - rect.top));

    // Priority 1: actual image file(s) in the drop (WhatsApp, Google Images, desktop)
    const imageFiles = [...e.dataTransfer.files].filter(f => f.type.startsWith("image/"));
    if (imageFiles.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      ui.notifications.info("Investigation Board: Processing dropped image...");
      try {
        const path = await _uploadImageHandout(imageFiles[0], "dropped");
        if (path) await createHandoutNoteFromImage(path, { x: worldPos.x, y: worldPos.y });
      } catch (err) {
        console.error("Investigation Board: Drop failed", err);
        ui.notifications.warn("Investigation Board: Failed to upload dropped image. Check console for details.");
      }
      return;
    }

    // Priority 2: URL-only drop (Discord web, links from browser tabs)
    const uriList = e.dataTransfer.getData("text/uri-list");
    if (!uriList) return;

    const url = uriList.split("\n").map(u => u.trim()).find(u => u && !u.startsWith("#"));
    if (!url) return;

    // Only treat it as an image if the URL path ends with a known image extension
    const imageExtPattern = /\.(png|jpe?g|gif|webp|avif|svg|bmp|tiff?)(\?.*)?$/i;
    if (!imageExtPattern.test(url)) return;

    e.preventDefault();
    e.stopPropagation();
    ui.notifications.info("Investigation Board: Fetching dropped image URL...");
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const ext = (blob.type.split("/")[1] || "png").replace("jpeg", "jpg");
      const file = new File([blob], `dropped.${ext}`, { type: blob.type });
      const path = await _uploadImageHandout(file, "dropped");
      if (path) await createHandoutNoteFromImage(path, { x: worldPos.x, y: worldPos.y });
    } catch (err) {
      console.error("Investigation Board: Could not fetch image URL", err);
      ui.notifications.warn("Investigation Board: Couldn't download that image — try right-clicking it → Copy Image, then paste (Ctrl+V) instead.");
    }
  });
});

const _ensuredFolders = new Map();
/**
 * Creates modules/<id>/storage/<sub> on the server if missing. Errors (e.g. "already
 * exists") are ignored; the upload right after reports any real problem.
 */
function _ensureStorageFolder(sub) {
  if (!_ensuredFolders.has(sub)) {
    const base = `modules/${MODULE_ID}/storage`;
    _ensuredFolders.set(sub, (async () => {
      for (const dir of [base, `${base}/${sub}`]) {
        try { await FilePicker.createDirectory("data", dir, { notify: false }); } catch { /* exists */ }
      }
    })());
  }
  return _ensuredFolders.get(sub);
}

/**
 * Uploads an image File to modules/investigation-board/storage/ib-handouts/ and returns the server path.
 * @param {File} file
 * @param {string} [prefix] - Filename prefix, e.g. "pasted" or "dropped"
 * @returns {Promise<string|null>}
 */
async function _uploadImageHandout(file, prefix = "handout") {
  const timestamp = Date.now();
  const uniqueId = foundry.utils.randomID();
  let ext = "png";
  if (file.name && file.name.includes(".")) {
    ext = file.name.split(".").pop();
  } else if (file.type) {
    ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
  }
  const newFileName = `${prefix}_handout_${timestamp}_${uniqueId}.${ext}`;
  const renamedFile = new File([file], newFileName, { type: file.type });
  // uploadPersistent stores under modules/investigation-board/storage/ib-handouts via
  // whatever storage source/bucket is actually active (Forge, S3, local) instead of a
  // hardcoded "data" source write to the world-root assets/ folder.
  // Foundry's upload doesn't create missing folders, so make sure they exist first.
  await _ensureStorageFolder("ib-handouts");
  const response = await FilePicker.uploadPersistent(MODULE_ID, "ib-handouts", renamedFile, {}, { notify: false });
  return response.path || null;
}

// Hook to intercept drawing creation to handle Copy/Paste logic
Hooks.on("preCreateDrawing", (drawing, data, options, userId) => {
  // Only affect Investigation Board notes
  if (!drawing.flags[MODULE_ID]) return;

  // If the creation does NOT have an ID (meaning it's a new unique creation, like Paste or New Tool)
  // AND it does NOT have our tool's signature flag...
  // Then it must be a manual Paste or Duplicate operation.
  if (!data._id && !options.ibCreation) {
    // 1. Clear connections so the new note doesn't point to old targets
    drawing.updateSource({ [`flags.${MODULE_ID}.connections`]: [] });

    // 2. Suppress the auto-open sheet behavior
    options.skipAutoOpen = true;
  }
});


/**
 * Open a note's edit dialog next to the note: on its right, else on its left, between
 * the toolbar and the sidebar so neither gets covered.
 * @param {DrawingDocument} drawing
 */
async function _openSheetBeside(drawing) {
  const gap = 20;
  const { x, y, shape } = drawing;
  const a = canvas.clientCoordinatesFromCanvas({ x, y });
  const b = canvas.clientCoordinatesFromCanvas({ x: x + shape.width, y: y + shape.height });
  const min = (document.querySelector("#scene-controls")?.getBoundingClientRect().right ?? 0) + 10;
  const end = document.querySelector("#sidebar")?.getBoundingClientRect().left || window.innerWidth;
  const place = (width, height) => {
    const max = end - width - 10;
    let left = b.x + gap;
    if (left > max && a.x - gap - width >= min) left = a.x - gap - width;
    return {
      left: Math.max(min, Math.min(left, max)),
      top: Math.max(10, Math.min(a.y, window.innerHeight - height - 10)),
    };
  };
  const { sheet } = drawing;
  await sheet.render(true, { position: place(480, 520) });
  // Its real size is known once it's drawn
  if (sheet.element) sheet.setPosition(place(sheet.element.offsetWidth, sheet.element.offsetHeight));
}

// Opens the edit dialog for whoever created the note
Hooks.on("createDrawing", (drawing, options, userId) => {
  // Check if this is an investigation board note
  const noteData = drawing.flags[MODULE_ID];
  if (!noteData) return;

  // Determine who should see the sheet: either the direct userId or the original requester via socket
  const requesterId = options.ibRequestingUser || userId;

  // If this is the user who created the note, open the edit dialog
  if (requesterId === game.user.id && !options.skipAutoOpen) {
    setTimeout(() => {
      if (getBoardLayer()?.get(drawing.id)) _openSheetBeside(drawing);
      else drawing.sheet.render(true);
    }, 250);
  }

  // Pins and yarn once the new note is drawn
  setTimeout(() => requestGlobalRedraw(), 300);
});

// Hook to intercept drawing updates and route through socket if user lacks permission
Hooks.on("preUpdateDrawing", (drawing, changes, options, userId) => {
  // Only intercept if this is the current user's action
  if (userId !== game.user.id) return true;

  // Check if this is an investigation board note
  const noteData = drawing.flags?.[MODULE_ID];
  if (!noteData?.type) return true;

  // The name follows the text, whoever changes it
  const newFlags = changes.flags?.[MODULE_ID];
  if ((newFlags?.text !== undefined || newFlags?.handoutText !== undefined) && changes.name === undefined && !["document", "list"].includes(newFlags.type ?? noteData.type)) {
    changes.name = noteName({ ...noteData, ...newFlags });
  }

  // If user is GM or has owner permission, allow normal update
  if (game.user.isGM || drawing.testUserPermission(game.user, "OWNER")) {
    return true;
  }

  // User doesn't have permission - route through socket
  if (socket) {
    socket.emit(SOCKET_NAME, {
      action: "updateDrawing",
      sceneId: canvas.scene.id,
      drawingId: drawing.id,
      updateData: changes,
      requestingUser: game.user.id
    });
  }

  // Return false to prevent the normal update (socket will handle it)
  return false;
});

// Hook to prevent bulk deletion of investigation board notes
Hooks.on("preDeleteDrawing", (drawing, options, userId) => {
  // Check if this is an investigation board note
  const noteData = drawing.flags?.[MODULE_ID];
  if (!noteData?.type) return true;

  // Allow deletion if:
  // 1. The special ibDelete option is present (our menus, Delete key, undo)
  // 2. The note is currently selected/controlled
  // 3. Core moves it to another scene (GM cut & paste; `replacements` maps old ids)
  const placeable = getBoardLayer()?.get(drawing.id);
  if (options.ibDelete || options.replacements || placeable?.controlled) return true;

  return false;
});

// Hook to redraw lines and refresh visuals when notes change
Hooks.on("updateDrawing", async (drawing, changes, options, userId) => {
  // Check if this is an investigation board note
  const noteData = drawing.flags[MODULE_ID];
  if (!noteData) return;

  const placeable = getBoardLayer()?.get(drawing.id);

  const flagsChanged = changes.flags?.[MODULE_ID] !== undefined;
  const shapeChanged = changes.shape !== undefined;

  // Refresh sprites when content or dimensions change.
  // For non-pin notes: check flags, explicit shape change, AND a sprite/document
  // dimension mismatch — the mismatch check is a reliable fallback in case
  // Foundry packages scale handle commits in a way that doesn't set changes.shape.
  if (placeable && noteData.type !== "pin") {
    let needsRefresh = flagsChanged || shapeChanged;

    if (!needsRefresh) {
      const docW = drawing.shape.width;
      const docH = drawing.shape.height;
      // bgSprite covers sticky/photo/index; photoImageSprite covers handout/media
      const sprite = placeable.bgSprite ?? placeable.photoImageSprite;
      if (sprite && (Math.abs(sprite.width - docW) > 5 || Math.abs(sprite.height - docH) > 5)) {
        needsRefresh = true;
      }
    }

    if (needsRefresh) {
      // A type change (photo ↔ handout swap) needs a full draw(): the selection
      // controls and their handle patch are set up per type in draw().
      if (changes.flags?.[MODULE_ID]?.type !== undefined) await placeable.draw();
      else await placeable.refresh();

      // Re-render open NotePreviewer or VideoPlayer when note content changes
      if (flagsChanged) {
        const previewApp = foundry.applications.instances.get(`note-preview-${drawing.id}`);
        if (previewApp) previewApp.render();

        const videoApp = foundry.applications.instances.get(`video-player-${drawing.id}`);
        if (videoApp) videoApp.render();
      }
    }
  }

  // Redraw connection lines when position, shape, or connections change
  // Also refresh pins when hidden state changes (pins live in pinsContainer, outside the placeable hierarchy)
  if (changes.x !== undefined || changes.y !== undefined || flagsChanged || shapeChanged || changes.hidden !== undefined
    || changes.levels !== undefined) {
    requestGlobalRedraw();
  }
});

// Hook to redraw lines when notes are deleted
Hooks.on("deleteDrawing", (drawing, options, userId) => {
  // Check if this is an investigation board note
  const noteData = drawing.flags[MODULE_ID];
  if (!noteData) return;

  // Destroy the pin sprite immediately if the placeable is still accessible.
  // The sprite lives in pinsContainer outside the drawing's own PIXI hierarchy
  // and won't be cleaned up automatically when the placeable is destroyed.
  const placeable = boardNotes().find(p => p.document.id === drawing.id);
  if (placeable?.pinSprite && !placeable.pinSprite.destroyed) {
    placeable.pinSprite.destroy();
    placeable.pinSprite = null;
  }

  // Defer until after the canvas layer finishes removing the placeable from its
  // collection. That way updatePins() rebuilds the list without the deleted note,
  // even if the immediate destroy above couldn't run (placeable already gone).
  // requestGlobalRedraw() also coalesces bulk deletes (many deleteDrawing hooks firing
  // in the same frame) into a single redraw pass.
  setTimeout(() => requestGlobalRedraw(), 0);
});

/**
 * Robust helper to resolve a document from a context menu element
 */
async function _resolveDocumentFromLi(li, collection) {
  const el = li instanceof HTMLElement ? li : li[0];
  if (!el) return null;

  // v13 resolution is much more varied
  const target = el.closest(".directory-item") || el.closest(".document") || el.closest(".playlist") || el;
  
  // 1. Try UUID directly (most reliable in v13)
  const uuid = target.dataset.uuid || target.getAttribute("data-uuid");
  if (uuid) {
    return await fromUuid(uuid);
  }

  // 2. Try ID and Pack
  // v13 uses entryId or documentId often. Playlists sometimes use playlistId.
  const docId = target.dataset.documentId || 
                target.dataset.entryId || 
                target.dataset.id || 
                target.dataset.playlistId ||
                target.getAttribute("data-document-id") ||
                target.getAttribute("data-entry-id") ||
                target.getAttribute("data-id") ||
                target.getAttribute("data-playlist-id");

  const packName = target.closest("[data-pack]")?.dataset.pack || target.closest(".compendium")?.dataset.pack;

  if (docId) {
    // If we have a pack name, use it
    if (packName) {
      return await fromUuid(`Compendium.${packName}.${docId}`);
    }
    
    // Check local collection
    const localDoc = collection.get(docId);
    if (localDoc) return localDoc;

    // 3. Fallback: Search all relevant compendiums for this ID
    const type = collection.documentName;
    for (let pack of game.packs.filter(p => p.documentName === type)) {
      if (pack.index.has(docId)) {
        return await pack.getDocument(docId);
      }
    }
  }

  return null;
}

// Item/Scene "Photo Note from …" and journal page "Create Handout Note" / "Text to Index
// Card" menu items were removed: Case Files covers them (drop in, then drag a row onto
// the board), and dragging the document itself onto the canvas still creates the note.

// Context menu hook for Journal pages
Hooks.on("getJournalEntryPageContextOptions", (app, entryOptions) => {
  // Text pages → Document Note (background picker via small dialog)
  entryOptions.push({
    label: "Text to Document Note",
    icon: "fas fa-scroll",
    onClick: async (event, li) => {
      const page = _getJournalPageFromLi(li);
      if (!page) return;

      const result = await foundry.applications.api.DialogV2.wait({
        window: { title: "Create Document Note" },
        content: `
          <div class="form-group" style="margin-bottom:8px;">
            <label style="font-weight:600;">Background:</label>
            <select name="docBackground" style="width:100%;margin-top:4px;">
              <option value="parchment">Parchment</option>
              <option value="oldpaper">Old Paper</option>
              <option value="whitepaper">White Paper</option>
            </select>
          </div>`,
        classes: ["investigation-board-dialog"],
        buttons: [{
          action: "create",
          label: "Create",
          default: true,
          callback: (event, button, dialog) => ({
            confirmed: true,
            background: dialog.element.querySelector("[name='docBackground']")?.value || "parchment",
          }),
        }, {
          action: "cancel",
          label: "Cancel",
          callback: () => ({ confirmed: false }),
        }],
        rejectClose: false,
        modal: true,
      });

      if (result?.confirmed) await createDocNoteFromPage(page, result.background);
    },
    visible: (li) => _getJournalPageFromLi(li)?.type === "text",
  });
});

// Context menu hook for Playlist sounds
Hooks.on("getPlaylistSoundContextOptions", (app, entryOptions) => {
  entryOptions.push({
    label: "Create Audio Note",
    icon: "fas fa-cassette-tape",
    onClick: async (event, li) => {
      const sound = _getPlaylistSoundFromLi(li);
      if (sound) {
        await createMediaNoteFromSound(sound);
      }
    }
  });
});

// Context menu hook for Playlist entries
Hooks.on("getPlaylistContextOptions", (app, entryOptions) => {
  entryOptions.push({
    label: "Import Playlist as Notes",
    icon: "fas fa-cassette-tape",
    onClick: async (event, li) => {
      const playlist = await _resolveDocumentFromLi(li, game.playlists);
      if (playlist) {
        await importPlaylistAsNotes(playlist);
      } else {
        ui.notifications.warn("Investigation Board: Could not resolve Playlist.");
      }
    },
    visible: () => game.user.isGM
  });
});

/**
 * Shared callback for folder context menu to import content
 */
async function _onImportFolderAsNotes(li) {
  // li might be the jQuery element or the raw element from our manual hook
  const el = (li instanceof HTMLElement) ? li : (li[0] || li);
  
  // v13 resolution is much more varied
  const folderId = el.dataset.id || 
                   el.dataset.folderId || 
                   el.getAttribute("data-id") || 
                   el.getAttribute("data-folder-id") ||
                   el.closest(".folder")?.dataset.folderId ||
                   el.closest(".folder")?.dataset.id ||
                   el.closest("[data-folder-id]")?.dataset.folderId;

  if (!folderId) {
    console.warn("Investigation Board: Could not find folder ID on element", el);
    return;
  }

  const folder = game.folders.get(folderId);
  if (folder) {
    await importFolderAsNotes(folder);
  } else {
    console.warn("Investigation Board: Could not find folder with ID", folderId);
  }
}

// Folder Context Hook — v14 fires getFolderContextOptions for all directory types
Hooks.on("getFolderContextOptions", (app, entryOptions) => {
  // Avoid duplicate entries
  if (entryOptions.find(e => e.label === "Import Folder as Notes")) return;

  entryOptions.push({
    label: "Import Folder as Notes",
    icon: "fa-solid fa-camera-polaroid",
    onClick: (event, li) => _onImportFolderAsNotes(li),
    visible: () => game.user.isGM
  });
});


// Hook to deactivate connect mode on scene change and initialize connection lines
Hooks.on("canvasReady", async () => {
  // Migrate legacy IB notes that have fillAlpha: 0 — Foundry v13 rejects any drawing update
  // where the stored document has no visible fill, stroke, or text. We fix this in the database
  // once so subsequent updates (drag/release, etc.) don't trigger the validation error.
  if (game.user.isGM && canvas.scene) {
    const toMigrate = canvas.scene.drawings.filter(d =>
      d.flags?.[MODULE_ID]?.type &&
      d.fillAlpha === 0 &&
      d.strokeWidth === 0
    );
    if (toMigrate.length) {
      const updates = toMigrate.map(d => ({ _id: d.id, fillAlpha: 0.001 }));
      await canvas.scene.updateEmbeddedDocuments("Drawing", updates);
    }
  }

  // Properly destroy and remove old containers before clearing references
  cleanupConnectionLines();

  // Clear pin connection state on scene change
  resetPinConnectionState();

  // Clear connection numbers on canvas change
  clearConnectionNumbers();

  // canvas.stage is a fresh object every scene load — rebind the shift+click-on-a-line
  // (circuit-mode rewire) listener onto it each time.
  bindGlobalConnectionInteractions();

  // Draw all connection lines and pins after a short delay to ensure all drawings are loaded
  setTimeout(() => {
    requestGlobalRedraw();
  }, 100);

  // After all CSS fonts are confirmed loaded, refresh IB notes so PIXI.Text
  // re-renders with the correct font. Guards against the race where canvasReady
  // fires while fonts are still downloading.
  document.fonts.ready.then(() => {
    boardNotes().forEach(d => d.refresh());
  });
});

// Adds "Create Handout Note" to the Image Popout header controls dropdown (v14 AppV2 approach).
// getHeaderControlsImagePopout fires when Foundry builds the ellipsis-menu controls list.
Hooks.on("getHeaderControlsImagePopout", (app, controls) => {
  if (!game.user.isGM) return;
  controls.push({
    action: "createHandoutNote",
    icon: "fa-solid fa-file-image",
    label: "Create Handout Note",
    onClick: () => {
      const src = app.options.src;
      if (src) {
        createHandoutNoteFromImage(src);
      } else {
        ui.notifications.warn("Investigation Board: Could not resolve image source from popout.");
      }
    }
  });
});