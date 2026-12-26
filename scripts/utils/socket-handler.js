import { MODULE_ID, SOCKET_NAME } from "../config.js";
import { applyTapeEffectToSound } from "./audio-utils.js";

export let socket = null;
export let activeGlobalSounds = new Map();  // audioPath → Sound (audio broadcast)
export let activeVideoBroadcasts = new Map(); // drawingId → { gmUserId } (video broadcast)

// requestId → { resolve, timeout } — pending collaborativeCreate/CreateMany calls
// waiting on the GM's "drawingCreated" echo (players without DRAWING_CREATE).
const pendingCreateRequests = new Map();
const CREATE_REQUEST_TIMEOUT_MS = 10000;

/** Whitelisted fields a socket "updateDrawing" request may modify. Everything else is stripped. */
const SOCKET_UPDATE_ALLOWED_KEYS = new Set(["x", "y", "rotation", "shape", "fillAlpha", "name"]);
const SOCKET_UPDATE_ALLOWED_PREFIXES = ["shape.", `flags.${MODULE_ID}.`];

/** Notes are Drawing documents: creating them directly needs core's DRAWING_CREATE. */
function canCreateDirectly() {
  return game.user.isGM || game.user.can("DRAWING_CREATE");
}

function sanitizeSocketUpdateData(updateData) {
  const clean = {};
  for (const [key, value] of Object.entries(updateData || {})) {
    if (SOCKET_UPDATE_ALLOWED_KEYS.has(key) || SOCKET_UPDATE_ALLOWED_PREFIXES.some(p => key.startsWith(p))) {
      clean[key] = value;
    }
  }
  return clean;
}

/**
 * Updates a drawing document, using socket communication if the user doesn't have permission.
 * This enables collaborative editing where any user can modify any investigation board note.
 * @param {string} drawingId - The ID of the drawing to update
 * @param {object} updateData - The update data to apply
 * @param {string} sceneId - Optional scene ID (defaults to current scene)
 * @returns {Promise<void>}
 */
export async function collaborativeUpdate(drawingId, updateData, sceneId = null) {
  const scene = sceneId ? game.scenes.get(sceneId) : canvas.scene;
  if (!scene) {
    console.error("Investigation Board: No scene found for collaborative update");
    return;
  }

  const drawing = scene.drawings.get(drawingId);
  if (!drawing) {
    console.error("Investigation Board: Drawing not found for collaborative update", drawingId);
    return;
  }

  // Check if the drawing is an investigation board note
  const noteData = drawing.flags?.[MODULE_ID];
  if (!noteData) {
    console.warn("Investigation Board: Not an investigation board note, skipping collaborative update");
    return;
  }

  // If user is GM or has owner permission, update directly
  if (game.user.isGM || drawing.testUserPermission(game.user, "OWNER")) {
    // Foundry v13 requires a visible fill, stroke, or text. Migrate legacy notes that used fillAlpha: 0.
    if (drawing.fillAlpha === 0 && drawing.strokeWidth === 0) {
      updateData = { ...updateData, fillAlpha: 0.001 };
    }
    await drawing.update(updateData);
    return;
  }

  // Otherwise, request update via socket (GM will perform it)
  if (socket) {
    socket.emit(SOCKET_NAME, {
      action: "updateDrawing",
      sceneId: scene.id,
      drawingId: drawingId,
      updateData: updateData,
      requestingUser: game.user.id
    });
  } else {
    console.error("Investigation Board: Socket not available for collaborative update");
  }
}

/**
 * A new note goes on the Scene Level its creator is viewing, unless its data already says
 * where (a copy, an undo, a converted pin). No levels = every level, and scenes with one level keep that.
 */
function onCreatorsLevel(createData, scene) {
  if (createData.levels || scene !== canvas.scene || !canvas.level || !(scene.levels?.size > 1)) return createData;
  return { ...createData, levels: [canvas.level.id] };
}

/**
 * Creates a drawing document, using socket communication if the user doesn't have permission.
 * @param {object} createData - The data for the new drawing
 * @param {object} options - Options for the creation
 * @param {string} sceneId - Optional scene ID (defaults to current scene)
 * @returns {Promise<Document[]>}
 */
