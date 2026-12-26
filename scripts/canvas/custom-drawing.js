import { MODULE_ID, SOCKET_NAME, VIDEO_EXTENSIONS, DEFAULT_STAMP_TINT, DOC_BACKGROUNDS, fontBoostOf } from "../config.js";
import { cleanDocHtml, docBodyStyle, docLayout } from "../utils/doc-text.js";
import { listItems, listStyleOf, toggleListItem, setListItemVisibility } from "../utils/list-note.js";
import { isBoardActive, getBoardLayer } from "./board.js";
import { collaborativeUpdate, collaborativeDelete, socket, activeGlobalSounds, activeVideoBroadcasts } from "../utils/socket-handler.js";
import { truncateText, resolvePinImage, getAvailablePinFiles, pickPinFileForDrawing, resolveStampImage, getAvailableStampFiles, getActiveTheme, resolveInk, openDocument, mediaModeOf, showContextMenu, handoutTextOf, handoutTextStyle, isTextOnly, DEFAULT_HANDOUT_IMAGE } from "../utils/helpers.js";
import { centredCircles, circleBoxes, circleColor, drawCircles, plainText } from "../utils/circled-words.js";
import { afterPress, canWriteOn, writeOnNote } from "./note-writer.js";
import { NotePreviewer } from "../apps/note-previewer.js";
import { getEntry, canAddNote, addNotes, similarEntries, attachNotes } from "../utils/case-files.js";
import { VideoPlayer } from "../apps/video-player.js";
import { drawAllConnectionLines, beginConnectionFrom, finishConnectionOn, isInConnectionMode, resetPinConnectionState, updateIncomingConnections, hasConnections, isBoardHidden, isInheritedHidden, isUnderVeil, followNote, requestGlobalRedraw } from "./connection-manager.js";

// v13 namespaced imports
const Drawing = foundry.canvas.placeables.Drawing;

// A broken/missing texture path fails the same way on every _updateSprites() call
// (every refresh, every ticker frame during connection animation, etc). Log it once
// per path instead of spamming the console.
const _loggedTextureFailures = new Set();
function warnTextureLoadFailedOnce(label, path, err) {
  if (_loggedTextureFailures.has(path)) return;
  _loggedTextureFailures.add(path);
  console.error(`Investigation Board: Failed to load ${label}: ${path}`, err);
}

// The "Open" menu item only shows for the GM and for players Foundry already lets
// open the linked document (Limited or higher). Compendium index entries have no
// permission method; for those the click handler does the real check.
function canOpenLinked(uuid) {
  if (game.user.isGM) return true;
  const doc = fromUuidSync(uuid, { strict: false });
  if (!doc) return false;
  if (typeof doc.testUserPermission !== "function") return true;
  return doc.testUserPermission(game.user, "LIMITED");
}

// The document a note's "Open" item opens: its linked object, or — for a note made from
// a Case Files image/text entry, which carries no link — the entry's journal page.
// (Not actor/item/scene entries: opening those could show a name the GM withholds.)
function openableUuid(noteData) {
  const linked = noteData.linkedObject?.match(/\[([^\]]+)\]/)?.[1];
  if (linked) return linked;
  const entry = noteData.revealId ? getEntry(noteData.revealId) : null;
  return entry && (entry.kind === "image" || entry.kind === "text") ? entry.sourceUuid : null;
}

// Open a document's sheet; a journal page opens inside its journal, on that page.
async function openLinkedDocument(uuid) {
  try {
    const doc = await fromUuid(uuid);
    if (!doc) return ui.notifications.warn("Could not find linked document.");
    if (!doc.testUserPermission(game.user, "LIMITED")) {
      return ui.notifications.warn("You do not have permission to view this document.");
    }
    openDocument(doc);
  } catch (err) {
    console.error("Investigation Board: Error opening linked document from menu", err);
  }
}

// PIXI.BlurFilter is a GPU-backed object — avoid allocating a fresh one on every
// _doUpdateSprites() call (every refresh, every ticker frame during connection
// animation). Cache one per sprite, keyed by blur radius, and reuse it.
function applyCachedBlurFilter(sprite, radius) {
  if (sprite._ibBlurFilter?._ibBlurRadius === radius) return;
  const filter = new PIXI.BlurFilter(radius);
  filter._ibBlurRadius = radius;
  sprite._ibBlurFilter = filter;
  sprite.filters = [filter];
}

// A stamp's fill is the stamp tint; its stroke is the tint pushed toward white when
// the tint is dark, toward black when it's bright, so one of the two always stands
// out from the note behind it (dark red on a holo panel, neon on white paper).
function stampColors(tint) {
  const Color = foundry.utils.Color;
  const fill = Color.from(tint);
  const [r, g, b] = fill.rgb;
  const target = (0.299 * r + 0.587 * g + 0.114 * b) < 0.5 ? 1 : 0;
  const stroke = Color.fromRGB([r, g, b].map(c => c + (target - c) * 0.7));
  return { fill: Number(fill), stroke: Number(stroke) };
}

// The active theme's own colours for a stamp (Sci-Fi: amber fill, magenta outline;
// some stamps their own pair), while the theme's stamp folder and tint are in use.
// Otherwise null, and the stamp tint gets stampColors()'s automatic outline.
const trimSlash = p => (p || "").replace(/\/+$/, "");
function themeStampColors(key, tint) {
  const theme = getActiveTheme();
  if (!theme.stampStroke) return null;
  if (trimSlash(game.settings.get(MODULE_ID, "stampImagesFolder")) !== trimSlash(theme.stampFolder)) return null;
  if (String(tint).toLowerCase() !== String(theme.stampTint).toLowerCase()) return null;
  const pair = theme.stampPalette?.[key] ?? { fill: theme.stampTint, stroke: theme.stampStroke };
  const Color = foundry.utils.Color;
  return { fill: Number(Color.from(pair.fill)), stroke: Number(Color.from(pair.stroke)) };
}

export class CustomDrawing extends Drawing {
  constructor(...args) {
    super(...args);
    this.bgSprite = null;
    this.bgShadow = null;
    this.pinSprite = null;
    this.noteText = null;
    this.docTitleText = null;
    this.docBodyText = null;
    this.photoImageSprite = null;
    this.photoMask = null;
    this.stampSprite = null;
    // List notes: title/items/markers in one container, a hover band, and the
    // clickable rows (note-local coordinates) from the last layout.
    this.listContainer = null;
    this.listHover = null;
    this._listRows = [];
    this._listHoverKey = null;
    this._listToggleTimer = null;
    this._listSuppressUntil = 0;
  }