export async function collaborativeCreate(createData, options = {}, sceneId = null) {
  const scene = sceneId ? game.scenes.get(sceneId) : canvas.scene;
  if (!scene) return [];
  createData = onCreatorsLevel(createData, scene);

  // Inject flag to identify this as a tool-initiated creation
  const createOptions = { ...options, ibCreation: true };

  // GMs, and players the GM gave "Use Drawing Tools", create directly; everyone else
  // through the GM's client.
  if (canCreateDirectly()) {
    return await scene.createEmbeddedDocuments("Drawing", [createData], createOptions);
  }

  // Otherwise, request creation via socket and wait for the GM's echo so the caller
  // still gets back the created document(s) (needed for connect/convert flows).
  if (!socket) {
    console.error("Investigation Board: Socket not available for collaborative creation");
    return [];
  }

  const requestId = foundry.utils.randomID();
  const result = new Promise(resolve => {
    const timeout = setTimeout(() => {
      pendingCreateRequests.delete(requestId);
      console.warn("Investigation Board: Timed out waiting for GM to create note via socket");
      resolve([]);
    }, CREATE_REQUEST_TIMEOUT_MS);
    pendingCreateRequests.set(requestId, { resolve, timeout });
  });

  socket.emit(SOCKET_NAME, {
    action: "createDrawing",
    sceneId: scene.id,
    createData: createData,
    options: createOptions,
    requestingUser: game.user.id,
    requestId
  });

  return result;
}

/**
 * Creates multiple drawing documents, using socket communication if the user doesn't have permission.
 * @param {object[]} createDataArray - The data for the new drawings
 * @param {object} options - Options for the creation
 * @param {string} sceneId - Optional scene ID (defaults to current scene)
 * @returns {Promise<Document[]>}
 */
export async function collaborativeCreateMany(createDataArray, options = {}, sceneId = null) {
  const scene = sceneId ? game.scenes.get(sceneId) : canvas.scene;
  if (!scene) return [];
  createDataArray = createDataArray.map(d => onCreatorsLevel(d, scene));

  // Inject flag to identify this as a tool-initiated creation
  const createOptions = { ...options, ibCreation: true };

  // GMs, and players the GM gave "Use Drawing Tools", create directly; everyone else
  // through the GM's client.
  if (canCreateDirectly()) {
    return await scene.createEmbeddedDocuments("Drawing", createDataArray, createOptions);
  }

  // Otherwise, request creation via socket and wait for the GM's echo.
  if (!socket) {
    console.error("Investigation Board: Socket not available for collaborative creation");
    return [];
  }

  const requestId = foundry.utils.randomID();
  const result = new Promise(resolve => {
    const timeout = setTimeout(() => {
      pendingCreateRequests.delete(requestId);
      console.warn("Investigation Board: Timed out waiting for GM to create notes via socket");
      resolve([]);
    }, CREATE_REQUEST_TIMEOUT_MS);
    pendingCreateRequests.set(requestId, { resolve, timeout });
  });

  socket.emit(SOCKET_NAME, {
    action: "createManyDrawings",
    sceneId: scene.id,
    createDataArray: createDataArray,
    options: createOptions,
    requestingUser: game.user.id,
    requestId
  });

  return result;
}

/**
 * Deletes a drawing document, using socket communication if the user doesn't have permission.
 * @param {string} drawingId
 * @param {string|null} [sceneId]  Defaults to the viewed scene
 * @param {object} [options]       Extra delete options (e.g. isUndo), direct deletes only
 */
export async function collaborativeDelete(drawingId, sceneId = null, options = {}) {
  const scene = sceneId ? game.scenes.get(sceneId) : canvas.scene;
  if (!scene) return;

  const drawing = scene.drawings.get(drawingId);
  if (!drawing) return;

  // If user is GM or has owner permission, delete directly
  if (game.user.isGM || drawing.testUserPermission(game.user, "OWNER")) {
    await drawing.delete({ ...options, ibDelete: true });
    return;
  }

  // Otherwise, request deletion via socket
  if (socket) {
    socket.emit(SOCKET_NAME, {
      action: "deleteDrawing",
      sceneId: scene.id,
      drawingId: drawingId,
      requestingUser: game.user.id
    });
  }
}

/**
 * Broadcast-type actions (playAudio, openVideoPlayer, etc.) have no verified sender in
 * Foundry's socket model — any client can emit them. Every legitimate emitter is already
 * gated behind a `game.user.isGM` UI check, so require the declared sender to actually be
 * an active GM as a (spoofable, but bar-raising) sanity check.
 */
function isFromActiveGM(senderId) {
  const user = senderId ? game.users.get(senderId) : null;
  return !!(user?.isGM && user?.active);
}