  /**
   * Override _canControl to allow all users to select investigation board notes.
   * This enables collaborative selection regardless of who created the note.
   */
  _canControl(user, event) {
    // Check if this is an investigation board note
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      // Allow all users to control investigation board notes
      return true;
    }
    // Fall back to default behavior for regular drawings
    return super._canControl(user, event);
  }

  /**
   * Override _canDrag to allow all users to drag investigation board notes.
   * This enables collaborative movement regardless of who created the note.
   */
  _canDrag(user, event) {
    // Check if this is an investigation board note
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      // Allow all users to drag investigation board notes (unless locked)
      return !this.document.locked;
    }
    // Fall back to default behavior for regular drawings
    return super._canDrag(user, event);
  }

  /**
   * Override _canView to allow all users to view/edit investigation board notes.
   * This enables opening the edit dialog regardless of who created the note.
   */
  _canView(user, event) {
    // Check if this is an investigation board note
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      // Hidden notes (and pins attached only to hidden notes) are invisible to non-GM users
      if (!user.isGM && isBoardHidden(this)) return false;
      return true;
    }
    // Fall back to default behavior for regular drawings
    return super._canView?.(user, event) ?? true;
  }

  /**
   * Override _canConfigure to allow all users to access the configuration and context menus.
   */
  _canConfigure(user, event) {
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      return true;
    }
    return super._canConfigure(user, event);
  }

  /**
   * Override isInteractable to skip Foundry's author-ownership check for IB notes.
   * Foundry's base getter returns false when document.author !== current user && !isGM,
   * which causes _refreshState() to set eventMode="none" every tick, blocking player drags.
   */
  get isInteractable() {
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) {
      if (this.isPreview) return false;
      if (!this.layer.active) return false;
      if (!ui.controls.tool?.interaction) return false;
      if (this.document.locked) return false;
      return true;
    }
    return super.isInteractable;
  }

  /**
   * Override _getTargetAlpha so Foundry's _refreshState() dims hidden IB notes for the GM.
   * _refreshState() calls this.alpha = this._getTargetAlpha() every render tick, so this is
   * the correct hook point — setting this.alpha manually elsewhere gets overridden each frame.
   */
  _getTargetAlpha() {
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type && game.user.isGM && isBoardHidden(this)) return 0.4;
    return super._getTargetAlpha();
  }

  /**
   * A pin attached by yarn only to hidden notes is hidden from players along with them
   * (see isInheritedHidden() in connection-manager.js). Core's getter only knows the
   * pin's own `hidden` flag.
   */
  get isVisible() {
    const visible = super.isVisible;
    if (!visible || game.user.isGM || this.isPreview || this.controlled) return visible;
    if (this.document.flags?.[MODULE_ID]?.type === "pin" && isInheritedHidden(this)) return false;
    this._ibVeiled = isUnderVeil(this);    // any drawing under a revelation map's veil
    if (this._ibVeiled) return false;
    return visible;
  }

  /**
   * Where the note is on screen: its drag preview's place while it's being moved or
   * resized, else its saved one. Pins and connection lines live outside the note, so they
   * read this to stay on it during a drag.
   */
  get _livePlace() {
    const preview = this._preview;
    const doc = preview && ["dragging", "controls"].includes(preview.previewType)
      ? preview.document : this.document;
    const { x, y } = this._ibDragPos ?? doc;    // _ibDragPos: dragged by its pin
    return { x, y, width: doc.shape.width, height: doc.shape.height };
  }

  /** The pin and lines move in the same frame as the note (or its drag preview). */
  _refreshPosition() {
    super._refreshPosition();
    if (this.document.flags?.[MODULE_ID]?.type) followNote(this._original ?? this);
  }

  /** End of a drag (called on the preview): on a cancel, pin and lines go back. */
  _onDragEnd() {
    super._onDragEnd();
    if (this.document.flags?.[MODULE_ID]?.type) requestGlobalRedraw();
  }

  /**
   * Override _refreshState to hide selection handles for all non-handout IB notes.
   * In v14, Drawing uses DrawingShapeControls (this.controls) for selection/resize handles.
   * _refreshFrame() was deprecated in v14 and no longer called automatically.
   */
  _refreshState() {
    super._refreshState();
    const noteData = this.document.flags?.[MODULE_ID];
    if (!noteData?.type) return;

    // Grab cursor over a note the user can move (pins set their own in updatePins()),
    // a pointer over a list item (a click ticks it off).
    this.cursor = this.isInteractable ? (this._listHoverKey ? "pointer" : "grab") : null;

    // Handout keeps full controls — leave Foundry's defaults untouched.
    if (noteData.type === "handout") return;

    // Pin notes never show a bounding box regardless of settings.
    if (noteData.type === "pin") {
      if (this.controls) this.controls.visible = false;
      return;
    }

    if (!this.controls) return;

    const showControls = game.settings.get(MODULE_ID, "showSelectionControls");
    if (!showControls) {
      // Default behaviour: no bounding box or handles for IB notes
      this.controls.visible = false;
      return;
    }

    // Let Foundry's super manage controls.visible (hover/selected state).
    // Per-handle filtering is enforced by the patch in draw() so it survives
    // any subsequent controls._refresh() calls triggered by position/rotation changes.
    this._applyHandleVisibility();
  }

  /**
   * Hides scale and translate handles, leaving only the rotate handle visible.
   * Also hides scale handles when allowScaling is off.
   * Called from _refreshState and from the patched controls._refresh.
   */
  _applyHandleVisibility() {
    if (!this.controls?.handles) return;
    const allowScaling = game.settings.get(MODULE_ID, "allowScaling");
    for (const handle of this.controls.handles.children) {
      switch (handle.name) {
        case "rotate":
          handle.visible = true;
          handle.cursor = 'pointer';
          break;
        case "scale":
        case "scaleX":
        case "scaleY":
          handle.visible = allowScaling;
          handle.cursor = 'pointer';
          break;
        default: // "translate" and anything else
          handle.visible = false;
          break;
      }
    }
  }


  /**
   * Override activateListeners to ensure the MouseInteractionManager is configured
   * to allow right-click events even for non-owners.
   */
  activateListeners() {
    super.activateListeners();
    // Only override right-click permissions for IB notes. Applying this to
    // regular drawings changes their context-menu behavior unexpectedly.
    if (this.document.flags[MODULE_ID]?.type && this.mouseInteractionManager) {
      this.mouseInteractionManager.permissions.clickRight = () => true;
      this.mouseInteractionManager.permissions.clickRight2 = () => true;
    }
    // List notes: track the item under the pointer (hover band + pointer cursor).
    // Registered once per placeable; the handler checks the type on each call.
    if (!this._ibListMoveBound) {
      this._ibListMoveBound = true;
      this.on("pointermove", event => this._onListPointerMove(event));
    }
  }

  /* -------------------------------------------- */
  /*  List notes: hover and tick off               */
  /* -------------------------------------------- */

  /** The list row under a screen point, or null. */
  _listRowAt(globalPoint) {
    if (this.document.flags?.[MODULE_ID]?.type !== "list" || !this._listRows?.length) return null;
    if (!this.shape || this.shape.destroyed || !globalPoint) return null;
    const p = this.shape.toLocal(globalPoint);
    return this._listRows.find(r => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y < r.bottom) ?? null;
  }

  _onListPointerMove(event) {
    if (this.document.flags?.[MODULE_ID]?.type !== "list") return;
    const dragging = this.mouseInteractionManager?.isDragging;
    const key = (!dragging && this.isInteractable) ? (this._listRowAt(event.global)?.key ?? null) : null;
    if (key === this._listHoverKey) return;
    this._listHoverKey = key;
    this._drawListHover();
    this.cursor = this.isInteractable ? (key ? "pointer" : "grab") : null;
  }

  _onHoverOut(event, options) {
    if (this._listHoverKey) {
      this._listHoverKey = null;
      this._drawListHover();
    }
    return super._onHoverOut(event, options);
  }

  /** The faint band behind the hovered item. */
  _drawListHover() {
    const g = this.listHover;
    if (!g || g.destroyed) return;
    g.clear();
    const row = this._listHoverKey && this._listRows.find(r => r.key === this._listHoverKey);
    if (!row) return;
    g.beginFill(resolveInk(this.document.flags[MODULE_ID]?.textColor), 0.08);
    g.drawRoundedRect(row.left, row.top, row.right - row.left, row.bottom - row.top, 6);
    g.endFill();
  }

  /** While a connection is being made, a press anywhere on the note is its other end. */
  _onClickLeft(event) {
    if (!this.document.flags?.[MODULE_ID]?.type || !isInConnectionMode()) return super._onClickLeft(event);
    event.stopPropagation();
    this._listSuppressUntil = Date.now() + 1000;     // that press doesn't tick a list item
    finishConnectionOn(this);
  }

  /**
   * A click (no drag) on a list item ticks it off for everyone. Delayed a little, so the
   * two clicks of a double-click (which opens the preview) don't tick it twice.
   */
  _onUnclickLeft(event) {
    const result = super._onUnclickLeft(event);
    if (this.document.flags?.[MODULE_ID]?.type === "list" && !event.shiftKey && Date.now() > this._listSuppressUntil) {
      const row = this._listRowAt(event.global);
      if (row) {
        clearTimeout(this._listToggleTimer);
        this._listToggleTimer = setTimeout(() => {
          this._listToggleTimer = null;
          if (!this.destroyed) toggleListItem(this.document, row.key);
        }, 250);
      }
    }
    return result;
  }

  /**
   * Double-click writes on a note with text of its own (note-writer.js), and opens the
   * others: the player for a video, the preview for the rest. The text notes' preview is
   * in the context menu (View).
   */
  _onClickLeft2(event) {
    // A double-click on a list item doesn't tick it (see _onUnclickLeft)
    clearTimeout(this._listToggleTimer);
    this._listToggleTimer = null;
    this._listSuppressUntil = Date.now() + 400;
    const noteData = this.document.flags?.[MODULE_ID];
    if (noteData?.type) event.stopPropagation();   // or the board sees a double-click too
    if (noteData?.type === "pin") return;
    if (noteData?.type) {
      if (canWriteOn(noteData)) return afterPress(() => writeOnNote(this));
      // Route video media notes to VideoPlayer, everything else to NotePreviewer
      if (noteData.type === "media" && mediaModeOf(noteData) === "video" && noteData.videoPath) {
        new VideoPlayer(this.document).render(true);
      } else {
        new NotePreviewer(this.document).render(true);
      }
      return;
    }
    return super._onClickLeft2(event);
  }

  /**
   * Explicit override for single right-click.
   */
  _onClickRight(event) {
    if (!isBoardActive()) return super._onClickRight(event);
    const noteData = this.document.flags?.[MODULE_ID];
    if (!noteData?.type) return super._onClickRight(event);

    event.stopPropagation();
    this._showContextMenu(event);
  }

  /**
   * Explicit override for double right-click.
   * This prevents Foundry from opening the default config sheet on a right double-click.
   */
  _onClickRight2(event) {
    if (!isBoardActive()) return super._onClickRight2(event);
    const noteData = this.document.flags?.[MODULE_ID];
    if (!noteData?.type) return super._onClickRight2(event);

    event.stopPropagation();
    this._showContextMenu(event);
  }

  /**
   * Show a custom context menu at the mouse position.
   */
  async _showContextMenu(event) {
    const noteData = this.document.flags?.[MODULE_ID];
    if (!noteData) return;
    // List notes: the item right-clicked, if any (for Hide / Date only / Reveal)
    const listRow = noteData.type === "list" ? this._listRowAt(event.global) : null;

    // Extract screen coordinates — handle both Foundry-wrapped events (interactionData.originalEvent)
    // and raw PIXI FederatedPointerEvents from pin sprite listeners (nativeEvent).
    const data = event.data || event.interactionData;
    const originalEvent = data?.originalEvent ?? event.nativeEvent ?? event;
    const x = originalEvent.clientX ?? 0;
    const y = originalEvent.clientY ?? 0;

    // Convert right-click screen position → note-local offset (for stamp placement)
    const worldPos = canvas.canvasCoordinatesFromClient({ x, y });
    const noteW = this.document.shape.width || 200;
    const noteH = this.document.shape.height || 200;
    const noteRot = (this.document.rotation ?? 0) * (Math.PI / 180);
    const dx = worldPos.x - (this.document.x + noteW / 2);
    const dy = worldPos.y - (this.document.y + noteH / 2);
    const cos = Math.cos(-noteRot);
    const sin = Math.sin(-noteRot);
    const clamp = (v, half) => Math.max(-half * 0.8, Math.min(half * 0.8, v));
    const stampOffsetX = clamp(dx * cos - dy * sin, noteW / 2);
    const stampOffsetY = clamp(dx * sin + dy * cos, noteH / 2);

    // Remove any existing custom context menus
    document.querySelectorAll('.ib-context-menu').forEach(el => el.remove());

    const menu = document.createElement('div');
    menu.classList.add('ib-context-menu');
    menu.style.position = 'fixed';
    menu.style.zIndex = '10000';

    if (noteData.type === "pin") {
      // Cancel any in-progress connection SYNCHRONOUSLY, before the first await below.
      // This removes the stage-level onCanvasRightClick listener before pointerup fires,
      // so the "Create connected note" menu can never appear on top of ours.
      resetPinConnectionState();

      const self = this;
      const noteId = this.document.id;

      // --- Linked object "Open" option ---
      {
        const uuid = openableUuid(noteData);
        if (uuid && canOpenLinked(uuid)) {
          const linkOption = document.createElement('div');
          linkOption.innerHTML = `<i class="fas fa-link"></i> Open`;
          linkOption.classList.add('ib-context-menu-item');
          linkOption.onclick = async (e) => {
            e.stopPropagation();
            menu.remove();
            await openLinkedDocument(uuid);
          };
          menu.appendChild(linkOption);

          const sep0 = document.createElement('div');
          sep0.classList.add('ib-context-separator');
          menu.appendChild(sep0);
        }
      }

      // ── Pin Color ────────────────────────────────────────────────────────────
      const pinColorLabel = document.createElement('div');
      pinColorLabel.classList.add('ib-context-section-label');
      pinColorLabel.innerHTML = '<i class="fas fa-thumbtack"></i> Pin Color';
      menu.appendChild(pinColorLabel);

      const swatchRow = document.createElement('div');
      swatchRow.classList.add('ib-pin-swatches');

      const pinFiles = await getAvailablePinFiles();
      for (const filename of pinFiles) {
        const swatch = document.createElement('img');
        swatch.src = resolvePinImage(filename);
        swatch.classList.add('ib-pin-swatch');
        swatch.title = filename.replace(/\.[^.]+$/, '');
        if (noteData.pinColor === filename) swatch.classList.add('active');
        swatch.onclick = async (e) => {
          e.stopPropagation();
          menu.remove();
          await collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.pinColor`]: filename });
        };
        swatchRow.appendChild(swatch);
      }

      // Auto/Random tile
      const randomSwatch = document.createElement('div');
      randomSwatch.classList.add('ib-pin-swatch', 'ib-pin-swatch-auto');
      randomSwatch.title = 'Auto (Random)';
      randomSwatch.innerHTML = '<i class="fas fa-shuffle"></i>';
      if (!noteData.pinColor) randomSwatch.classList.add('active');
      randomSwatch.onclick = async (e) => {
        e.stopPropagation();
        menu.remove();
        await collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.pinColor`]: "" });
      };
      swatchRow.appendChild(randomSwatch);
      menu.appendChild(swatchRow);

      const sep1 = document.createElement('div');
      sep1.classList.add('ib-context-separator');
      menu.appendChild(sep1);

      // ── Connections ──────────────────────────────────────────────────────────
      const connLabel = document.createElement('div');
      connLabel.classList.add('ib-context-section-label');
      connLabel.innerHTML = '<i class="fas fa-link"></i> Connections';
      menu.appendChild(connLabel);

      const connections = noteData.connections || [];

      if (connections.length > 0) {
        connections.forEach((conn, i) => {
          const targetFlags = this.document.parent.drawings.get(conn.targetId)?.flags[MODULE_ID];   // on any level
          const rawText = plainText(handoutTextOf(targetFlags) || targetFlags?.text || targetFlags?.title)
            .replace(/<[^>]*>/g, '').trim();
          const targetLabel = rawText.slice(0, 22) || `Note (${conn.targetId.slice(0, 6)}…)`;

          const row = document.createElement('div');
          row.classList.add('ib-connection-row');

          // Color swatch — clicking opens the hidden native color picker
          const colorSwatch = document.createElement('div');
          colorSwatch.classList.add('ib-connection-color-swatch');
          colorSwatch.style.background = conn.color || '#FF0000';
          colorSwatch.title = 'Change yarn color';

          const colorInput = document.createElement('input');
          colorInput.type = 'color';
          colorInput.value = conn.color || '#FF0000';
          colorInput.classList.add('ib-connection-color-input');
          colorInput.onchange = async (e) => {
            e.stopPropagation();
            const updatedConns = connections.map((c, idx) =>
              idx === i ? { ...c, color: colorInput.value } : c
            );
            await collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.connections`]: updatedConns });
            drawAllConnectionLines();
            menu.remove();
          };
          colorSwatch.appendChild(colorInput);
          colorSwatch.onclick = (e) => { e.stopPropagation(); colorInput.click(); };

          // Target label
          const nameEl = document.createElement('span');
          nameEl.classList.add('ib-connection-name');
          nameEl.textContent = targetLabel;

          // Remove this single connection
          const removeBtn = document.createElement('button');
          removeBtn.classList.add('ib-connection-remove-btn');
          removeBtn.innerHTML = '<i class="fas fa-times"></i>';
          removeBtn.title = 'Remove this connection';
          removeBtn.onclick = async (e) => {
            e.stopPropagation();
            const updatedConns = connections.filter((_, idx) => idx !== i);
            await collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.connections`]: updatedConns });
            drawAllConnectionLines();
            menu.remove();
          };

          row.appendChild(colorSwatch);
          row.appendChild(nameEl);
          row.appendChild(removeBtn);
          menu.appendChild(row);
        });
      } else {
        const noConn = document.createElement('div');
        noConn.classList.add('ib-context-empty');
        noConn.textContent = 'No connections yet';
        menu.appendChild(noConn);
      }

      // Add Connection — enters connection-creation mode from this pin
      const addConnOption = document.createElement('div');
      addConnOption.innerHTML = '<i class="fas fa-plus"></i> Add Connection';
      addConnOption.classList.add('ib-context-menu-item');
      addConnOption.onclick = (e) => {
        e.stopPropagation();
        menu.remove();
        beginConnectionFrom(self);
      };
      menu.appendChild(addConnOption);

      // Reset Pin — only shown when the pin was moved (Shift-drag) or resized (Alt-drag)
      if (noteData.type !== "pin" && (noteData.pinOffsetX || noteData.pinOffsetY || (noteData.pinScale ?? 1) !== 1)) {
        const resetPinOption = document.createElement('div');
        resetPinOption.innerHTML = '<i class="fas fa-rotate-left"></i> Reset Pin';
        resetPinOption.classList.add('ib-context-menu-item');
        resetPinOption.onclick = async (e) => {
          e.stopPropagation();
          menu.remove();
          await collaborativeUpdate(noteId, {
            [`flags.${MODULE_ID}.pinOffsetX`]: 0,
            [`flags.${MODULE_ID}.pinOffsetY`]: 0,
            [`flags.${MODULE_ID}.pinScale`]: 1,
          });
        };
        menu.appendChild(resetPinOption);
      }

      // Remove All Connections (only shown when there are some)
      if (hasConnections(this.document)) {
        const removeAllOption = document.createElement('div');
        removeAllOption.innerHTML = '<i class="fas fa-cut"></i> Remove All Connections';
        removeAllOption.classList.add('ib-context-menu-item', 'ib-context-menu-item-danger');
        removeAllOption.onclick = async (e) => {
          e.stopPropagation();
          menu.remove();
          const confirmed = await foundry.applications.api.DialogV2.confirm({
            window: { title: "Remove All Connections" },
            content: `<p>Remove ALL yarn connections on this note?</p>`,
            rejectClose: false,
            modal: true
          });
          if (!confirmed) return;
          await Promise.all([
            collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.connections`]: [] }),
            updateIncomingConnections(noteId, () => null)
          ]);
          drawAllConnectionLines();
          ui.notifications.info("All related connections removed.");
        };
        menu.appendChild(removeAllOption);
      }

      const sep2 = document.createElement('div');
      sep2.classList.add('ib-context-separator');
      menu.appendChild(sep2);

      // ── Convert To ───────────────────────────────────────────────────────────
      const convertLabel = document.createElement('div');
      convertLabel.classList.add('ib-context-section-label');
      convertLabel.innerHTML = '<i class="fas fa-exchange-alt"></i> Convert to…';
      menu.appendChild(convertLabel);

      const convertTypes = [
        { id: 'sticky',   label: 'Sticky Note',  icon: 'fas fa-sticky-note' },
        { id: 'photo',    label: 'Photo Note',   icon: 'fa-solid fa-camera-polaroid' },
        { id: 'index',    label: 'Index Card',   icon: 'fa-regular fa-subtitles' },
        { id: 'list',     label: 'List',         icon: 'fa-solid fa-list-check' },
        { id: 'handout',  label: 'Handout',      icon: 'fas fa-image' },
        { id: 'media',    label: 'Audio Note',   icon: 'fas fa-cassette-tape' },
      ];
      convertTypes.forEach(ct => {
        const convertOption = document.createElement('div');
        convertOption.innerHTML = `<i class="${ct.icon}"></i> ${ct.label}`;
        convertOption.classList.add('ib-context-menu-item');
        convertOption.onclick = (e) => {
          e.stopPropagation();
          menu.remove();
          self._convertToNoteType(ct.id);
        };
        menu.appendChild(convertOption);
      });

      this._addLevelsMenu(menu);

      const sep3 = document.createElement('div');
      sep3.classList.add('ib-context-separator');
      menu.appendChild(sep3);

      // ── Delete ───────────────────────────────────────────────────────────────
      const deleteOption = document.createElement('div');
      deleteOption.innerHTML = '<i class="fas fa-trash"></i> Delete';
      deleteOption.classList.add('ib-context-menu-item', 'ib-context-menu-item-danger');
      deleteOption.onclick = async (e) => {
        e.stopPropagation();
        menu.remove();
        const confirmed = await foundry.applications.api.DialogV2.confirm({
          window: { title: "Delete Pin" },
          content: `<p>Are you sure you want to delete this pin?</p>`,
          rejectClose: false,
          modal: true
        });
        if (confirmed) await collaborativeDelete(noteId);
      };
      menu.appendChild(deleteOption);

      showContextMenu(menu, x, y);
      const closeMenu = (e) => {
        if (!menu.contains(e.target)) {
          menu.remove();
          document.removeEventListener('mousedown', closeMenu);
          window.removeEventListener('wheel', closeMenu);
        }
      };
      setTimeout(() => {
        document.addEventListener('mousedown', closeMenu);
        window.addEventListener('wheel', closeMenu);
      }, 100);
      return;
    }

    const editOption = document.createElement('div');
    editOption.innerHTML = '<i class="fas fa-edit"></i> Edit';
    editOption.classList.add('ib-context-menu-item');
    editOption.onclick = (e) => {
      e.stopPropagation();
      this.document.sheet.render(true);
      menu.remove();
    };

    const mediaMode = noteData.type === "media" ? mediaModeOf(noteData) : null;
    const isVideoMedia = mediaMode === "video" && !!noteData.videoPath;
    const isAudioMedia = mediaMode === "audio" && !!noteData.audioPath;

    // Audio-media-specific options (existing cassette notes)
    if (isAudioMedia) {
      const appId = `note-preview-${this.document.id}`;
      const app = foundry.applications.instances.get(appId);
      const audioEl = app?.element?.querySelector('.local-audio-player');
      const isAppPlaying = audioEl && !audioEl.paused;
      const isLegacyPlaying = Array.from(game.audio.playing.values()).some(s => s.src === noteData.audioPath);
      const isPlaying = isAppPlaying || isLegacyPlaying;

      const playMeOption = document.createElement('div');
      if (isPlaying) {
        playMeOption.innerHTML = '<i class="fas fa-stop"></i> Stop for Me';
        playMeOption.onclick = (e) => {
          e.stopPropagation();
          if (audioEl) audioEl.pause();
          Array.from(game.audio.playing.values())
            .filter(s => s.src === noteData.audioPath)
            .forEach(s => s.stop());
          menu.remove();
        };
      } else {
        playMeOption.innerHTML = '<i class="fas fa-volume-up"></i> Play for Me';
        playMeOption.onclick = (e) => {
          e.stopPropagation();
          new NotePreviewer(this.document).render(true, { autoplay: true });
          menu.remove();
        };
      }
      playMeOption.classList.add('ib-context-menu-item');
      menu.appendChild(playMeOption);

      if (game.user.isGM) {
        const isGlobalActive = activeGlobalSounds.has(noteData.audioPath) && activeGlobalSounds.get(noteData.audioPath).playing;
        const playAllOption = document.createElement('div');
        if (isGlobalActive) {
          playAllOption.innerHTML = '<i class="fas fa-stop"></i> Stop for All';
          playAllOption.onclick = (e) => {
            e.stopPropagation();
            if (app) {
              const globalBtn = app.element.querySelector('.global-toggle');
              if (globalBtn?.classList.contains('active')) { globalBtn.click(); menu.remove(); return; }
            }
            if (socket) {
              socket.emit(SOCKET_NAME, { action: "stopAudio", audioPath: noteData.audioPath, senderId: game.user.id });
              const sound = activeGlobalSounds.get(noteData.audioPath);
              if (sound) { sound.stop(); activeGlobalSounds.delete(noteData.audioPath); }
            }
            menu.remove();
          };
        } else {
          playAllOption.innerHTML = '<i class="fas fa-broadcast-tower"></i> Play for All';
          playAllOption.onclick = (e) => {
            e.stopPropagation();
            new NotePreviewer(this.document).render(true, { autobroadcast: true });
            menu.remove();
          };
        }
        playAllOption.classList.add('ib-context-menu-item');
        menu.appendChild(playAllOption);
      }
    }

    // Video-media-specific options
    if (isVideoMedia) {
      const videoPlayOption = document.createElement('div');
      videoPlayOption.innerHTML = '<i class="fas fa-play"></i> Play Video';
      videoPlayOption.classList.add('ib-context-menu-item');
      videoPlayOption.onclick = (e) => {
        e.stopPropagation();
        new VideoPlayer(this.document).render(true);
        menu.remove();
      };
      menu.appendChild(videoPlayOption);

      if (game.user.isGM) {
        const isBroadcasting = activeVideoBroadcasts.has(this.document.id);
        const broadcastOption = document.createElement('div');
        if (isBroadcasting) {
          broadcastOption.innerHTML = '<i class="fas fa-stop"></i> Stop Broadcast';
          broadcastOption.onclick = (e) => {
            e.stopPropagation();
            const playerAppId = `video-player-${this.document.id}`;
            const playerApp = foundry.applications.instances.get(playerAppId);
            if (playerApp) playerApp._stopBroadcast();
            else if (socket) socket.emit(SOCKET_NAME, { action: "stopVideoBroadcast", drawingId: this.document.id, senderId: game.user.id });
            menu.remove();
          };
        } else {
          broadcastOption.innerHTML = '<i class="fas fa-broadcast-tower"></i> Open for All';
          broadcastOption.onclick = (e) => {
            e.stopPropagation();
            const playerApp = new VideoPlayer(this.document);
            playerApp.render(true);
            setTimeout(() => playerApp._startBroadcast(), 300);
            menu.remove();
          };
        }
        broadcastOption.classList.add('ib-context-menu-item');
        menu.appendChild(broadcastOption);
      }
    }

    const viewOption = document.createElement('div');
    viewOption.innerHTML = '<i class="fas fa-magnifying-glass"></i> View';
    viewOption.classList.add('ib-context-menu-item');
    viewOption.onclick = (e) => {
      e.stopPropagation();
      if (isVideoMedia) {
        new VideoPlayer(this.document).render(true);
      } else {
        new NotePreviewer(this.document).render(true);
      }
      menu.remove();
    };

    const removeConnectionsOption = document.createElement('div');
    removeConnectionsOption.innerHTML = '<i class="fas fa-cut"></i> Remove Connections';
    removeConnectionsOption.classList.add('ib-context-menu-item');
    removeConnectionsOption.onclick = async (e) => {
      e.stopPropagation();
      menu.remove();

      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: { title: "Remove All Connections" },
        content: `<p>Are you sure you want to remove ALL yarn connections connected to this note (incoming and outgoing)?</p>`,
        rejectClose: false,
        modal: true
      });

      if (confirm) {
        const noteId = this.document.id;

        await Promise.all([
          // Clear outgoing connections (from this note to others)
          collaborativeUpdate(noteId, { [`flags.${MODULE_ID}.connections`]: [] }),
          // Clear incoming connections (from other notes to this one)
          updateIncomingConnections(noteId, () => null)
        ]);

        drawAllConnectionLines();
        ui.notifications.info("All related connections removed.");
      }
    };

    menu.appendChild(editOption);
    menu.appendChild(viewOption);

    // List notes: add an item for everyone; the GM hides / reveals the item clicked
    if (noteData.type === "list") {
      const timeline = listStyleOf(noteData) === "timeline";
      const addOption = document.createElement('div');
      addOption.innerHTML = `<i class="fas fa-plus"></i> ${timeline ? "Add Event" : "Add Item"}`;
      addOption.classList.add('ib-context-menu-item');
      addOption.onclick = async (e) => {
        e.stopPropagation();
        menu.remove();
        const { promptListItem } = await import("../apps/list-item-dialog.js");
        await promptListItem(this.document);
      };
      menu.appendChild(addOption);

      if (game.user.isGM && listRow) {
        const noun = timeline ? "Event" : "Item";
        const choices = [
          { vis: "hidden", icon: "fa-eye-slash",    label: `Hide ${noun}` },
          ...(timeline ? [{ vis: "date", icon: "fa-calendar-day", label: "Show Date Only" }] : []),
          { vis: "shown",  icon: "fa-eye",          label: `Reveal ${noun}` },
        ];
        for (const choice of choices) {
          if (choice.vis === listRow.vis) continue;
          const visOption = document.createElement('div');
          visOption.innerHTML = `<i class="fas ${choice.icon}"></i> ${choice.label}`;
          visOption.classList.add('ib-context-menu-item');
          visOption.onclick = async (e) => {
            e.stopPropagation();
            menu.remove();
            await setListItemVisibility(this.document, listRow.key, choice.vis);
          };
          menu.appendChild(visOption);
        }
      }
    }

    if (game.user.isGM) {
      const isHidden = this.document.hidden;
      const toggleVisOption = document.createElement('div');
      toggleVisOption.innerHTML = isHidden
        ? '<i class="fas fa-eye"></i> Reveal to Players'
        : '<i class="fas fa-eye-slash"></i> Hide from Players';
      toggleVisOption.classList.add('ib-context-menu-item');
      toggleVisOption.onclick = async (e) => {
        e.stopPropagation();
        menu.remove();
        await this.document.update({ hidden: !isHidden });
      };
      menu.appendChild(toggleVisOption);
      this._addLevelsMenu(menu);

      // A note made before its asset was in Case Files: put it in (with the other
      // selected notes, when this one is selected), so it reveals with its entry.
      // A note with no source but the same picture as an entry (e.g. a "???" photo whose
      // entry was removed and added again) is offered that entry first, so the asset
      // isn't in Case Files twice; "New Entry" stays for a note that really is new.
      const similar = similarEntries(this.document);
      const addNew = async () => {
        const notes = this.controlled
          ? (getBoardLayer()?.controlled ?? []).map(p => p.document)
          : [this.document];
        const added = await addNotes(notes);
        ui.notifications.info(added
          ? `Investigation Board: ${added} ${added === 1 ? "entry" : "entries"} added to Case Files.`
          : "Investigation Board: already in Case Files.");
      };
      if (similar.length) {
        const addItem = document.createElement('div');
        addItem.classList.add('ib-context-menu-item', 'ib-has-submenu');
        addItem.innerHTML = '<i class="fas fa-box-archive"></i><span style="flex:1">Add to Case Files</span><i class="fas fa-caret-right"></i>';
        const submenu = document.createElement('div');
        submenu.classList.add('ib-submenu');
        addItem.appendChild(submenu);
        for (const entry of similar) {
          const item = document.createElement('div');
          item.classList.add('ib-context-menu-item');
          item.innerHTML = '<i class="fas fa-link"></i> ';
          item.append(entry.label);   // text node: labels are never parsed as HTML
          item.onclick = async (e) => {
            e.stopPropagation();
            menu.remove();
            if (await attachNotes(entry.id, [this.document])) {
              ui.notifications.info(`Investigation Board: note joined "${entry.label}" in Case Files.`);
            }
          };
          submenu.appendChild(item);
        }
        if (canAddNote(this.document)) {
          const sep = document.createElement('div');
          sep.classList.add('ib-context-separator');
          submenu.appendChild(sep);
          const newItem = document.createElement('div');
          newItem.classList.add('ib-context-menu-item');
          newItem.innerHTML = '<i class="fas fa-plus"></i> New Entry';
          newItem.onclick = async (e) => {
            e.stopPropagation();
            menu.remove();
            await addNew();
          };
          submenu.appendChild(newItem);
        }
        menu.appendChild(addItem);
      } else if (canAddNote(this.document)) {
        const addOption = document.createElement('div');
        addOption.innerHTML = '<i class="fas fa-box-archive"></i> Add to Case Files';
        addOption.classList.add('ib-context-menu-item');
        addOption.onclick = async (e) => {
          e.stopPropagation();
          menu.remove();
          await addNew();
        };
        menu.appendChild(addOption);
      }
    }

    // Linked Object Option
    {
      const uuid = openableUuid(noteData);
      if (uuid && canOpenLinked(uuid)) {
        const linkOption = document.createElement('div');
        linkOption.innerHTML = `<i class="fas fa-link"></i> Open`;
        linkOption.classList.add('ib-context-menu-item');
        linkOption.onclick = async (e) => {
          e.stopPropagation();
          menu.remove();
          await openLinkedDocument(uuid);
        };
        menu.appendChild(linkOption);
      }
    }

    const deleteOption = document.createElement('div');
    deleteOption.innerHTML = '<i class="fas fa-trash"></i> Delete';
    deleteOption.classList.add('ib-context-menu-item');
    deleteOption.onclick = async (e) => {
      e.stopPropagation();
      menu.remove();

      const confirm = await foundry.applications.api.DialogV2.confirm({
        window: { title: "Delete Note" },
        content: `<p>Are you sure you want to delete this note?</p>`,
        rejectClose: false,
        modal: true
      });

      if (confirm) {
        await collaborativeDelete(this.document.id);
      }
    };

    // Photo ↔ handout: same picture, other frame. In place, so connections, link,
    // stamp and Case Files tracking all stay with the note.
    if (noteData.type === "photo" || noteData.type === "handout") {
      const toHandout = noteData.type === "photo";
      const frameOption = document.createElement('div');
      frameOption.innerHTML = toHandout
        ? '<i class="fas fa-image"></i> Show as Handout'
        : '<i class="fa-solid fa-camera-polaroid"></i> Show as Photo';
      frameOption.classList.add('ib-context-menu-item');
      frameOption.onclick = async (e) => {
        e.stopPropagation();
        menu.remove();
        const { swapNoteFrame } = await import("../utils/creation-utils.js");
        await swapNoteFrame(this.document);
      };
      menu.appendChild(frameOption);
    }

    const STAMPABLE_TYPES = ["photo", "document", "index", "handout", "list"];
    if (STAMPABLE_TYPES.includes(noteData.type)) {
      const stampItem = document.createElement('div');
      stampItem.classList.add('ib-context-menu-item', 'ib-has-submenu');
      stampItem.innerHTML = '<i class="fas fa-stamp"></i><span style="flex:1">Stamp</span><i class="fas fa-caret-right"></i>';

      const submenu = document.createElement('div');
      submenu.classList.add('ib-submenu');
      stampItem.appendChild(submenu);

      // Populate stamp options asynchronously — fast enough before hover fires
      // The theme's own names for its stamp art (Sci-Fi: "Encrypted"...), only while its
      // folder is in use; otherwise the prettified file name ("x-mark.webp" → "X Mark").
      const theme = getActiveTheme();
      const themeLabels = trimSlash(game.settings.get(MODULE_ID, "stampImagesFolder")) === trimSlash(theme.stampFolder)
        ? (theme.stampLabels ?? {}) : {};
      getAvailableStampFiles().then(files => {
        files.forEach(filename => {
          const label = themeLabels[filename]
            ?? filename.replace(/\.(webp|png)$/i, '').replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
          const item = document.createElement('div');
          item.classList.add('ib-context-menu-item');
          item.innerHTML = `<i class="fas fa-stamp"></i> ${label}`;
          if (noteData.stamp?.key === filename) item.classList.add('ib-active');
          item.onclick = async (e) => {
            e.stopPropagation();
            menu.remove();
            // The X crosses the whole note: centred, barely tilted. Word stamps land where
            // the menu was opened, at a looser angle.
            const isX = filename === "x-mark.webp";
            const tilt = isX ? 5 : 20;
            const rotation = (Math.random() * tilt * 2) - tilt;
            await collaborativeUpdate(this.document.id, {
              [`flags.${MODULE_ID}.stamp`]: { key: filename, rotation, offsetX: isX ? 0 : stampOffsetX, offsetY: isX ? 0 : stampOffsetY }
            });
          };
          submenu.appendChild(item);
        });

        const sep = document.createElement('div');
        sep.classList.add('ib-context-separator');
        submenu.appendChild(sep);

        const removeStampItem = document.createElement('div');
        removeStampItem.classList.add('ib-context-menu-item');
        removeStampItem.innerHTML = '<i class="fas fa-times"></i> Remove Stamp';
        removeStampItem.onclick = async (e) => {
          e.stopPropagation();
          menu.remove();
          await collaborativeUpdate(this.document.id, {
            [`flags.${MODULE_ID}.stamp`]: null
          });
        };
        submenu.appendChild(removeStampItem);
      });

      menu.appendChild(stampItem);
    }

    if (hasConnections(this.document)) menu.appendChild(removeConnectionsOption);
    menu.appendChild(deleteOption);
    showContextMenu(menu, x, y);

    // Close menu when clicking elsewhere or scrolling
    const closeMenu = (e) => {
      if (!menu.contains(e.target)) {
        menu.remove();
        document.removeEventListener('mousedown', closeMenu);
        window.removeEventListener('wheel', closeMenu);
      }
    };
    
    // Delay adding the listener to avoid immediate closing if the right-click event bubbles
    setTimeout(() => {
      document.addEventListener('mousedown', closeMenu);
      window.addEventListener('wheel', closeMenu);
    }, 100);
  }

  // Ensure sprites are created when the drawing is first rendered.
  async draw() {
    await super.draw();
    // Only apply IB-specific rendering to IB notes. Regular drawings must not
    // have their rendering overridden by this module.
    if (!this.document.flags[MODULE_ID]?.type) return this;

    this.element?.setAttribute("data-investigation-note", "true");

    // Patch this.controls._refresh (created fresh each draw() by Foundry) so that
    // our per-handle visibility is reapplied after every Foundry controls refresh.
    // This prevents position/rotation updates from resetting handle visibility.
    const noteType = this.document.flags[MODULE_ID]?.type;
    if (this.controls && noteType && noteType !== "handout" && noteType !== "pin") {
      const originalRefresh = this.controls._refresh.bind(this.controls);
      const self = this;
      this.controls._refresh = function() {
        originalRefresh();
        if (game.settings.get(MODULE_ID, "showSelectionControls")) {
          self._applyHandleVisibility();
        }
      };
    }

    await this._updateSprites();
    import("./connection-manager.js").then(m => m.requestGlobalRedraw());
    return this;
  }

  // Ensure sprites update correctly on refresh.
  async refresh() {
    await super.refresh();
    // Only apply IB-specific rendering to IB notes.
    if (!this.document.flags[MODULE_ID]?.type) return this;

    this.element?.setAttribute("data-investigation-note", "true");
    await this._updateSprites();
    import("./connection-manager.js").then(m => m.requestGlobalRedraw());
    return this;
  }

  async _updateSprites() {
    // Guard against concurrent execution. If a call is already in progress, queue one
    // re-run for when it finishes so the latest data is always applied.
    if (this._spriteUpdateRunning) {
      this._spriteUpdateQueued = true;
      return;
    }
    this._spriteUpdateRunning = true;
    try {
      await this._doUpdateSprites();
    } finally {
      this._spriteUpdateRunning = false;
      if (this._spriteUpdateQueued) {
        this._spriteUpdateQueued = false;
        this._updateSprites();
      }
    }
  }

  /**
   * Load (or destroy) the pin sprite for this note.
   *
   * The global "pinColor" setting controls visibility:
   *   "none"   → destroy any existing sprite and bail out.
   *   "random" → deterministically pick an image from the pin folder based
   *              on the drawing ID (same result on every client); the GM
   *              client persists the choice to the note's flags so it stays
   *              stable even if the folder contents later change.
   *
   * The per-note flag `noteData.pinColor` stores the bare filename
   * (e.g. "redPin.webp").  resolvePinImage() prepends the configured
   * folder at render time, so switching the folder setting instantly
   * re-resolves every note without touching flag data.
   *
   * @param {object} noteData  The investigation-board flags for this drawing.
   */
  async _loadPinTexture(noteData) {
    const pinSetting = game.settings.get(MODULE_ID, "pinColor");

    // Global "none" OR per-note "none" — destroy sprite for this note
    if (pinSetting === "none" || noteData.pinColor === "none") {
      if (this.pinSprite) {
        if (this.pinSprite.parent) this.pinSprite.parent.removeChild(this.pinSprite);
        this.pinSprite.destroy();
        this.pinSprite = null;
      }
      return;
    }

    if (!this.pinSprite || this.pinSprite.destroyed) {
      if (this.pinSprite) this.pinSprite.destroy();
      this.pinSprite = new PIXI.Sprite();
    }

    let pinFilename = noteData.pinColor;
    if (!pinFilename) {
      // Deterministic "random": hash the drawing ID into the sorted file list
      // so every client resolves the same pin without waiting on a flag write.
      const files = await getAvailablePinFiles();
      pinFilename = pickPinFileForDrawing(this.document.id, files);
      if (!pinFilename) return;
      // Persist from the GM client only — avoids N clients racing to write
      // different values through the socket on first render.
      if (game.user.isGM) {
        await collaborativeUpdate(this.document.id, { [`flags.${MODULE_ID}.pinColor`]: pinFilename });
      }
    }

    const pinImage = resolvePinImage(pinFilename);
    try {
      const texture = await PIXI.Assets.load(pinImage);
      if (texture && this.pinSprite && !this.pinSprite.destroyed) {
        this.pinSprite.texture = texture;
      }
    } catch (err) {
      warnTextureLoadFailedOnce("pin texture", pinImage, err);
    }
  }

  async _loadStampTexture(noteData) {
    const STAMPABLE_TYPES = ["photo", "document", "index", "handout", "list"];
    const stamp = noteData.stamp;

    if (!STAMPABLE_TYPES.includes(noteData.type) || !stamp?.key) {
      if (this.stampSprite && !this.stampSprite.destroyed) {
        if (this.stampSprite.parent) this.stampSprite.parent.removeChild(this.stampSprite);
        this.stampSprite.destroy({ children: true });
        this.stampSprite = null;
      }
      return;
    }

    // The stamp is a fill (the image in the stamp tint) over a stroke (the same image
    // copied around it in a contrasting shade of the tint), so it reads on dark
    // panels and white paper alike. The container's AlphaFilter fades the whole
    // stamp as one, so the stroke doesn't show through the fill.
    if (!this.stampSprite || this.stampSprite.destroyed) {
      this.stampSprite = new PIXI.Container();
      this.stampSprite.filters = [new PIXI.AlphaFilter(0.85)];
      const stroke = new PIXI.Container();
      for (let i = 0; i < 8; i++) {
        const copy = new PIXI.Sprite();
        copy.anchor.set(0.5);
        copy._ibAngle = (i * Math.PI) / 4;
        stroke.addChild(copy);
      }
      const fill = new PIXI.Sprite();
      fill.anchor.set(0.5);
      this.stampSprite.addChild(stroke, fill);
      this.stampSprite._ibStroke = stroke;
      this.stampSprite._ibFill = fill;
    }
    const { _ibStroke: stroke, _ibFill: fill } = this.stampSprite;

    const w = this.document.shape.width || 200;
    const h = this.document.shape.height || 200;
    const rot = ((stamp.rotation ?? 0) * Math.PI) / 180;

    // Only reload texture when the stamp image actually changed
    if (this.stampSprite._ibStampKey !== stamp.key) {
      const stampPath = resolveStampImage(stamp.key);
      try {
        const texture = await PIXI.Assets.load(stampPath);
        if (!texture || !this.stampSprite || this.stampSprite.destroyed) return;
        fill.texture = texture;
        for (const copy of stroke.children) copy.texture = texture;
        this.stampSprite._ibStampKey = stamp.key;
      } catch (err) {
        warnTextureLoadFailedOnce("stamp", stampPath, err);
        return;
      }
    }

    if (!this.stampSprite || this.stampSprite.destroyed) return;

    // Fit the stamp inside a box that is a share of the note's width and height, so a
    // wide stamp spans the note instead of being limited by its shorter side.
    const STAMP_SIZES = { 'x-mark.webp': 0.70 };
    const share = STAMP_SIZES[stamp.key] ?? 0.55;
    const tex = fill.texture;
    const fit = Math.min((w * share) / tex.width, (h * share) / tex.height);
    this.stampSprite.scale.set(fit);
    this.stampSprite.rotation = rot;

    // Stroke width in note units, turned into texture pixels (the container is scaled).
    const strokeWidth = Math.max(1, Math.min(w, h) * 0.0035) / fit;
    for (const copy of stroke.children) {
      copy.position.set(Math.cos(copy._ibAngle) * strokeWidth, Math.sin(copy._ibAngle) * strokeWidth);
    }

    let tint;
    try { tint = game.settings.get(MODULE_ID, "stampTint") || DEFAULT_STAMP_TINT; }
    catch(e) { tint = DEFAULT_STAMP_TINT; }
    const { fill: fillColor, stroke: strokeColor } = themeStampColors(stamp.key, tint) ?? stampColors(tint);
    fill.tint = fillColor;
    for (const copy of stroke.children) copy.tint = strokeColor;

    // Clamp center using the actual rotated bounding box so the stamp never
    // escapes the note edges regardless of tilt or aspect ratio.
    const halfSprW = (tex.width * fit) / 2;
    const halfSprH = (tex.height * fit) / 2;
    const aabbHalfW = halfSprW * Math.abs(Math.cos(rot)) + halfSprH * Math.abs(Math.sin(rot));
    const aabbHalfH = halfSprW * Math.abs(Math.sin(rot)) + halfSprH * Math.abs(Math.cos(rot));
    const cx = Math.max(-w / 2 + aabbHalfW, Math.min(w / 2 - aabbHalfW, stamp.offsetX ?? 0));
    const cy = Math.max(-h / 2 + aabbHalfH, Math.min(h / 2 - aabbHalfH, stamp.offsetY ?? 0));
    this.stampSprite.position.set(w / 2 + cx, h / 2 + cy);

    // Re-add only if not already the topmost child — avoids render tree churn on every refresh
    if (this.shape.children.at(-1) !== this.stampSprite) {
      if (this.stampSprite.parent) this.stampSprite.parent.removeChild(this.stampSprite);
      this.shape.addChild(this.stampSprite);
    }
  }

  async _doUpdateSprites() {
    if (!this.shape) return;
    const noteData = this.document.flags[MODULE_ID];
    if (!noteData) return;

    // A note whose type changed in place (the photo ↔ handout frame swap) rebuilds its
    // sprites from scratch: each layout reuses whatever sprites it finds, so leftovers
    // would keep the old layout's shadow and stacking (a polaroid drawn over its photo).
    if (this._ibLayoutType && this._ibLayoutType !== noteData.type) {
      for (const key of ["bgShadow", "bgSprite", "photoImageSprite", "photoMask", "noteText", "circleMarks", "stampSprite"]) {
        const sprite = this[key];
        if (!sprite) continue;
        sprite.parent?.removeChild(sprite);
        if (!sprite.destroyed) sprite.destroy({ children: true });
        this[key] = null;
      }
    }
    this._ibLayoutType = noteData.type;

    // Destroy document-only sprites when the note is no longer a document note
    if (noteData.type !== "document") {
      if (this.docTitleText && !this.docTitleText.destroyed) {
        this.shape.removeChild(this.docTitleText);
        this.docTitleText.destroy();
        this.docTitleText = null;
      }
      if (this.docBodyText && !this.docBodyText.destroyed) {
        this.shape.removeChild(this.docBodyText);
        this.docBodyText.destroy();
        this.docBodyText = null;
      }
    }

    // Destroy list-only sprites when the note is no longer a list
    if (noteData.type !== "list" && this.listContainer) {
      this.listContainer.parent?.removeChild(this.listContainer);
      if (!this.listContainer.destroyed) this.listContainer.destroy({ children: true });
      this.listContainer = null;
      this.listHover = null;
      this._listRows = [];
      this._listHoverKey = null;
    }

    // LIST NOTE LAYOUT (white paper, centred title, ticked-off items)
    if (noteData.type === "list") {
      await this._drawListNote(noteData);
      return;
    }

    const isPhoto = noteData.type === "photo";
    const isIndex = noteData.type === "index";
    const isHandout = noteData.type === "handout";
    const isMedia = noteData.type === "media";

    // MEDIA NOTE LAYOUT (Cassette tape or VHS tape)
    if (isMedia) {
      const isVideo = isVideoMedia(noteData);
      // isVideoDisplay uses the mediaMode flag so layout/text position is correct even
      // when a video-mode note has no videoPath set yet (isVideo would be false then).
      const isVideoDisplay = mediaModeOf(noteData) === 'video';
      const drawingWidth = this.document.shape.width || 400;
      // Audio cassette ratio: 0.74 (470×350) — VHS tape ratio: 0.571 (875×500)
      const drawingHeight = this.document.shape.height || Math.round(drawingWidth * (isVideo ? 0.571 : 0.74));

      // No background sprite for media (we use photoImageSprite for the cassette)
      if (this.bgSprite) {
        this.shape.removeChild(this.bgSprite);
        this.bgSprite.destroy();
        this.bgSprite = null;
      }

      if (!this.photoImageSprite || !this.photoImageSprite.parent) {
        if (this.photoImageSprite) this.photoImageSprite.destroy();
        this.photoImageSprite = new PIXI.Sprite();
        this.shape.addChild(this.photoImageSprite);
      }

      // --- Cassette Shadow ---
      if (!this.bgShadow) {
        this.bgShadow = new PIXI.Sprite();
        this.shape.addChildAt(this.bgShadow, 0); // Put it behind everything
      }

      const fallbackImage = isVideo ? "modules/investigation-board/assets/video1.webp"
                                     : "modules/investigation-board/assets/cassette1.webp";
      const imagePath = noteData.image || fallbackImage;
      try {
        const texture = await PIXI.Assets.load(imagePath);
        if (texture) {
          // Update shadow
          if (this.bgShadow) {
            this.bgShadow.texture = texture;
            this.bgShadow.width = drawingWidth;
            this.bgShadow.height = drawingHeight;
            try { this.bgShadow.tint = 0x000000; } catch(e) {}
            this.bgShadow.alpha = 0.4;
            this.bgShadow.position.set(6, 6); // Offset shadow
            applyCachedBlurFilter(this.bgShadow, 2);
          }

          if (this.photoImageSprite && this.photoImageSprite.parent) {
            this.photoImageSprite.texture = texture;
            this.photoImageSprite.width = drawingWidth;
            this.photoImageSprite.height = drawingHeight;
            this.photoImageSprite.position.set(0, 0);
            
            this.photoImageSprite.mask = null;
            if (this.photoMask) this.photoMask.visible = false;
            this.photoImageSprite.visible = true;
            this.photoImageSprite.alpha = 1;
          }
        }
      } catch (err) {
        warnTextureLoadFailedOnce("media image", imagePath, err);
      }

      // --- Pin Sprite (managed by updatePins, just load texture here) ---
      await this._loadPinTexture(noteData);

      // Show handwritten label text on cassette (audio) or VHS tape (video) notes.
      // Position differs between the two: cassette label is below the reel window;
      // VHS label spans the upper front face.
      const labelText = noteData.text || "";
      if (labelText) {
        const font = noteData.font || game.settings.get(MODULE_ID, "font");
        const defaultFontSize = isVideoDisplay ? 25 : 18;
        const baseFontSize = noteData.fontSize ?? defaultFontSize;
        const fontBoost = fontBoostOf(font);
        const fontSize = (drawingWidth / 400) * baseFontSize * fontBoost;

        // Label geometry: VHS label is wider and sits higher than a cassette label
        const wrapWidth = isVideoDisplay ? drawingWidth * 0.65 : drawingWidth * 0.50;
        const textX    = drawingWidth / 2;
        const textY    = isVideoDisplay ? drawingHeight * 0.5 : drawingHeight * 0.30;

        const textStyle = new PIXI.TextStyle({
          fontFamily: font,
          fontSize,
          fill: resolveInk(noteData.textColor),
          wordWrap: true,
          wordWrapWidth: wrapWidth,
          align: "center",
        });

        if (!this.noteText || this.noteText.destroyed) {
          this.noteText = new PIXI.Text(labelText, textStyle);
          this.noteText.anchor.set(0.5);
          this.shape.addChild(this.noteText);
        } else {
          this.noteText.style = textStyle;
          this.noteText.text = labelText;
        }
        this.noteText.position.set(textX, textY);
        this.noteText.visible = true;
      } else {
        if (this.noteText) this.noteText.visible = false;
      }

      await this._loadStampTexture(noteData);
      return; // Early exit for media notes
    }

    // DOCUMENT NOTE LAYOUT (A4-style parchment/paper with title + body text)
    if (noteData.type === "document") {
      const docW = this.document.shape.width || 595;
      const docH = this.document.shape.height || 842;

      // Destroy photo sprite if present from a previous type
      if (this.photoImageSprite) {
        if (this.photoImageSprite.parent) this.shape.removeChild(this.photoImageSprite);
        this.photoImageSprite.destroy();
        this.photoImageSprite = null;
      }
      if (this.photoMask) this.photoMask.visible = false;

      // Background + shadow
      const docBackgrounds = getActiveTheme().docBackgrounds;
      const bgKey = noteData.docBackground || "parchment";
      const bgImage = (docBackgrounds[bgKey] || docBackgrounds.parchment).path;

      if (!this.bgSprite) {
        this.bgSprite = new PIXI.Sprite();
        this.shape.addChild(this.bgSprite);
      }
      if (!this.bgShadow) {
        this.bgShadow = new PIXI.Sprite();
        this.shape.addChildAt(this.bgShadow, 0);
      }

      try {
        const texture = await PIXI.Assets.load(bgImage);
        if (texture) {
          if (this.bgShadow && !this.bgShadow.destroyed) {
            this.bgShadow.texture = texture;
            this.bgShadow.width = docW;
            this.bgShadow.height = docH;
            try { this.bgShadow.tint = 0x000000; } catch(e) {}
            this.bgShadow.alpha = 0.35;
            this.bgShadow.position.set(8, 8);
            applyCachedBlurFilter(this.bgShadow, 4);
          }
          if (this.bgSprite && !this.bgSprite.destroyed) {
            this.bgSprite.texture = texture;
            this.bgSprite.width = docW;
            this.bgSprite.height = docH;
            this.bgSprite.tint = 0xFFFFFF;
          }
        }
      } catch(err) {
        warnTextureLoadFailedOnce("document background", bgImage, err);
      }

      // Pin sprite
      await this._loadPinTexture(noteData);

      // Text setup
      const font = noteData.font || game.settings.get(MODULE_ID, "font");
      const textColor = resolveInk(noteData.textColor);
      const titleStr = noteData.title || "";
      const layout = docLayout({ width: docW, height: docH, fontSize: noteData.fontSize, hasTitle: !!titleStr });

      // Title
      const titleStyle = new PIXI.TextStyle({
        fontFamily: font,
        fontSize: layout.titleFontSize,
        fill: textColor,
        wordWrap: true,
        wordWrapWidth: layout.bodyWidth,
        align: "center",
      });
      if (!this.docTitleText || this.docTitleText.destroyed) {
        this.docTitleText = new PIXI.Text(titleStr, titleStyle);
        this.docTitleText.anchor.set(0.5, 0);
        this.shape.addChild(this.docTitleText);
      } else {
        this.docTitleText.style = titleStyle;
        this.docTitleText.text = titleStr;
      }
      this.docTitleText.anchor.set(0.5, 0);
      this.docTitleText.visible = !!titleStr;
      this.docTitleText.position.set(docW / 2, layout.margin);

      // Body (HTMLText so bold/italic/alignment from journal pages are preserved). Cleaned
      // here too: notes made up to 6.2.0 kept the journal's own fonts, which the drawn image
      // doesn't have, so their text was measured in one font, drawn in another and cut off.
      const bodyStr = cleanDocHtml(noteData.text);
      const bodyStyle = await docBodyStyle({ font, color: textColor, layout });
      if (!this.docBodyText || this.docBodyText.destroyed) {
        this.docBodyText = new PIXI.HTMLText(bodyStr, bodyStyle);
        this.docBodyText.anchor.set(0, 0);
        this.shape.addChild(this.docBodyText);
        // @pixi/text-html's internal SVG root (`_svgRoot`) is never given an explicit
        // width/height before its very first measurement pass — only the foreignObject
        // inside it gets one (hardcoded 10000x10000 at construction). An un-sized <svg>
        // gets the browser's default intrinsic viewport (300x150 CSS px), which clips
        // the foreignObject's content on that first pass regardless of its own declared
        // size, especially at higher devicePixelRatio (150 * resolution can be well
        // under a real multi-paragraph body's rendered height). Pre-size it directly so
        // the first-ever measurement isn't relying on that browser default. This reaches
        // into a private (underscore) field because there's no public API for it —
        // fragile against a library version bump, but there's no other hook available.
        if (this.docBodyText._svgRoot) {
          this.docBodyText._svgRoot.setAttribute('width', '4000');
          this.docBodyText._svgRoot.setAttribute('height', '8000');
        }
      } else {
        this.docBodyText.style = bodyStyle;
        this.docBodyText.text = bodyStr;
      }
      // PIXI.HTMLText hard-clamps its rendered texture to maxWidth/maxHeight
      // (default 2024px each, in resolution-scaled texture pixels) and silently drops
      // content beyond that — no error, just a console warning. A 14pt multi-paragraph
      // body easily exceeds 2024px of actual texture height on a high-DPI display
      // (resolution > ~2.4x), long before it exceeds the note's logical 842-unit height.
      this.docBodyText.maxWidth = 8000;
      this.docBodyText.maxHeight = 8000;
      this.docBodyText.anchor.set(0, 0);
      this.docBodyText.visible = true;
      this.docBodyText.position.set(layout.margin, layout.bodyTop);

      // PIXI.HTMLText's texture regeneration is async (rasterizes via a data-URI
      // <img>) and its own _render() loop fires it without awaiting it — a stale-
      // update guard means a later updateText() call can abandon an in-flight one,
      // so on a batch creation (multiple document notes at once) which frame's
      // image load actually "wins" is a race, producing inconsistent partial
      // content across runs. Force it to complete here, synchronously from this
      // async function's perspective, so the sprite is fully correct before this
      // method returns instead of depending on the render loop settling right.
      // Never wait on it unbounded: updateText() keeps one onload on its image, so a
      // second call (the render loop's, every frame while dirty) replaces the first
      // call's handler and that promise never resolves. Waiting forever left the note's
      // sprite update "running" for good, and every later change (stamp, text, ink)
      // only queued behind it until the page was reloaded.
      const body = this.docBodyText;
      const drawBody = async () => {
        await body.updateText(false);
        // PIXI hands the picture over without waiting for it: once ready, upload it again,
        // or the note can stay blank until its next change.
        await body.source?.decode().catch(() => {});
        if (!body.destroyed) body.texture?.baseTexture?.update();
      };
      await Promise.race([
        drawBody(),
        new Promise(resolve => setTimeout(resolve, 1500)),
      ]);

      await this._loadStampTexture(noteData);
      return; // Early exit for document notes
    }

    // PIN ONLY LAYOUT
    if (noteData.type === "pin") {
      // No background for pin-only
      if (this.bgSprite) {
        this.shape.removeChild(this.bgSprite);
        this.bgSprite.destroy();
        this.bgSprite = null;
      }
      if (this.bgShadow) {
        this.shape.removeChild(this.bgShadow);
        this.bgShadow.destroy();
        this.bgShadow = null;
      }
      if (this.photoImageSprite) {
        this.shape.removeChild(this.photoImageSprite);
        this.photoImageSprite.destroy();
        this.photoImageSprite = null;
      }

      // --- Pin Sprite (managed by updatePins, just load texture here) ---
      await this._loadPinTexture(noteData);

      // Hide text
      if (this.noteText) this.noteText.visible = false;

      await this._loadStampTexture(noteData);
      return;
    }

    // HANDOUT NOTE LAYOUT (image and/or text, transparent background)
    if (isHandout) {
      const drawingWidth = this.document.shape.width || 400;
      const drawingHeight = this.document.shape.height || 400;

      // No background sprite for handouts (transparent)
      if (this.bgSprite) {
        this.shape.removeChild(this.bgSprite);
        this.bgSprite.destroy();
        this.bgSprite = null;
      }

      // --- User Image (primary content) ---
      // Check if sprite exists and has a valid parent, recreate if orphaned
      if (!this.photoImageSprite || !this.photoImageSprite.parent) {
        // Destroy old sprite if it exists
        if (this.photoImageSprite) {
          try { this.photoImageSprite.destroy(); } catch(e) {}
          this.photoImageSprite = null;
        }
        this.photoImageSprite = new PIXI.Sprite();
        this.shape.addChild(this.photoImageSprite);
      }

      const textOnly = isTextOnly(noteData);
      const imagePath = noteData.image || DEFAULT_HANDOUT_IMAGE;
      if (textOnly) this.photoImageSprite.visible = false;
      else try {
        const texture = await PIXI.Assets.load(imagePath);
        if (texture && this.photoImageSprite && this.photoImageSprite.parent) {
          this.photoImageSprite.texture = texture;

          // Scale image to fit drawing bounds while maintaining aspect ratio
          const textureRatio = texture.width / texture.height;
          const drawingRatio = drawingWidth / drawingHeight;

          if (textureRatio > drawingRatio) {
            // Image is wider - fit to width
            this.photoImageSprite.width = drawingWidth;
            this.photoImageSprite.height = drawingWidth / textureRatio;
          } else {
            // Image is taller - fit to height
            this.photoImageSprite.height = drawingHeight;
            this.photoImageSprite.width = drawingHeight * textureRatio;
          }

          // Center the image within the drawing bounds
          this.photoImageSprite.position.set(
            (drawingWidth - this.photoImageSprite.width) / 2,
            (drawingHeight - this.photoImageSprite.height) / 2
          );

          // Ensure mask is disabled for handouts
          this.photoImageSprite.mask = null;
          if (this.photoMask) this.photoMask.visible = false;

          // Respect document.hidden — players never see it, GM gets dimmed via parent alpha (_getTargetAlpha → 0.4)
          const hiddenForPlayer = this.document.hidden && !game.user.isGM;
          this.photoImageSprite.visible = !hiddenForPlayer;
          this.photoImageSprite.alpha = 1;
          this.photoImageSprite.renderable = !hiddenForPlayer;
        }
      } catch (err) {
        warnTextureLoadFailedOnce("handout image", imagePath, err);
        if (this.photoImageSprite) {
          this.photoImageSprite.texture = PIXI.Texture.EMPTY;
        }
      }

      // --- Pin Sprite (managed by updatePins, just load texture here) ---
      await this._loadPinTexture(noteData);

      // --- Text, straight on the scene (or over the picture) ---
      const text = handoutTextOf(noteData);
      const style = new PIXI.TextStyle({
        ...handoutTextStyle(noteData), align: "center", wordWrap: true, wordWrapWidth: drawingWidth - 2,
      });
      if (text.trim() && (!this.noteText || this.noteText.destroyed)) {
        this.noteText = new PIXI.Text("", style);
        this.shape.addChild(this.noteText);
      }
      if (this.noteText && !this.noteText.destroyed) {
        const drawn = plainText(text);
        this.noteText.visible = !!text.trim();
        this.noteText.anchor.set(0.5);
        this.noteText.style = style;
        this.noteText.text = drawn;
        this.noteText.position.set(drawingWidth / 2, drawingHeight / 2);
        this._drawCircledWords(centredCircles(text, drawn, style), style.fontSize);
      }

      await this._loadStampTexture(noteData);
      return; // Early exit for handout notes
    }
    
    // STANDARD LAYOUT (Modern photo notes, sticky, index, etc.)
    // Use document shape dimensions as the authoritative size — they match the settings
    // at creation time and correctly reflect any subsequent scaling by the user.
    const width = this.document.shape.width
      || (isPhoto
        ? game.settings.get(MODULE_ID, "photoNoteWidth")
        : isIndex
          ? game.settings.get(MODULE_ID, "indexNoteWidth") || 600
          : game.settings.get(MODULE_ID, "stickyNoteWidth"));

    const height = this.document.shape.height
      || (isPhoto
        ? Math.round(width / (225 / 290))
        : isIndex
          ? Math.round(width / (600 / 400))
          : width);
    
    // Background Image: resolved from the active board theme (classic corkboard, sci-fi holo, ...)
    const themeBackgrounds = getActiveTheme().noteBackgrounds;
    const bgImage = isPhoto ? themeBackgrounds.photo
                  : isIndex ? themeBackgrounds.index
                  : themeBackgrounds.sticky;

    if (!this.bgSprite) {
      this.bgSprite = new PIXI.Sprite();
      this.shape.addChild(this.bgSprite);
    }

    // --- Background Shadow ---
    if (!this.bgShadow) {
      this.bgShadow = new PIXI.Sprite();
      this.shape.addChildAt(this.bgShadow, 0); // Behind the background
    }
    
    try {
      const texture = await PIXI.Assets.load(bgImage);
      if (texture) {
        // Update shadow
        if (this.bgShadow && !this.bgShadow.destroyed) {
          this.bgShadow.texture = texture;
          this.bgShadow.width = width;
          this.bgShadow.height = height;
          try { this.bgShadow.tint = 0x000000; } catch(e) {}
          this.bgShadow.alpha = 0.4;
          this.bgShadow.position.set(6, 6);
          applyCachedBlurFilter(this.bgShadow, 3);
        }

        if (this.bgSprite && !this.bgSprite.destroyed) {
          this.bgSprite.texture = texture;
          this.bgSprite.width = width;
          this.bgSprite.height = height;

          // Apply tint for sticky notes
          if (noteData.type === "sticky") {
            const tintColor = noteData.tint || "#ffffff";
            try {
              this.bgSprite.tint = tintColor;
            } catch (e) {
              this.bgSprite.tint = 0xFFFFFF;
            }
          } else {
            this.bgSprite.tint = 0xFFFFFF;
          }
        }
      }
    } catch (err) {
      warnTextureLoadFailedOnce("background texture", bgImage, err);
      if (this.bgSprite) {
        this.bgSprite.texture = PIXI.Texture.EMPTY;
      }
    }
    
    // --- Foreground (User-Assigned) Photo ---
    if (isPhoto) {
      const fgImage = noteData.image || "modules/investigation-board/assets/placeholder.webp";
      if (!this.photoImageSprite || this.photoImageSprite.destroyed) {
        if (this.photoImageSprite) this.photoImageSprite = null;
        this.photoImageSprite = new PIXI.Sprite();
        this.shape.addChild(this.photoImageSprite);
      }
      try {
        const texture = await PIXI.Assets.load(fgImage);
        if (texture && this.photoImageSprite && !this.photoImageSprite.destroyed) {
          this.photoImageSprite.texture = texture;
          
          // Calculate available frame space inside the polaroid
          const widthOffset = width * 0.13333;
          const heightOffset = height * 0.30246;
          const frameWidth = width - widthOffset;
          const frameHeight = height - heightOffset;

          // Use center-top positioning logic
          const textureRatio = texture.width / texture.height;
          const frameRatio = frameWidth / frameHeight;

          let spriteWidth, spriteHeight, offsetX, offsetY;

          if (textureRatio > frameRatio) {
            // Case 1: Image is wider than frame
            // Fit by height, center horizontally
            spriteHeight = frameHeight;
            spriteWidth = frameHeight * textureRatio;
            offsetX = (frameWidth - spriteWidth) / 2; // Center horizontally
            offsetY = 0; // Top aligned
          } else {
            // Case 2: Image is taller than frame (Standard Portrait)
            // Fit by width, crop from bottom
            spriteWidth = frameWidth;
            spriteHeight = frameWidth / textureRatio;
            offsetX = 0; 
            offsetY = 0; // Top aligned - KEEPS HEAD VISIBLE
          }

          // Apply size and position
          this.photoImageSprite.width = spriteWidth;
          this.photoImageSprite.height = spriteHeight;
          this.photoImageSprite.position.set(widthOffset / 2 + offsetX, heightOffset / 2 + offsetY);

          // Apply Mask to clip overflow
          if (!this.photoMask) {
            this.photoMask = new PIXI.Graphics();
            this.shape.addChild(this.photoMask);
          }
          this.photoMask.clear();
          this.photoMask.beginFill(0xffffff);
          this.photoMask.drawRect(widthOffset / 2, heightOffset / 2, frameWidth, frameHeight);
          this.photoMask.endFill();
          this.photoImageSprite.mask = this.photoMask;
          this.photoMask.visible = true;
          this.photoImageSprite.visible = true;
        }
      } catch (err) {
        warnTextureLoadFailedOnce("foreground texture", fgImage, err);
        if (this.photoImageSprite) {
          this.photoImageSprite.texture = PIXI.Texture.EMPTY;
        }
      }
    } else if (this.photoImageSprite) {
      this.photoImageSprite.visible = false;
      if (this.photoMask) this.photoMask.visible = false;
    }
    
    // --- Pin Handling (managed by updatePins, just load texture here) ---
    await this._loadPinTexture(noteData);

    // Default text layout.
    // Font size is anchored to the settings-based note width, NOT the document shape width.
    // This means scaling the note frame (via the scale handle) gives more text area without
    // changing the character size — the user controls size explicitly via the edit panel.
    const settingsWidth = isPhoto
      ? game.settings.get(MODULE_ID, "photoNoteWidth")
      : isIndex
        ? game.settings.get(MODULE_ID, "indexNoteWidth") || 600
        : game.settings.get(MODULE_ID, "stickyNoteWidth");

    const font = noteData.font || game.settings.get(MODULE_ID, "font");
    const defaultFontSize = isIndex ? 9 : game.settings.get(MODULE_ID, "baseFontSize");
    const baseFontSize = noteData.fontSize || defaultFontSize;
    const fontBoost = fontBoostOf(font);
    const fontSize = (settingsWidth / 200) * baseFontSize * fontBoost;
    const textStyle = new PIXI.TextStyle({
      fontFamily: font,
      fontSize: fontSize,
      fill: resolveInk(noteData.textColor),
      wordWrap: true,
      wordWrapWidth: width - 2, // Uses document shape width — scaling adds more wrap space
      align: "center",
    });
    const truncatedText = truncateText(plainText(noteData.text) || "Default Text", font, noteData.type, fontSize, width, height);
    if (!this.noteText || this.noteText.destroyed) {
      this.noteText = new PIXI.Text(truncatedText, textStyle);
      this.noteText.anchor.set(0.5);
      this.shape.addChild(this.noteText);
    } else {
      this.noteText.anchor.set(0.5); // reset in case this sprite was previously used by a document note
      this.noteText.style = textStyle;
      this.noteText.text = truncatedText;
    }
    if (this.noteText && !this.noteText.destroyed) {
      // Offset scales with height so caption stays anchored in the white strip at any note size
      const photoTextOffset = height * (25 / 290);
      this.noteText.position.set(width / 2, isPhoto ? height - photoTextOffset : height / 2);
      this._drawCircledWords(centredCircles(noteData.text, truncatedText, textStyle), fontSize);
    }

    await this._loadStampTexture(noteData);
  }

  /** Circles around words of `noteText`; boxes are relative to its centre. */
  _drawCircledWords(boxes, fontSize) {
    if (!boxes.length && !this.circleMarks) return;
    if (!this.circleMarks || this.circleMarks.destroyed) {
      this.circleMarks = new PIXI.Graphics();
      this.shape.addChild(this.circleMarks);
    }
    this.circleMarks.clear();
    drawCircles(this.circleMarks, boxes, this.noteText.position, fontSize, circleColor(this.document.flags[MODULE_ID]));
  }

  /**
   * List note: the theme's white paper, a centred title, then the items with their
   * marker (bullet, box or number), or for a timeline the date column and a rail with a
   * dot per event. Done items are struck through (bullets, numbers, timeline) or get a
   * check in their box. Hidden items: faded for the GM, absent for players; a date-only
   * event shows players its date and black bars. The text shrinks to fit the page; past
   * the minimum size the rest is cut with "+N more". Rows are kept in `_listRows` for
   * hover/click/right-click.
   */
  async _drawListNote(noteData) {
    const W = this.document.shape.width || 600;
    const H = this.document.shape.height || 780;

    // Sprites of other layouts
    if (this.photoImageSprite) {
      this.photoImageSprite.parent?.removeChild(this.photoImageSprite);
      if (!this.photoImageSprite.destroyed) this.photoImageSprite.destroy();
      this.photoImageSprite = null;
    }
    if (this.photoMask) this.photoMask.visible = false;
    if (this.noteText) this.noteText.visible = false;

    // Background + shadow: the active theme's white paper
    const bgImage = (getActiveTheme().docBackgrounds?.whitepaper ?? DOC_BACKGROUNDS.whitepaper).path;
    if (!this.bgSprite) {
      this.bgSprite = new PIXI.Sprite();
      this.shape.addChild(this.bgSprite);
    }
    if (!this.bgShadow) {
      this.bgShadow = new PIXI.Sprite();
      this.shape.addChildAt(this.bgShadow, 0);
    }
    try {
      const texture = await PIXI.Assets.load(bgImage);
      if (texture) {
        if (this.bgShadow && !this.bgShadow.destroyed) {
          this.bgShadow.texture = texture;
          this.bgShadow.width = W;
          this.bgShadow.height = H;
          try { this.bgShadow.tint = 0x000000; } catch(e) {}
          this.bgShadow.alpha = 0.35;
          this.bgShadow.position.set(8, 8);
          applyCachedBlurFilter(this.bgShadow, 4);
        }
        if (this.bgSprite && !this.bgSprite.destroyed) {
          this.bgSprite.texture = texture;
          this.bgSprite.width = W;
          this.bgSprite.height = H;
          this.bgSprite.tint = 0xFFFFFF;
        }
      }
    } catch (err) {
      warnTextureLoadFailedOnce("list background", bgImage, err);
    }

    await this._loadPinTexture(noteData);
    if (!this.shape || this.shape.destroyed) return;

    // Fresh container for this layout (cheap: a few Text objects per refresh)
    if (!this.listContainer || this.listContainer.destroyed) {
      this.listContainer = new PIXI.Container();
    }
    if (this.listContainer.parent !== this.shape) this.shape.addChild(this.listContainer);
    for (const child of this.listContainer.removeChildren()) child.destroy({ children: true, texture: true });
    this.listHover = new PIXI.Graphics();
    this.listContainer.addChild(this.listHover);

    const font = noteData.font || game.settings.get(MODULE_ID, "font");
    const ink = resolveInk(noteData.textColor);
    const style = listStyleOf(noteData);
    // Drawn without the marks of circled words; `marked` keeps them for the circles
    const items = listItems(noteData).map(item => ({
      ...item, date: plainText(item.date), text: plainText(item.text), marked: item.text, markedDate: item.date,
    }));
    const markedTitle = String(noteData.title ?? "").trim();
    const title = plainText(markedTitle);

    // Same size scale as index cards: anchored to the index width setting, not the
    // note's own width, so scaling the note gives room without changing the text size.
    const refW = game.settings.get(MODULE_ID, "indexNoteWidth") || 600;
    const fontBoost = fontBoostOf(font);
    const nominal = (refW / 200) * (noteData.fontSize || 9) * fontBoost;

    const marginX = Math.round(W * 0.05);
    const top = Math.round(Math.max(55, H * 0.075));   // below the pin
    const bottom = Math.round(H * 0.06);
    const contentW = W - marginX * 2;
    const avail = H - top - bottom;

    const timeline = style === "timeline";
    const isGM = game.user.isGM;
    const maxNumber = items.reduce((n, i) => Math.max(n, i.number ?? 0), 1);

    const layoutAt = (size) => {
      const titleStyle = new PIXI.TextStyle({
        fontFamily: font, fontSize: size * 1.35, fill: ink,
        wordWrap: true, wordWrapWidth: contentW, align: "center",
      });
      const markerStyle = new PIXI.TextStyle({ fontFamily: font, fontSize: size, fill: ink });
      const gap = size * 0.5;
      // Timeline: a date column (as wide as the longest date, at most a third of the
      // page, longer dates wrap), then a rail with a dot per event, then the text.
      let markerW, dateW = 0, railW = 0, dateStyle = null;
      if (timeline) {
        const flat = new PIXI.TextStyle({ fontFamily: font, fontSize: size * 0.9, fill: ink });
        const widest = items.reduce((w, i) => Math.max(w, i.date ? PIXI.TextMetrics.measureText(i.date, flat).width : 0), 0);
        dateW = Math.min(Math.ceil(widest) + 1, contentW * 0.33);
        dateStyle = new PIXI.TextStyle({
          fontFamily: font, fontSize: size * 0.9, fill: ink,
          wordWrap: true, wordWrapWidth: Math.max(10, dateW), align: "right", breakWords: true,
        });
        railW = size * 0.9;
        markerW = (dateW ? dateW + gap : 0) + railW;
      }
      else if (style === "numbered") markerW = PIXI.TextMetrics.measureText(`${maxNumber}.`, markerStyle).width;
      else if (style === "boxes") markerW = size * 0.8;
      else markerW = PIXI.TextMetrics.measureText("•", markerStyle).width;
      const textW = Math.max(20, contentW - markerW - gap);
      const bodyStyle = new PIXI.TextStyle({
        fontFamily: font, fontSize: size, fill: ink,
        wordWrap: true, wordWrapWidth: textW, align: "left",
        breakWords: true,
      });
      const lineH = PIXI.TextMetrics.measureText("M", bodyStyle).lineHeight;
      const titleM = title ? PIXI.TextMetrics.measureText(title, titleStyle) : null;
      const titleH = titleM ? titleM.height + size * 0.8 : 0;
      const spacing = size * 0.45;
      const metrics = items.map(i => {
        if (!i.redacted) return PIXI.TextMetrics.measureText(i.text, bodyStyle);
        // A blacked-out text: bars about as long as the hidden text, wrapped like it
        const total = Math.max(size * 3, i.redactLen * size * 0.5);
        const lineWidths = [];
        for (let left = total; left > 0; left -= textW) lineWidths.push(Math.min(left, textW));
        return { lines: lineWidths.map(() => ""), lineWidths, lineHeight: lineH, height: lineWidths.length * lineH };
      });
      const dateMetrics = items.map(i => (timeline && i.date) ? PIXI.TextMetrics.measureText(i.date, dateStyle) : null);
      const heights = items.map((_, k) => Math.max(metrics[k].height, dateMetrics[k]?.height ?? 0));
      const total = titleH + heights.reduce((s, h) => s + h, 0) + spacing * Math.max(0, items.length - 1);
      return { size, titleStyle, markerStyle, bodyStyle, dateStyle, markerW, dateW, railW, gap, titleM, titleH, spacing, metrics, dateMetrics, heights, total };
    };

    // Shrink to fit, down to 45% of the chosen size
    const minSize = nominal * 0.45;
    let L = layoutAt(nominal);
    for (let i = 0; i < 12 && L.total > avail && L.size > minSize; i++) {
      L = layoutAt(Math.max(minSize, L.size * Math.max(0.8, Math.min(0.97, Math.sqrt(avail / L.total)))));
    }

    // Still too long at the minimum size: keep what fits and say how many are left
    let shown = items.length;
    if (L.total > avail) {
      const moreH = L.size * 1.4;
      let y = L.titleH;
      shown = 0;
      for (const h of L.heights) {
        if (y + h + moreH > avail) break;
        y += h + L.spacing;
        shown++;
      }
    }

    const circles = new PIXI.Graphics();
    const fadedCircles = new PIXI.Graphics();     // GM view of hidden items
    fadedCircles.alpha = 0.35;

    // Title
    let y = top;
    if (L.titleM) {
      const titleText = new PIXI.Text(title, L.titleStyle);
      titleText.anchor.set(0.5, 0);
      titleText.position.set(W / 2, y);
      this.listContainer.addChild(titleText);
      drawCircles(circles, circleBoxes(markedTitle, title, L.titleStyle),
        { x: (W - L.titleM.width) / 2, y }, L.size * 1.35, circleColor(noteData));
      y += L.titleH;
    }

    // Items
    const lineW = Math.max(1.5, L.size * 0.08);
    const textX = marginX + L.markerW + L.gap;
    const marks = new PIXI.Graphics();   // boxes, checks and strike lines, over the text
    const rows = [];
    const railX = marginX + (L.dateW ? L.dateW + L.gap : 0) + L.railW / 2;
    const dots = [];   // timeline: [y, radius, alpha] per event, drawn over the rail
    for (let i = 0; i < shown; i++) {
      const item = items[i];
      const m = L.metrics[i];
      const lineH = m.lineHeight;
      // GM view of hidden items: faded. A date-only event keeps its date readable.
      const faded = isGM && item.vis !== "shown";
      const markAlpha = faded && !(timeline && item.vis === "date") ? 0.35 : 1;
      const textAlpha = faded ? 0.35 : 1;

      if (timeline) {
        if (item.date) {
          const date = new PIXI.Text(item.date, L.dateStyle);
          date.anchor.set(1, 0);
          date.position.set(marginX + L.dateW, y + lineH * 0.05);   // smaller font, same first line
          date.alpha = markAlpha;
          this.listContainer.addChild(date);
          const { width } = L.dateMetrics[i];
          drawCircles(markAlpha < 1 ? fadedCircles : circles, circleBoxes(item.markedDate, item.date, L.dateStyle),
            { x: marginX + L.dateW - width, y: date.y }, L.size * 0.9, circleColor(noteData));
        }
        // Undated lines (no "|") get a small dot
        dots.push([y + lineH / 2, L.size * (item.dated ? 0.22 : 0.12), markAlpha]);
      } else if (style === "boxes") {
        const b = L.size * 0.72;
        const bx = marginX;
        const by = y + (lineH - b) / 2;
        marks.lineStyle(lineW, ink, markAlpha);
        marks.drawRect(bx, by, b, b);
        if (item.done) {
          // A hand-drawn check that overshoots the box a little
          marks.lineStyle(lineW * 1.6, ink, markAlpha);
          marks.moveTo(bx + b * 0.15, by + b * 0.5);
          marks.lineTo(bx + b * 0.42, by + b * 0.82);
          marks.lineTo(bx + b * 1.05, by - b * 0.2);
        }
      } else if (style === "bullets" || item.number) {
        // (A hidden item has no number: numbers count what players see)
        const marker = new PIXI.Text(style === "numbered" ? `${item.number}.` : "•", L.markerStyle);
        if (style === "numbered") {
          marker.anchor.set(1, 0);
          marker.position.set(marginX + L.markerW, y);
        } else {
          marker.anchor.set(0.5, 0);
          marker.position.set(marginX + L.markerW / 2, y);
        }
        marker.alpha = markAlpha;
        this.listContainer.addChild(marker);
      }

      if (item.redacted) {
        // Players, date-only event: black bars where the text would be
        marks.lineStyle(0);
        m.lineWidths.forEach((w, j) => {
          marks.beginFill(ink, 0.9);
          marks.drawRect(textX, y + j * lineH + lineH * 0.18, w, lineH * 0.64);
          marks.endFill();
        });
      } else {
        const text = new PIXI.Text(item.text, L.bodyStyle);
        text.position.set(textX, y);
        text.alpha = textAlpha;
        this.listContainer.addChild(text);
        drawCircles(faded ? fadedCircles : circles, circleBoxes(item.marked, item.text, L.bodyStyle),
          text.position, L.size, circleColor(noteData));
      }

      // Done (bullets, numbers, timeline): a line through the whole item, marker included
      if (item.done && style !== "boxes") {
        marks.lineStyle(lineW, ink, 0.9 * textAlpha);
        m.lines.forEach((_, j) => {
          const ly = y + j * lineH + lineH * 0.55;
          const x0 = (j === 0 ? marginX : textX) - L.size * 0.15;
          marks.moveTo(x0, ly);
          marks.lineTo(textX + (m.lineWidths[j] ?? 0) + L.size * 0.15, ly);
        });
      }

      // Players can't tick an event they can't read
      if (!item.redacted) {
        rows.push({
          key: item.key,
          vis: item.vis,
          left: marginX - L.size * 0.3,
          right: W - marginX + L.size * 0.3,
          top: y - L.spacing / 2,
          bottom: y + L.heights[i] + L.spacing / 2,
        });
      }
      y += L.heights[i] + L.spacing;
    }

    // Timeline rail: one line through every dot, then the dots
    if (timeline && dots.length) {
      const railLine = new PIXI.Graphics();
      if (dots.length > 1) {
        railLine.lineStyle(Math.max(1, L.size * 0.07), ink, 0.55);
        railLine.moveTo(railX, dots[0][0]);
        railLine.lineTo(railX, dots[dots.length - 1][0]);
      }
      for (const [dy, r, a] of dots) {
        railLine.lineStyle(0);
        railLine.beginFill(ink, a);
        railLine.drawCircle(railX, dy, r);
        railLine.endFill();
      }
      this.listContainer.addChild(railLine);
    }
    this.listContainer.addChild(marks, circles, fadedCircles);

    if (shown < items.length) {
      const more = new PIXI.Text(`+${items.length - shown} more`, L.markerStyle);
      more.alpha = 0.6;
      more.position.set(textX, y);
      this.listContainer.addChild(more);
    }

    this._listRows = rows;
    if (this._listHoverKey && !rows.some(r => r.key === this._listHoverKey)) this._listHoverKey = null;
    this._drawListHover();

    await this._loadStampTexture(noteData);
  }

  /**
   * Center point of this note's pin, in world coordinates. Single source of truth for
   * pin placement — consumed by connection-line drawing, updatePins(), and pin-drag.
   * Follows the note during a drag (see _livePlace).
   */
  _getPinPosition() {
    const { x, y, width, height } = this._livePlace;
    const noteData = this.document.flags[MODULE_ID];
    if (!noteData) return { x, y };

    const noteWidth = width || 200;
    const noteHeight = height || 200;

    if (noteData.type === "pin") {
      return {
        x: x + noteWidth / 2,
        y: y + noteHeight / 2
      };
    }

    if (noteData.type === "handout") {
      return {
        x: x + noteWidth / 2 + (noteData.pinOffsetX ?? 0),
        y: y + noteHeight * 0.05 + 20 + (noteData.pinOffsetY ?? 0)
      };
    }

    // sticky, photo, index, media — pin is centered horizontally, near the top
    // (per-note pinOffsetX/Y shift it; set by Shift-dragging the pin)
    return {
      x: x + noteWidth / 2 + (noteData.pinOffsetX ?? 0),
      y: y + 23 + (noteData.pinOffsetY ?? 0)
    };
  }

  /**
   * Center point of one of the note's 4 edge-anchor points (circuit/sci-fi connection
   * style only — classic/yarn mode always uses _getPinPosition() instead). Pure
   * bounding-box edge-midpoint math, deliberately simpler than _getPinPosition()'s
   * type-conditional offsets since these anchors are a new, consistent concept.
   * "pin"-type notes are just a single dot with no meaningful sides, so they always
   * resolve to their center regardless of which anchor was requested/stored — keeps
   * them visually identical to _getPinPosition() in every render/hit-test path.
   * Follows the note during a drag (see _livePlace).
   * @param {"top"|"right"|"bottom"|"left"} anchor
   */
  _getAnchorPosition(anchor) {
    const { x, y, width, height } = this._livePlace;
    const noteData = this.document.flags[MODULE_ID];
    const w = width || 40;
    const h = height || 40;
    if (noteData?.type === "pin") {
      return { x: x + w / 2, y: y + h / 2 };
    }
    switch (anchor) {
      case "right":  return { x: x + w,     y: y + h / 2 };
      case "bottom": return { x: x + w / 2, y: y + h     };
      case "left":   return { x: x,         y: y + h / 2 };
      default:       return { x: x + w / 2, y: y         }; // "top"
    }
  }

  /**
   * "Levels" submenu (GM, scenes with two or more Scene Levels): show the note, or every
   * selected note when this one is selected, on one level or on all of them.
   */
  _addLevelsMenu(menu) {
    const levels = canvas.scene?.levels?.sorted ?? [];
    if (!game.user.isGM || levels.length < 2) return;
    const levelsItem = document.createElement('div');
    levelsItem.classList.add('ib-context-menu-item', 'ib-has-submenu');
    levelsItem.innerHTML = '<i class="fa-solid fa-stairs"></i><span style="flex:1">Levels</span><span class="ib-menu-value"></span><i class="fas fa-caret-right"></i>';
    const submenu = document.createElement('div');
    submenu.classList.add('ib-submenu');
    levelsItem.appendChild(submenu);

    const current = this.document.levels;
    levelsItem.querySelector(".ib-menu-value").textContent = !current.size ? "All"
      : levels.filter(l => current.has(l.id)).map(l => l.name).join(", ");
    const add = (label, ids, active) => {
      const item = document.createElement('div');
      item.classList.add('ib-context-menu-item');
      item.classList.toggle('ib-active', active);
      item.innerHTML = '<i class="fa-solid fa-stairs"></i> ';
      item.append(label);   // text node: level names are never parsed as HTML
      item.onclick = async (e) => {
        e.stopPropagation();
        menu.remove();
        const notes = this.controlled ? (getBoardLayer()?.controlled ?? []) : [this];
        await canvas.scene.updateEmbeddedDocuments("Drawing", notes.map(n => ({ _id: n.document.id, levels: ids })));
      };
      submenu.appendChild(item);
    };
    add("All Levels", [], !current.size);
    for (const level of levels) add(level.name, [level.id], current.has(level.id));
    menu.appendChild(levelsItem);
  }

  /**
   * Convert this pin-only note into a different note type.
   * Deletes the pin and creates a fresh note of the target type at the same position,
   * preserving connections and the linked object.
   */
  async _convertToNoteType(targetType) {
    // Capture everything we need before the delete destroys the document
    const existing  = this.document.flags[MODULE_ID] || {};
    const savedX    = this.document.x;
    const savedY    = this.document.y;
    const savedConns = (existing.connections || []).slice();
    const savedLink  = existing.linkedObject || "";
    const pinId      = this.document.id;

    // Create the replacement note FIRST — if this fails (or the requesting user lacks
    // DRAWING_CREATE and the socket round-trip comes back empty), abort before the
    // pin and its connections are touched.
    // createNote() handles all dimensions, fill, defaults, and opens the edit sheet.
    const { createNote } = await import("../utils/creation-utils.js");
    const newDoc = await createNote(targetType, { x: savedX, y: savedY, levels: this.document.levels });

    if (!newDoc?.id) {
      ui.notifications.error("Investigation Board: Could not create replacement note — conversion aborted.");
      return;
    }

    // Restore outgoing connections and linked object on the new note, and re-point
    // incoming connections from the old pin ID to the new note ID. These target
    // different documents, so run them concurrently.
    const updates = {};
    if (savedLink)         updates[`flags.${MODULE_ID}.linkedObject`] = savedLink;
    if (savedConns.length) updates[`flags.${MODULE_ID}.connections`]  = savedConns;

    await Promise.all([
      Object.keys(updates).length ? collaborativeUpdate(newDoc.id, updates) : null,
      updateIncomingConnections(pinId, c => ({ ...c, targetId: newDoc.id }))
    ]);

    // Delete the pin last — replacement note and all remaps are confirmed to exist now.
    await collaborativeDelete(pinId);
  }
}

/**
 * Returns true if the given media note flags describe a video (not audio) note.
 * Detection is based on the videoPath field — if set, it's a video note regardless
 * of extension. The extension check on videoPath is a belt-and-suspenders guard.
 * @param {object} noteData  flags[MODULE_ID] from a media note
 */
export function isVideoMedia(noteData) {
  if (mediaModeOf(noteData) !== "video" || !noteData?.videoPath) return false;
  const ext = noteData.videoPath.split(".").pop().toLowerCase();
  return VIDEO_EXTENSIONS.includes(ext);
}