/**
 * Handles incoming socket messages for collaborative updates and global audio.
 */
export function handleSocketMessage(data) {
  // ---- Echo of a create request this client is waiting on (any client can be a requester) ----
  if (data.action === "drawingCreated") {
    if (data.requestingUser !== game.user.id) return;
    const pending = pendingCreateRequests.get(data.requestId);
    if (!pending) return;
    clearTimeout(pending.timeout);
    pendingCreateRequests.delete(data.requestId);
    pending.resolve((data.created || []).map(c => ({ id: c._id })));
    return;
  }

  // Global actions for all users
  if (data.action === "playAudio") {
    if (!isFromActiveGM(data.senderId)) return;
    if (data.audioPath) {
      // Stop existing instance of this specific audio if already playing globally
      const existing = activeGlobalSounds.get(data.audioPath);
      if (existing) {
        existing.stop();
        activeGlobalSounds.delete(data.audioPath);
      }

      (async () => {
        const sound = await game.audio.play(data.audioPath, {
          volume: 0.8,
          offset: data.offset || 0
        });
        if (sound) {
          activeGlobalSounds.set(data.audioPath, sound);

          if (data.applyEffect) {
            applyTapeEffectToSound(sound);
          }

          // Clean up reference when the sound actually ends/stops — a timer keyed off
          // sound.duration leaks the Map entry for looping or re-triggered audio, whose
          // real end never lines up with the one-shot timeout.
          const cleanup = () => {
            const current = activeGlobalSounds.get(data.audioPath);
            if (current === sound) activeGlobalSounds.delete(data.audioPath);
          };
          sound.addEventListener("end", cleanup, { once: true });
          sound.addEventListener("stop", cleanup, { once: true });
        }

        // Auto-open the NotePreviewer for this client so players see the cassette animation
        // and have access to the music-volume slider. Mirrors the openVideoPlayer pattern.
        if (data.drawingId) {
          const { NotePreviewer } = await import("../apps/note-previewer.js");
          const drawing = canvas.scene?.drawings.get(data.drawingId)
                       ?? game.scenes.active?.drawings.get(data.drawingId);
          if (drawing) {
            const appId = `note-preview-${data.drawingId}`;
            let app = foundry.applications.instances.get(appId);
            if (!app) {
              app = new NotePreviewer(drawing);
              await app.render(true);
            } else {
              app.bringToTop?.();
            }
          }
        }
      })();
    }
    return;
  }

  if (data.action === "stopAudio") {
    if (!isFromActiveGM(data.senderId)) return;
    if (data.audioPath) {
      const sound = activeGlobalSounds.get(data.audioPath);
      if (sound) {
        sound.stop();
        activeGlobalSounds.delete(data.audioPath);
      }
    }
    return;
  }

  // ---- VIDEO BROADCAST — handled by all clients ----

  if (data.action === "openVideoPlayer") {
    if (!isFromActiveGM(data.senderId)) return;
    // Open the VideoPlayer window for the given drawing on this client
    (async () => {
      const { VideoPlayer } = await import("../apps/video-player.js");
      const drawing = canvas.scene?.drawings.get(data.drawingId)
                   ?? game.scenes.active?.drawings.get(data.drawingId);
      if (!drawing) return;
      const appId = `video-player-${data.drawingId}`;
      let app = foundry.applications.instances.get(appId);
      if (!app) {
        app = new VideoPlayer(drawing);
        await app.render(true);
      } else {
        app.bringToTop?.();
      }
    })();
    return;
  }

  if (data.action === "playVideo" || data.action === "pauseVideo" || data.action === "seekVideo") {
    if (!isFromActiveGM(data.senderId)) return;
    // Find the open VideoPlayer for this drawing and sync it
    // GM's own player is the source of truth — skip self-sync
    if (activeVideoBroadcasts.get(data.drawingId)?.gmUserId === game.user.id) return;

    const appId = `video-player-${data.drawingId}`;
    const app = foundry.applications.instances.get(appId);
    if (app?.syncPlayback) {
      app.syncPlayback(data.action, data.currentTime);
    }
    return;
  }

  if (data.action === "stopVideoBroadcast") {
    if (!isFromActiveGM(data.senderId)) return;
    activeVideoBroadcasts.delete(data.drawingId);
    const appId = `video-player-${data.drawingId}`;
    const app = foundry.applications.instances.get(appId);
    if (app?.onBroadcastStop) {
      app.onBroadcastStop();
    }
    return;
  }

  // Admin actions: processed by one GM only (the active GM), or each online GM would
  // create the same note again. Operations carry `ibSocket` so they stay out of that
  // GM's undo history (see board-layer.js).
  if (!game.users.activeGM?.isSelf) return;

  if (data.action === "createDrawing") {
    const scene = game.scenes.get(data.sceneId);
    if (!scene) return;

    // Only allow IB-flagged creations — otherwise any client could make the GM
    // create arbitrary drawings with arbitrary flags/ownership.
    if (!data.createData?.flags?.[MODULE_ID]?.type) {
      console.warn("Investigation Board: Rejected createDrawing socket request - missing IB flags");
      if (data.requestId) {
        socket.emit(SOCKET_NAME, { action: "drawingCreated", requestId: data.requestId, requestingUser: data.requestingUser, created: [] });
      }
      return;
    }

    // Pass along the original requesting userId so we can filter the sheet opening
    const options = { ...data.options, ibRequestingUser: data.requestingUser, ibSocket: true };
    scene.createEmbeddedDocuments("Drawing", [{ ...data.createData, type: "r" }], options).then(created => {
      if (data.requestId) {
        socket.emit(SOCKET_NAME, {
          action: "drawingCreated",
          requestId: data.requestId,
          requestingUser: data.requestingUser,
          created: created.map(d => d.toObject())
        });
      }
    });
  }

  if (data.action === "createManyDrawings") {
    const scene = game.scenes.get(data.sceneId);
    if (!scene) return;

    const sanitizedArray = (data.createDataArray || []).filter(cd => cd?.flags?.[MODULE_ID]?.type);
    if (sanitizedArray.length !== (data.createDataArray || []).length) {
      console.warn("Investigation Board: Dropped createManyDrawings entries missing IB flags");
    }
    if (sanitizedArray.length === 0) {
      if (data.requestId) {
        socket.emit(SOCKET_NAME, { action: "drawingCreated", requestId: data.requestId, requestingUser: data.requestingUser, created: [] });
      }
      return;
    }

    const options = { ...data.options, ibRequestingUser: data.requestingUser, ibSocket: true };
    scene.createEmbeddedDocuments("Drawing", sanitizedArray.map(cd => ({ ...cd, type: "r" })), options).then(created => {
      if (data.requestId) {
        socket.emit(SOCKET_NAME, {
          action: "drawingCreated",
          requestId: data.requestId,
          requestingUser: data.requestingUser,
          created: created.map(d => d.toObject())
        });
      }
    });
  }

  if (data.action === "updateDrawing") {
    const scene = game.scenes.get(data.sceneId);
    if (!scene) {
      console.error("Investigation Board: Scene not found for socket update", data.sceneId);
      return;
    }

    const drawing = scene.drawings.get(data.drawingId);
    if (!drawing) {
      console.error("Investigation Board: Drawing not found for socket update", data.drawingId);
      return;
    }

    // Verify this is an investigation board note
    const noteData = drawing.flags?.[MODULE_ID];
    if (!noteData) {
      console.warn("Investigation Board: Socket update rejected - not an investigation board note");
      return;
    }

    // Strip to a whitelist of fields a socket-originated update may touch — a player
    // cannot use this path to flip `hidden`, `locked`, `ownership`, `author`, etc.
    const updateData = sanitizeSocketUpdateData(data.updateData);

    // Also patch fillAlpha for legacy notes that have fillAlpha: 0, which fails Foundry v13 validation.
    if (drawing.fillAlpha === 0 && drawing.strokeWidth === 0 && !("fillAlpha" in updateData)) {
      updateData.fillAlpha = 0.001;
    }
    drawing.update(updateData, { ibSocket: true });
  }

  if (data.action === "deleteDrawing") {
    const scene = game.scenes.get(data.sceneId);
    if (!scene) return;
    const drawing = scene.drawings.get(data.drawingId);
    if (!drawing) return;

    // Only allow deleting IB notes via this path — otherwise any client could make
    // the GM delete arbitrary drawings on any scene (e.g. map annotations).
    if (!drawing.flags?.[MODULE_ID]?.type) {
      console.warn("Investigation Board: Rejected deleteDrawing socket request - not an IB note");
      return;
    }

    drawing.delete({ ibDelete: true, ibSocket: true });
  }
}

export function initSocket() {
    socket = game.socket;
    socket.on(SOCKET_NAME, handleSocketMessage);
}
