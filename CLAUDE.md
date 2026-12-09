# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Investigation Board is a Foundry VTT module (currently targeting **v14**, Build 360) that enables collaborative investigation gameplay by allowing all users to create, edit, and move notes on the scene canvas. Notes are implemented as Foundry Drawing objects with custom rendering using PIXI.js sprites, on their own canvas layer (`canvas.investigation`) with their own "Investigation Board" toolbar group (since 6.0.0; see Board Layer below).

**Note Types:** sticky, photo, index, handout, media, pin, document, list

**Key Features:**

- Eight note types with visual connection lines (yarn-like strings)
- Collaborative editing via socket routing — all users can edit any note
- Multiple visual themes (modern, custom)
- Pins render on top of connections via global container z-indexing
- Resizable handout notes with auto-resize on image selection
- Clipboard paste to create handout notes
- Drag-and-drop linking of Foundry documents to notes
- Context menu creation from Actors, Items, Scenes, Journal pages, Playlists, Folders

## Development Workflow

No build step required for JS/CSS. Edit and reload Foundry.

To test: refresh Foundry after code changes. Existing notes may need `canvas.investigation` refresh or select/deselect. Connection lines auto-update on note movement.

### Compendium Pack Workflow (unpack/pack)

The `ib-scenes` compendium (`packs/ib-scenes/`) is a LevelDB database — binary, unreadable, and noisy in git diffs. It is **not** tracked in git. Instead, `packs/_source/ib-scenes/*.json` (one readable JSON file per scene) is the tracked source of truth, following the same pattern as `D:\boilerplate-13\build\vagabond\src\packs.mjs`.

- `npm run unpack` — decompiles `packs/ib-scenes/` (LevelDB) into `packs/_source/ib-scenes/*.json`. Run this after editing scene content in a running Foundry instance, before committing.
- `npm run pack` — compiles `packs/_source/ib-scenes/*.json` back into `packs/ib-scenes/` (LevelDB) for Foundry to load. Run this after a fresh clone/pull, or after hand-editing the JSON source, before launching Foundry.
- Both use `build/packs.mjs`, which reads `module.json`'s `packs` array and shells out to `npx fvtt package pack|unpack` (`@foundryvtt/foundryvtt-cli` devDependency).
- `packs/ib-scenes/` (the compiled LevelDB) is gitignored via `packs/*/` with `!packs/_source/` re-included — see `.gitignore`.
- LevelDB needs exclusive access to compile — close Foundry (or at least the world) before running `npm run pack`, or `fvtt package pack` will fail to open the DB.
- The release workflow (`.github/workflows/release.yml`) runs `npm ci` + `npm run pack` before zipping, so CI always ships a freshly compiled pack built from the committed JSON source.

## Architecture

### File Structure

```text
scripts/
├── main.js              # Entry point — all Foundry hooks
├── api.js               # Public API: globalThis.investigationBoard = game.modules.get(id).api (open.*, caseFiles.*)
├── config.js            # Constants: MODULE_ID, SOCKET_NAME, DEFAULT_PIN_FOLDER, PIN_COLORS, DEFAULT_STAMP_FOLDER, STAMP_IMAGES, DEFAULT_STAMP_TINT, DEFAULT_CONNECTION_LINE_WIDTH, FONTS, MODULE_FONTS, STICKY_TINTS, INK_COLORS, CASSETTE_IMAGES, VIDEO_IMAGES, VIDEO_EXTENSIONS, DOC_BACKGROUNDS, EFFECT_DEFAULTS, VIDEO_FORMATS
├── settings.js          # Settings registration
├── apps/
│   ├── drawing-sheet.js      # CustomDrawingSheet — note edit dialog
│   ├── batch-edit-dialog.js  # BatchEditDialog — bulk pin/connection-color edits across a scope of notes
│   ├── note-previewer.js     # NotePreviewer — floating preview of note content
│   ├── setup-warning.js      # SetupWarningDialog — optional player file permissions (settings menu only)
│   ├── appearance-dialog.js  # AppearanceDialog — font/color/connection/pin settings
│   ├── note-defaults-dialog.js # NoteDefaultsDialog — dimensions and default text
│   ├── video-player.js       # VideoPlayer — ApplicationV2 video playback with broadcast sync
│   ├── case-files.js         # CaseFiles — GM-only window, tabs Clues (organizer: groups, comments, discovery) and Maps
│   └── case-maps.js          # Maps tab context/actions/drops (revelation maps, sights); wired into CaseFiles
├── canvas/
│   ├── board.js             # BOARD_LAYER ("investigation"), getBoardLayer(), isBoardActive(), boardNotes() — no imports
│   ├── board-layer.js       # BoardLayer (canvas.investigation + toolbar group), registerBoardLayer(), Drawings layer without notes, undo routing
│   ├── custom-drawing.js    # CustomDrawing — PIXI sprite rendering, permission overrides
│   ├── connection-manager.js# All connection line logic, pins, preview, animations
│   └── revelation-layer.js  # Revelation maps on the canvas: veil, region illustrations, players' visibility patches
└── utils/
    ├── creation-utils.js    # createNote(), all "create from X" helpers, getNoteDimensions()/buildNoteCreateData() (shared skeleton), getRandomCassetteImage(), getRandomVideoImage()
    ├── list-note.js         # List notes: listItems(), itemKey(), listStyleOf(), pruneDone(), toggleListItem()
    ├── helpers.js           # mediaModeOf() (audio/video), makeFolderImageSource() factory (pins/stamps), truncateText, getEffectiveScale, resolvePinImage/getAvailablePinFiles, resolveStampImage/getAvailableStampFiles, openDocument()
    ├── socket-handler.js    # collaborativeUpdate/Create/Delete, socket listener
    ├── audio-utils.js       # Tape effect for media notes
    ├── case-files.js        # Case Files data layer: entries/groups setting, reveal → note visibility, hot sync, markers
    ├── journal-clues.js     # Journal clue controls: @Clue/@Activate/@Reveal/@Map enricher, editor drop, image-page hotspots, pressControl()
    ├── clue-macros.js       # Case Files macros: script macros per control button, in the "Case Files Macros" folder
    ├── tips.js              # The module's tooltips (data-ib-tip): long delay, opened above, gone on click/key
    ├── adventure.js         # Adventure compendiums: Case Files + alternate maps stored in the Adventure's flags, merged on import
    └── revelation.js        # Revelation maps data/rules: Maps scenes, region reveal levels, sights + seers, veil test
assets/
├── pins/                # Built-in pin images (redPin, bluePin, yellowPin, greenPin .webp)
│                        # GM can point pinImagesFolder at any folder to replace the entire set
├── stamps/               # Built-in stamp images (classified, deceased, evidence, missing, redacted, x-mark .webp)
│                        # GM can point stampImagesFolder at any folder to replace the entire set
templates/
├── drawing-sheet.html        # Note config dialog (Handlebars)
├── note-preview.html         # Note previewer template
├── setup-warning.html        # Player file permissions dialog
├── appearance-dialog.html    # Appearance settings dialog
├── note-defaults-dialog.html # Note Defaults settings dialog
├── video-player.html         # VideoPlayer window (ApplicationV2)
├── case-files.html           # Case Files window (GM only): tab bar + Clues tab
└── case-maps.html            # Case Files Maps tab (partial, loaded via PARTS.content.templates)
```

> **Removed:** `InvestigationBoardHUD` (`apps/hud.js`, `templates/hud.html`) was dead code — never imported anywhere — and was deleted rather than wired up.

### Module Entry Point: `scripts/main.js`

Registers all Foundry hooks:

- `Hooks.once("init")` — `registerBoardLayer()` (board-layer.js), register settings, set `CONFIG.Drawing.objectClass = CustomDrawing`, register sheet (makeDefault: false), register the `cancelConnection` keybinding (Escape — cancels an in-progress yarn connection; returns `false`/unconsumed when not in connection mode so core Escape behavior still fires)
- `Hooks.once("ready")` — init socket, force-load fonts via `document.fonts.load()`, migrate legacy `pinColor` setting values
- `Hooks.on("preCreateDrawing")` — clear connections and suppress auto-open on paste/duplicate
- `Hooks.on("createDrawing")` — open edit dialog for creator, redraw pins
- `Hooks.on("preUpdateDrawing")` — route updates through socket for non-owners
- `Hooks.on("preDeleteDrawing")` — protect IB notes from bulk deletion
- `Hooks.on("updateDrawing")` — refresh sprites, connection lines, NotePreviewer and open VideoPlayer on change; also calls `updatePins()` when `hidden` changes
- `Hooks.on("deleteDrawing")` — redraw connections when notes are deleted
- `Hooks.on("canvasReady")` — cleanup containers, reset state, redraw all connections
- `Hooks.on("dropCanvasData")` — link Foundry document to note on drag-drop; on empty canvas `_createNoteFromDrop()` makes a note at the drop point (Actor/Item/Scene → photo, image page → handout, text page → index, video page → video note (file only, not YouTube), journal → first image/text page, PlaylistSound → audio note; anything else warns). A FilePicker file (core's `{type: "Tile", fromFilePicker}` drag data) goes through `createNoteFromFile()`: image → handout, video → video note, audio → audio note (`createMediaNoteFromFile()`), other files fall through to core's Tile
- `ready` hook `dragover`/`drop` listeners — create handout notes from desktop image files or image URLs dropped on the canvas (`#board` element); priority: image file > `text/uri-list` URL with known image extension
- Context menu hooks: Playlist sound → Media Note, Playlist → import as notes, Folder → import as notes, text page → Document Note. **Removed** (Case Files + drag-to-canvas cover them): Actor/Item/Scene "Photo Note from …", page "Create Handout Note" / "Text to Index Card". `createPhotoNoteFromItem`/`…Scene`/`createHandoutNoteFromPage`/`createTextIndexFromPage` stay, used by `_createNoteFromDrop()` (sidebar document dropped on empty canvas)

### Note Types and Rendering

Eight note types in `drawing.flags['investigation-board'].type`:

- **sticky** — 200×200, colored tints via `STICKY_TINTS`, ink color via `INK_COLORS`
- **photo** — 225×290, polaroid layout
- **index** — 600×400, default fontSize 9
- **handout** — transparent background, image-only, resizable, `fillAlpha: 0.001`
- **media** — 400×~296, two sub-modes: **audio** (cassette tape sprite) and **video** (video sprite). Sub-mode stored in `flags.mediaMode` (`"audio"` | `"video"`), chosen at creation and never switched since 6.0.0: two toolbar buttons, "Create Audio Note" / "Create Video Note" (`createNote("media", {mediaMode})`); the edit dialog has no mode switch and shows only that mode's fields (`isVideoMedia`; the Effects tab is video-only). The lo-fi Tape Effect (`audioEffectEnabled`) works for both: audio notes have the toggle with their fields (on by default), video notes in the Effects tab under Sound (off by default; `VideoPlayer` routes the `<video>` through `applyTapeEffectToElement()`, i.e. the Music channel). Read it only through `tapeEffectOn(flags)` (`helpers.js`), which applies those per-mode defaults. The type stays `"media"` (Case Files, rendering and old notes rely on it). Read the mode only through `mediaModeOf(flags)` (`helpers.js`), never from which path is set: old notes may keep the other mode's path. Default label text: `mediaNoteDefaultText` (audio, "Audio Recording") / `videoNoteDefaultText` (video, "Video Recording"). Video notes set `pinColor: "none"` automatically (no pin/connections). Single-click drags/selects like any note; **double-click** (`_onClickLeft2`) opens `NotePreviewer` (audio, with a lo-fi playback toggle) or `VideoPlayer` (video) — there is no single-click-to-play affordance.
- **pin** — 40×40, standalone pin with no background
- **document** — 595×842 (A4-ish), parchment/paper background sprite, title rendered with `PIXI.Text`, body rendered with `PIXI.HTMLText` (preserves bold/italic/alignment from journal pages). Background key (`parchment` | `oldpaper` | `whitepaper`) stored in `flags.docBackground`; textures defined in `DOC_BACKGROUNDS` in `config.js`. Has pin. Does NOT use `tint`.
- **list** — index width × (780/600 of it), i.e. 600×780 by default (`getNoteDimensions("list")`). The active theme's `docBackgrounds.whitepaper` (Sci-Fi: Dataslate), a centred `title`, then one item per line of `text` (blank lines skipped, numbers automatic) with a marker per `listStyle` (`bullets` | `boxes` | `numbered`, `LIST_STYLES` in `config.js`; read through `listStyleOf()`). **Done state** is `flags.done = {[itemKey(text)]: true|false}` — keyed by a hash of the item's text, not its position, so editing/reordering lines keeps ticks, and two users ticking different items write different keys (no lost update). Saving the dialog sets removed items' keys to `false` (`pruneDone()`). Done: boxes get a check, bullets/numbers a line through the whole item (every wrapped line, marker included). **Ticking on the board:** `_onUnclickLeft` (a click with no drag) on a row toggles it for everyone via `toggleListItem()` → `collaborativeUpdate`, delayed 250ms and cancelled by `_onClickLeft2` so a double-click (preview) doesn't tick; a `pointermove` listener (`activateListeners`, once per placeable) draws the hover band (`listHover`) and sets the pointer cursor. Rows (`_listRows`, note-local coords via `this.shape.toLocal(event.global)`) come from the last layout in `_drawListNote()`, which rebuilds `listContainer` (Text per title/marker/item + one Graphics for boxes/checks/strikes) on every sprite update. Font size like index cards (default 9, reference `indexNoteWidth`); **shrinks to fit** down to 45%, then cuts with "+N more". The Note Previewer shows the list and ticks too. Pin, stamps, Convert to… (pin), connected-note menu, Batch Edit scope; Case Files "Add to Case Files" makes a text entry (label = title, text = items, no name sync).

Rendering in `CustomDrawing._updateSprites()`:

1. Check handout type FIRST — completely different sprite layout
2. Check document type — background sprite + title + HTMLText body; early return
3. All other types use shared layout logic

**Document note sprites** — `bgShadow` (blurred black shadow at offset 8,8), `bgSprite` (background image), `docTitleText` (`PIXI.Text`, centered, hidden when empty), `docBodyText` (`PIXI.HTMLText` with `tagStyles` to lock the note font on every inline tag). Sprites are reused across `_doUpdateSprites()` calls (not destroyed). When a note switches away from type `"document"`, the doc-specific sprites are destroyed in the early type-mismatch block.

**`_updateSprites()` concurrency guard:** The method uses `_spriteUpdateRunning` / `_spriteUpdateQueued` flags. If called while running, it queues one re-run. The queued call fires unawaited from the `finally` block — any state set *after* `await _updateSprites()` can be overridden by the queued run. Apply persistent visual state *inside* `_doUpdateSprites()`, not after it.

**v14: all sprites go to `this.shape`, not `this`** — See the v14 section below.

**Z-Index Layering (front to back):**

1. Connection number overlays — zIndex 100 (editing only)
2. Pins container — zIndex 20
3. Connection preview line — zIndex 15 (during creation only)
4. Yarn lines container — zIndex 10
5. Note backgrounds — zIndex 0

### Drawing Flag Structure

```javascript
flags['investigation-board'] = {
  type: "sticky" | "photo" | "index" | "handout" | "media" | "pin" | "document",
  text: "note content",
  image: "path/to/image.webp",        // photo, handout, media
  audioPath: "path/to/audio.mp3",     // media/audio only
  audioEffectEnabled: true,           // media/audio only — lo-fi tape effect, default on; read via tapeEffectOn()
                                      // (video notes use videoEffects.tapeEffect: notes switched to video
                                      //  before 6.0.0 still carry a stale audioEffectEnabled)
  mediaMode: "audio" | "video",       // media only — defaults to "audio"; derived from videoPath for legacy notes
  videoPath: "path/to/video.mp4",     // media/video only
  videoFormat: "crt",                 // media/video — key into VIDEO_FORMATS (cctv|crt|flatscreen|filmProjector|cellphone)
  videoEffects: {                     // media/video — per-note effect overrides
    tapeEffect: false,                // lo-fi tape effect on the video's sound (Effects tab → Sound), default off
    rollingShutter: false,
    mechanicalSound: true,
    trackingGlitch: false,
    filmGrain: false,
    filmGrainIntensity: 0.15,
    timestampEnabled: false,
    recordingStartISO: "2024-01-01T00:00:00",  // defaults to current time on new notes
    recordingStartCenti: 0,
    timestampDateFormat: "us" | "eu",
    timestampX: 0.6, timestampY: -0.75, timestampFontSize: 30, timestampColor: "#008425",
    glitchIntervalMin: 2, glitchIntervalMax: 4,
  },
  pinColor: "redPin.webp",            // bare filename; "" or absent = auto-random on next render
                                      // resolved at render time via resolvePinImage() so the folder
                                      // can change without touching note data
  unknown: true,                       // photo only — shows "???" instead of name
  font: "Arial",                       // per-note, falls back to global (not handout/media/pin)
  fontSize: 16,                        // per-note, index defaults to 9; document defaults to 14 (not handout/media/pin)
  tint: "#ffff99",                     // sticky notes only — NOT used by document notes
  textColor: "#000000",               // sticky/index/photo/document (stored as textColor in flags)
  title: "Document Title",            // document only — rendered above body; hidden when empty
  docBackground: "parchment",         // document only — key into DOC_BACKGROUNDS ("parchment"|"oldpaper"|"whitepaper")
  listStyle: "numbered",              // list only — "bullets" | "boxes" | "numbered" (title above is used by lists too)
  done: { i1ojqt63: true },           // list only — itemKey(item text) → ticked off
  linkedObject: "@UUID[...]{Name}",    // any note, set via drag-and-drop
  connections: [
    { targetId: "drawingId", color: "#FF0000", width: 3 }
  ]
}
```

> **Note:** Flag fields `tint` and `textColor` are the canonical names in flags; `inkColor` may appear in older code as an alias. Always write `textColor` for ink color.
>
> **Ink is theme-checked.** New notes store `getDefaultInk()` (the client's `defaultInkColor` if it's one of the active theme's `inkColors`, else `theme.defaultInk`), and every render path uses `resolveInk(textColor)` (same check, render-time only — the flag is never rewritten). `defaultInkColor` is client-scoped and only follows a `boardTheme` change on clients online at that moment, so it can go stale (Sci-Fi's `#eafcff` on Classic's white polaroid = invisible captions); `ready` resets a stale value. Never read `defaultInkColor` directly when creating a note.

### Connection Lines

Stored one-directionally in source note's `connections` flag array. All rendering managed by `canvas/connection-manager.js`:

- `drawAllConnectionLines()` — redraws all yarn lines and repositions pins
- `updatePins()` — moves pin sprites from drawing children to global `pinsContainer`
- `startConnectionPreview()` / `clearConnectionPreview()` — live line following cursor
- `showConnectionNumbers()` / `clearConnectionNumbers()` — floating number overlays during editing
- `startConnectionAnimation()` / `stopConnectionAnimation()` — marching lights while dialog open

Pins are repositioned into global `pinsContainer` at zIndex 20 on every redraw (world coordinates). Pins in `pinsContainer` are decoupled from their drawing's PIXI hierarchy, so any per-drawing state (visibility, alpha) must be explicitly applied to `drawing.pinSprite` inside `updatePins()`.

**`requestGlobalRedraw()`** — coalesces bursts of `updatePins()` + `drawAllConnectionLines()` calls (e.g. N notes each calling `draw()`/`refresh()` during `canvasReady`, a bulk import, or a settings change that calls `refreshAllDrawings()`) into a single pass on the next animation frame, instead of running the full O(N) global redraw N times. `CustomDrawing.draw()`/`refresh()`, the `updateDrawing`/`createDrawing`/`deleteDrawing` hooks in `main.js`, and `settings.js`'s `refreshAllDrawings()` all route through this instead of calling `updatePins()`/`drawAllConnectionLines()` directly. The marching-ants ticker in `startConnectionAnimation()` is the one exception — it needs `drawAllConnectionLines(offset)` called directly, every single frame, with the animation offset.

`updatePins()` registers each pin sprite's `pointerdown` listener **once** per sprite lifetime (guarded by `sprite._ibPointerDownBound`) rather than tearing down and re-adding it on every redraw; the handler reads `drawing.document.flags[MODULE_ID]` fresh on each call so it stays correct if the note's type changes later.

**`_getPinPosition(x, y)`** on `CustomDrawing` is the single source of truth for a pin's center point (defaults to `this.document.x/y`, but accepts overrides so `onPinDragMove` can preview the center at a not-yet-committed drag position). `updatePins()` and `onPinDragMove` both derive the sprite's top-left from it (`center - spriteSize/2`) instead of re-deriving the per-type offset formulas independently.

### Pin Images System

Pin images live in `assets/pins/` by default. The GM can point `pinImagesFolder` (world setting) at any folder (e.g. a "nails" set) — all notes immediately resolve to the new folder without touching flag data.

**Key helpers in `utils/helpers.js`:**
- `resolvePinImage(filename)` — prepends the configured folder: `"redPin.webp"` → `"modules/investigation-board/assets/pins/redPin.webp"`
- `getAvailablePinFiles()` — async; scans `pinImagesFolder` via `FilePicker.browse()`, returns array of bare filenames. Module-level cache; busted by `invalidatePinFilesCache()` when the folder setting changes. Falls back to the `PIN_COLORS` constant list for clients without `FILES_BROWSE` permission.
- `invalidatePinFilesCache()` — called from the `pinImagesFolder` setting's `onChange`.

Pin and stamp image sources share one implementation: `makeFolderImageSource(settingKey, defaultFolder, fallbackList)` in `helpers.js` builds the `{resolve, getAvailableFiles, invalidateCache}` trio for both; `resolvePinImage`/`getAvailablePinFiles`/`invalidatePinFilesCache` and their stamp equivalents are thin wrappers around two `makeFolderImageSource()` instances.

**`CustomDrawing._loadPinTexture(noteData)`** — single method replacing four previously duplicated pin-loading blocks across `_doUpdateSprites`. Logic:
1. Global `pinColor` setting `"none"` → destroy sprite, return (disables yarn connections too — pins are the click target)
2. `noteData.pinColor` is set → load `resolvePinImage(noteData.pinColor)`
3. Not set → `getAvailablePinFiles()`, pick random, persist filename to flag via `collaborativeUpdate`, then load

**Global setting `pinColor`** — only two valid values now: `"random"` / `"none"`. Legacy values (`"red"`, `"blue"`, etc. from the old color-name system) are migrated to `"random"` on first `ready` hook by the GM client.

**Per-note pin selector** — the note edit dialog (`drawing-sheet.js`) scans the folder via `getAvailablePinFiles()` in `_prepareContext` and renders a `<select name="pinColor">` with an "Auto" option (empty string) plus one entry per discovered file. Saving sets `flags.${MODULE_ID}.pinColor` to the bare filename or clears it for auto/random.

> **"No Pins" disables connections** — `pinColor: "none"` destroys `pinSprite`, so `updatePins()` skips registering the `pointerdown` listener. Existing yarn lines remain visible but no new connections can be created.

### Stamp System

A GM-only decoration: a rotated "stamp" image (CLASSIFIED, DECEASED, EVIDENCE, MISSING, REDACTED, X MARK, or any custom image in the configured folder) overlaid on **photo, document, index, handout and list** notes (`STAMPABLE_TYPES` in `custom-drawing.js`), via the right-click context menu's "Stamp" submenu.

- **Flag shape** — `flags['investigation-board'].stamp = { key: "evidence.webp", rotation: -12.4, offsetX: 0, offsetY: 0 }` (or `null`/absent for no stamp). `rotation` is randomized (±20°) at apply time, not user-configurable.
- **Settings** — `stampTint` (world, hex color, default `#990000`) tints the stamp sprite; `stampImagesFolder` (world, default `modules/investigation-board/assets/stamps`) points at the image source, same "swap the whole set without touching flags" pattern as pins. Both managed via the Appearance dialog.
- **`CustomDrawing._loadStampTexture(noteData)`** — loads and positions `this.stampSprite` from `noteData.stamp`; clamps the stamp's center using its actual rotated bounding box so it never escapes the note edges regardless of tilt or aspect ratio.
- **Context menu submenu** — lists every file from `getAvailableStampFiles()`; label is the filename prettified (`"x-mark.webp"` → `"X Mark"`) since there's no separate label table. A trailing "Remove Stamp" item clears the flag.
- **Constants** — `DEFAULT_STAMP_FOLDER` and `STAMP_IMAGES` (the built-in fallback list, used when the folder can't be browsed) in `config.js`.

### Collaborative Editing

Non-owners route updates through GM's socket client:

```text
Player update → preUpdateDrawing hook → lacks permission?
                                              ↓ YES
                                    socket.emit(SOCKET_NAME, { action: "updateDrawing", ... })
                                    return false  ← blocks direct update
```

GM-side handler in `utils/socket-handler.js` processes the request and performs the update.

`module.json` must have `"socket": true`.

**Broadcast-type actions have no verified sender** — any connected client can `socket.emit` them directly from the console; Foundry's socket layer doesn't authenticate the payload. Every legitimate emitter is already gated behind a `game.user.isGM` UI check, so as a bar-raising (not airtight) mitigation, each broadcast payload includes `senderId: game.user.id` and the handler's `isFromActiveGM(senderId)` check requires that user to actually be an active GM before acting. This is spoofable by anyone editing the payload before emit — treat it as raising the bar, not closing the hole.

**Socket actions handled by all clients** (not GM-only), all gated by `isFromActiveGM(data.senderId)`:
- `playAudio` — plays audio globally on every connected client (media/audio notes). Stops any existing instance of the same file first.
- `stopAudio` — stops a playing audio file globally.
- `openVideoPlayer` — opens `VideoPlayer` window for the given `drawingId` on all clients (broadcast by GM).
- `playVideo` / `pauseVideo` / `seekVideo` — sync video playback on all client `VideoPlayer` instances.
- `stopVideoBroadcast` — closes/deactivates broadcast state on all clients.

`activeVideoBroadcasts` (`Map<drawingId, { gmUserId }>`) in `socket-handler.js` tracks active broadcasts; clients skip sync events for broadcasts they're already the GM of.

**Socket actions handled by GM only** — by the active GM only (`game.users.activeGM`), or each online GM would create the same note again. The operations carry the option `ibSocket: true`, which keeps them out of that GM's undo history (see Board Layer → Undo). The GM handler validates every one of these before acting, since a malicious client could otherwise use the GM's own permissions to touch arbitrary drawings:
- `createDrawing` / `createManyDrawings` — create note(s) on behalf of a player; **rejected** unless `createData.flags[MODULE_ID].type` is set (an IB note), and `type` is force-set to `"r"` server-side
- `updateDrawing` — update a note on behalf of a player; the note must already be an IB note, and `updateData` is passed through `sanitizeSocketUpdateData()`, a whitelist (`x`, `y`, `rotation`, `shape.*`, `fillAlpha`, `flags.investigation-board.*`) — a player cannot use this path to flip `hidden`, `locked`, `ownership`, `author`, etc.
- `deleteDrawing` — delete a note on behalf of a player; **rejected** unless the target already has IB flags (prevents a player-controlled socket message from deleting arbitrary drawings, e.g. GM map annotations, on any scene)

**Create round-trip (`drawingCreated` echo)** — `collaborativeCreate`/`collaborativeCreateMany` need to hand the caller back the created document(s) (used by connect-a-new-note and `_convertToNoteType` flows), but a fire-and-forget socket emit can't do that. When routing through the socket, the client generates a `requestId`, stores a `{resolve, timeout}` pair in a module-level `pendingCreateRequests` map, and awaits a `Promise` that only the matching `drawingCreated` message (echoed back by the GM after it actually creates the document, matched on `requestId` + `requestingUser`) can resolve. A 10s timeout resolves to `[]` if the GM never responds (e.g. socket disconnected), so callers always get *something* back rather than hanging forever — treat an empty/`undefined` result from these functions as "creation may have failed or the requester lacks permission," not as a hang.

**Collaborative helper functions** in `utils/socket-handler.js` — always prefer these over direct Foundry API calls:
- `collaborativeUpdate(drawingId, updateData)` — update, auto-routing via socket if needed
- `collaborativeCreate(createData, options)` — create single note (directly for GMs and users with core `DRAWING_CREATE`, else through the GM)
- `collaborativeCreateMany(createDataArray, options)` — bulk create
- `collaborativeDelete(drawingId, sceneId, options)` — delete with `{ ibDelete: true }` to bypass protection

**Creation option flags** used to coordinate behavior across hooks:
- `ibCreation: true` — injected by `collaborativeCreate`; signals a tool-initiated creation so `preCreateDrawing` skips clearing connections and suppressing auto-open
- `ibRequestingUser: userId` — passed from socket handler into `createDrawing` hook so the correct client opens the edit dialog
- `skipAutoOpen: true` — prevents the edit sheet from opening after note creation

### v13 fillAlpha Migration

Foundry v13 rejects updates on drawings where `fillAlpha === 0 && strokeWidth === 0` (no visible content). Legacy IB notes used `fillAlpha: 0` for handout/media/pin types.

Two mitigation points:
1. `canvasReady` hook — GM scans all scene drawings and batch-updates `fillAlpha: 0` → `0.001` once
2. `collaborativeUpdate` — patches `fillAlpha: 0.001` into any update touching a legacy note

When creating new notes always use `fillAlpha: 0.001` (not `0`) for transparent types.

### Fonts

Module fonts are declared as `@font-face` rules at the top of `styles/style.css` — **not** in `module.json`. The four custom fonts are: Rock Salt, Caveat, Typewriter Condensed, IB Special Elite. Font files live in `assets/fonts/`. After declarations in CSS, `document.fonts.load()` is called in the `ready` hook to eagerly load them so PIXI.Text can use them before any canvas rendering.

> Do not add a `fonts` array to `module.json` — fonts are managed exclusively in CSS.

### Hidden Notes (GM Visibility)

IB notes support GM hide/reveal via the right-click context menu (`document.hidden`). The implementation works around Foundry v13's rendering pipeline:

- **`_getTargetAlpha()`** is overridden to return `0.4` for GM when `document.hidden`. This is the correct hook: Foundry's `Drawing._refreshState()` calls `this.alpha = this._getTargetAlpha()` on every render tick, so setting `this.alpha` anywhere else gets overridden each frame.
- **`_canView(user)`** returns `false` for non-GM users when `document.hidden`, hiding the note from players at the framework level.
- **`updatePins()`** explicitly sets `pinSprite.visible` and `pinSprite.alpha` based on hidden state, because pins live in `pinsContainer` outside the drawing's PIXI hierarchy and don't inherit container alpha.
- The `updateDrawing` hook watches `changes.hidden !== undefined` to call `updatePins()` immediately when visibility is toggled.
- **Attached pins follow their note** (`isInheritedHidden()` / `isBoardHidden()` in `connection-manager.js`): a `"pin"`-type note joined by yarn (either direction) to ordinary notes is hidden whenever all of those notes are hidden; chains of pins count as one group, and a pin with no ordinary neighbour keeps only its own flag. Derived at render time, never written to flags, so Case Files reveals and the Hide/Reveal menu need nothing extra. Used by `_canView`, `isVisible` (pins only), `_getTargetAlpha` and `updatePins()`; the cache is dropped in `requestGlobalRedraw()`/`updatePins()`, which also sets `refreshState` on placeables whose inherited state flipped. Connection lines with a board-hidden end are skipped for players and drawn at 0.4 alpha for the GM (a child `Graphics` of `connectionLinesContainer`).

### Board Layer — `canvas/board-layer.js`, `canvas/board.js`

Notes are still **Drawing documents** (no data migration), but since 6.0.0 they live on their own layer, `canvas.investigation` (`BoardLayer extends foundry.canvas.layers.DrawingsLayer`), with their own toolbar group. Players need no core permission (`DRAWING_CREATE` used to be required only because core hides the Drawings group without it).

- **Registration** (`registerBoardLayer()`, `init`): `CONFIG.Canvas.layers.investigation = {layerClass: BoardLayer, group: "interface"}`; `CONFIG.Drawing.documentClass` is subclassed so its `layer` getter returns the board layer for notes (`flags[MODULE_ID].type`) — core creates/adds placeables through `document.layer`; `CONFIG.Canvas.layers.drawings.layerClass` is subclassed so `viewedDocuments()` skips notes. Both extend whatever class is configured at that moment. No compatibility work for modules that replace either class later.
- **Helpers** (`board.js`, import-free): `BOARD_LAYER` (`"investigation"`, also the toolbar control name), `getBoardLayer()`, `isBoardActive()` (= `canvas.investigation.active`, replaces the old `InvestigationBoardState` / "IB mode"), `boardNotes()` (the layer's placeables; every one is a note). `canvas.drawings.placeables` no longer lists notes; `layer.get(id)` reads the scene collection, so `canvas.drawings.get(noteId)` would still work, but the code uses `getBoardLayer()?.get(id)`.
- **Toolbar** (`BoardLayer.prepareSceneControls()`, visible to everyone, order 3.5 = right after Drawings, icon magnifying glass): `select` (the only selectable tool — **must be named `select`**: core starts box-select for a left-drag with that tool, and any other non-button tool would start drawing a core shape) + buttons: seven note types (List included), Notes from Files (GM or `FILES_BROWSE`: `openNoteFilePicker()`, a `type: "any"` FilePicker whose pick becomes a note at the view centre via `createNoteFromFile()`), Batch Edit, Case Files (GM). `paletteClass = null`, `hud` → `null`, `deleteAll()` does nothing (no clear tool).
- **Activation**: `_activate()`/`_deactivate()` add/remove the body class `investigation-board-mode` and reset connection mode/numbers. Pins, yarn, preview line and connection numbers are children of the board layer (inactive layer = `interactiveChildren: false`, so pins only react while the board is active). Note body cursor `grab` is set in `CustomDrawing._refreshState()`.
- **Delete key** (`_onDeleteKey`): every selected, unlocked, not-dragged note is deleted for every user, like the right-click Delete (core would allow only the author/GM): one direct `deleteEmbeddedDocuments` for what the user owns, `collaborativeDelete` for the rest.
- **Copy/paste**: `_getCopyableObjects` = all selected notes (core requires `DRAWING_CREATE`); `copyObjects` turns Cut into Copy for non-GMs; `pasteObjects` creates copies through `collaborativeCreateMany` (connections cleared, no auto-open, `pasteDrawing` hook still called). A GM's cut keeps core's behaviour; the cross-scene delete passes `preDeleteDrawing` via its `replacements` option.
- **Undo**: core files every Drawing event on `canvas.drawings` (`canvas.getCollectionLayer("drawings")`). The Drawings layer subclass's `storeHistory` moves note events to the board layer's history: update/delete split by flags; create events carry only ids, so the entry is filed and the note ids are moved out in a microtask (documents are created synchronously right after). Events with `ibSocket` (GM acting for a player) are dropped. The board layer's `_onUndoCreate`/`_onUndoDelete` go through `collaborativeDelete`/`collaborativeCreateMany` (keepId) so players can undo. A player's update rerouted in `preUpdateDrawing` is never recorded (history is written from the server response). **Unverified in a live client.**
- **Placeables sidebar** (v14 core, `PlaceableDirectory`): it makes one tab per layer from `CONFIG[documentName].sidebar.applicationClass`, so the Drawings tab and the board's tab (magnifying glass) are the same `DrawingTab` class, both reading `canvas.drawings`. `registerBoardLayer()` replaces that class with `makeDrawingTab()`'s subclass: the tab created while the directory's selected tab is `"investigation"` gets `options.ibBoard`, its own id (`investigation-tab`, core would give both `drawings-tab`), `layer` → the board layer, and lists only notes; the Drawings tab lists no notes. With `layer` right, core's Hide/Show and Lock/Unlock (which act on `layer.controlled` when the row is selected) work on notes. Delete from an unselected note's row passes `ibDelete` (the bulk-deletion guard would refuse it). Hide/Show is the same plain `hidden` update as the note menu's Hide/Reveal; Case Files only follows it like any other note visibility change.

**Cursor behaviour:**
- Note body → `grab` (set in `CustomDrawing._refreshState()` while `isInteractable`)
- Pin sprite → `pointer` (set in `updatePins()` in `connection-manager.js`)
- Rotation / scale handles → `pointer` (set in `_applyHandleVisibility()`)

### Permission Overrides in CustomDrawing

```javascript
_canControl(user, event)   // returns true for all IB notes
_canDrag(user, event)      // returns true unless locked
_canView(user, event)      // returns true for all IB notes; false for non-GM when document.hidden
_getTargetAlpha()          // returns 0.4 for GM when document.hidden; delegates to super otherwise
```

`CustomDrawingSheet._canRender(options)` also returns true for all IB notes.

> **`DrawingDocument` has no `ownership` field.** Foundry v14's `BaseDrawing.defineSchema()` (checked directly against the installed core) has no `ownership` schema field — a `Drawing` document's permission model is `metadata.permissions.delete: "OWNER"` plus the `author` field, evaluated through core's default `testUserPermission`, combined with the `_canControl`/`_canDrag`/`_canView` overrides above. Create payloads used to set `ownership: { default: 3 }`, which Foundry's DataModel silently dropped on every create — it never had any effect, and has been removed from all create payloads (`creation-utils.js`). Don't re-add it; if per-note ownership is ever actually needed, it isn't achievable via the `ownership` key on a `Drawing`.
>
> **Who can delete a note is intentionally permissive.** Everyone can create, edit and delete every note: the right-click Delete and the Delete key (`BoardLayer._onDeleteKey`) both go through `collaborativeDelete` for notes the user doesn't own. (Core's own Delete key only deletes documents where `canUserModify(user, "delete")` — GM or author — which is why the board layer overrides it.) The `preDeleteDrawing` guard only blocks *unselected* bulk operations such as "Clear all drawings" (see Bulk Deletion Protection below). If that ever needs to change (e.g. GM + author-only delete), it requires a real capability check, not a schema/ownership fix.

### Selection Controls and Scaling

Two world settings gate bounding-box display and scaling:
- `showSelectionControls` (default `false`) — shows the selection border and handles on non-handout, non-pin notes when selected
- `allowScaling` (default `false`) — when controls are shown, also shows the scale handle; rotate handle is always shown when controls are on

**Implementation in `_refreshState()`:**

- `handout` — returns early (Foundry handles it normally; resize handles remain)
- `pin` — explicitly sets `this.controls.visible = false` and returns
- all others — hides controls if `showSelectionControls` is off; otherwise calls `_applyHandleVisibility()`

**`_applyHandleVisibility()`** iterates `this.controls.handles.children` and sets visibility **and cursor** by handle name:
- `"rotate"` → `visible = true`, `cursor = 'pointer'`
- `"scale"`, `"scaleX"`, `"scaleY"` → `visible = allowScaling`, `cursor = 'pointer'`
- anything else (translate handles) → `visible = false`

**`controls._refresh` monkey-patch** — `ShapeControls._refresh()` resets all `handle.visible` to true on every render tick. Since `this.controls` is recreated fresh on every `draw()` call, `draw()` monkey-patches `controls._refresh` in-place to call `_applyHandleVisibility()` after the base refresh. The patch only applies to non-handout, non-pin IB notes.

**Sprite resize on scale** — `_doUpdateSprites` reads `this.document.shape.width` / `this.document.shape.height` as the authoritative rendered size (not the settings values). The `updateDrawing` hook detects `shapeChanged` and also checks for sprite/document dimension mismatch (tolerance 5px), triggering `placeable.refresh()` either way.

**Text size is NOT tied to note scale** — font size uses `settingsWidth` (from settings) as the reference, so scaling the note gives more text wrap space without changing the font size:
```javascript
const settingsWidth = game.settings.get(MODULE_ID, "stickyNoteWidth") || 200;
const fontSize = (settingsWidth / 200) * baseFontSize * fontBoost;
// word wrap uses document shape width (actual rendered width)
```

### Pin Note Context Menu

Right-clicking a pin-only note (type `"pin"`) shows a context menu with:

- **Convert to…** — six options: Sticky Note, Photo Note, Index Card, List, Handout Note, Audio Note (no Video Note: video notes have no pin, so the yarn would lose its anchor; no Document Note)

The pin sprite (which lives in `pinsContainer` as a PIXI sibling, not a child of the Drawing) intercepts all pointer events. The `pointerdown` listener checks `event.button === 2 && noteData?.type === "pin"` to forward right-clicks to `drawing._showContextMenu(event)`. Other note types fall through to `onPinPointerDown` (connection mode).

**`_convertToNoteType(targetType)`** — instance method on `CustomDrawing` (called as `this._convertToNoteType(targetType)`; `this.document.id` is the pin being converted) in `custom-drawing.js`:
1. Reads the source pin's position and connections; collects all *incoming* connections from other notes pointing at the pin
2. Creates the new note type at the same position via `createNote` **first** — if this fails, or comes back empty because the requesting player lacks `DRAWING_CREATE` and the socket round-trip times out, the conversion aborts before the pin is touched (see Collaborative Editing → create round-trip below)
3. Restores outgoing connections/linked object on the new note, and re-points incoming connections (`targetId: pinId` → `targetId: newDoc.id`) via `updateIncomingConnections()` in `connection-manager.js` — both run concurrently
4. Deletes the pin last, via `collaborativeDelete`, only once the replacement note and all remaps are confirmed to exist

### Note Positioning

**Toolbar cascade** (`createNote` in `creation-utils.js`) — when no explicit `x`/`y` is provided, new notes are staggered diagonally so they don't stack. Step size is 15% of the note's own dimensions, capped at 80 world units, cycling every 6 notes back to center.

**Connection-mode right-click menu** (`onCanvasRightClick` in `connection-manager.js`) — since the right-click always fires on the source note's pin, a minimum-distance push is applied:
- Direction: from viewport center (`canvas.stage.pivot`) toward source note center; 30° fallback if the note is within 10 world units of center
- `minDist = srcHalfDiag + tgtHalfDiag + 40` (all in world units — **no** `sceneScale` factor)

**Coordinate system note** — `document.shape.width/height` are the raw stored values (e.g., 200 for a sticky note) and equal the note's actual world-space rendered size. `sceneScale` (from `getEffectiveScale()`) is used only when *positioning* a new note (`x = viewCenter.x - width * sceneScale / 2`), not when computing distances or sizes from existing documents. Never multiply `shape.width` by `sceneScale` — that will undercount by the scale factor.

### API Patterns

Always use namespaced Foundry APIs:

```javascript
// Templates
foundry.applications.handlebars.loadTemplates()

// Class references (not globals)
const Drawing = foundry.canvas.placeables.Drawing;
const DrawingConfig = foundry.applications.sheets.DrawingConfig;
const FilePicker = foundry.applications.apps.FilePicker.implementation;
const TextEditor = foundry.applications.ux.TextEditor.implementation;
const DocumentSheetConfig = foundry.applications.apps.DocumentSheetConfig;
const DrawingDocument = foundry.documents.DrawingDocument;
const BasePlaceableHUD = foundry.applications.hud.BasePlaceableHUD;
```

### Window palette: `ib-app`

Every module window has the class `ib-app` (in `DEFAULT_OPTIONS.classes`; `CustomDrawingSheet` adds it on top of core's). The top of `styles/style.css` defines its palette (`--ib-paper`, `--ib-panel`, `--ib-edge`, `--ib-ink`, `--ib-muted`, `--ib-faint`, `--ib-accent`, `--ib-accent-strong`, `--ib-on-accent`, `--ib-font`), with a light set and a dark set under Foundry's dark theme, and sets the window background, text color and font from it. Systems restyle windows (City of Mist: purple uppercase `form button`, its own button font), so dialog CSS uses these variables, never hard-coded greys or text colors that rely on the theme. Base rules for buttons and options are wrapped in `:where()` so any dialog rule written later wins. The video player stays a dark screen in both themes; the note previewer keeps its transparent background.

### Handlebars helpers: two arguments at most

Systems and modules replace Foundry's global helpers: City of Mist registers `or`/`and` as `(a, b) => …`, so `(or a b c)` silently ignores `c` (the media note preview rendered empty in CoM worlds). In templates, use `or`/`and` with two arguments only; compute anything longer in `_prepareContext` (e.g. `showImagePreview`, `showTextFields`).

### Scene Tool Buttons

Defined in `BoardLayer.prepareSceneControls()` (not the `getSceneControlButtons` hook). Every tool but `select` is `button: true` with an `onChange` callback (see the user's note: `onChange`, not `onClick`).

### Custom Sheet Registration

```javascript
DocumentSheetConfig.registerSheet(DrawingDocument, "investigation-board", CustomDrawingSheet, {
  label: "Note Drawing Sheet",
  types: ["base"],
  makeDefault: false,  // CRITICAL — must be false, or ALL drawings use custom sheet
});
```

IB notes explicitly set their sheet at creation time:

```javascript
flags: { core: { sheetClass: "investigation-board.CustomDrawingSheet" } }
```

### Text Truncation

`truncateText(text, font, noteType, fontSize, width, height)` in `utils/helpers.js`. `_computeCharLimit()` estimates capacity geometrically from the note's *actual rendered dimensions* (`width`/`height` in world px) and `FONT_WIDTH_FACTORS[font]` (average character width as a fraction of font size, derived from the module's `FONTS` list in `config.js`) — not a stored per-font/type lookup table. Photo notes only count the caption strip (~20% of height, clamped 30–70px) as usable text height; everything else uses `height - 60`. This is why scaled/resized notes automatically get more or fewer characters without any extra code.

### Handout Auto-Resize Fix

`updateDrawing` hook compares sprite dimensions against document dimensions (tolerance: 5px). If mismatch detected, calls `placeable.refresh()`. This fixes resize handles not updating visuals after release.

### Bulk Deletion Protection

`preDeleteDrawing` hook returns `false` for IB notes unless `options.ibDelete` is set (menus, Delete key, undo), `options.replacements` is set (core GM cut & paste across scenes), or the placeable is currently controlled (selected). This prevents "Clear All Drawings" (which works on the whole Drawing collection, notes included) from deleting IB notes.

### creation-utils.js helpers

Key exported functions beyond `createNote`:

- `createTextIndexFromPage(page)` — creates an Index Card from a text-type journal page. Calls `stripHtml()` to get plain text, prefixes the page title, auto-links the page UUID.
- `createDocNoteFromPage(page, background)` — creates a Document Note from a text-type journal page. Calls `sanitizeForPixiHtml()` to convert journal HTML to PIXI.HTMLText-safe markup (preserves `<b>`, `<i>`, `<u>`, `<s>`, `<p>` with text-align; strips images, figures, tables, divs).
- `getRandomCassetteImage()` — synchronous; picks a random entry from `CASSETTE_IMAGES` and returns the full asset path.
- `getRandomVideoImage()` — synchronous; picks a random entry from `VIDEO_IMAGES` and returns the full asset path.
- `getNoteDimensions(noteType)` — single source of truth for a note type's default `{width, height}` (settings-backed for sticky/photo/index/handout; fixed for media/pin/document). Also used by `onCanvasRightClick()` in `connection-manager.js`.
- `buildNoteCreateData({x, y, width, height, fillColor, fillAlpha, flags})` — assembles the Drawing creation payload skeleton (author, shape, invisible stroke, lock state, flag wrapping) shared by every create-a-note helper.
- `swapNoteFrame(drawingDoc)` — swaps a photo note to a handout or back **in place** (same id: connections, link, stamp, `revealId` stay). See Frames below.

### Frames: photo ↔ handout (issues #58, #60)

A picture note has two frames: `photo` (polaroid + caption) and `handout` (image only). Shared logic in `creation-utils.js`: `otherFrame()`, `handoutSize(image)` (natural size capped at 500px, also used by `createHandoutNoteFromPage`/`createNoteFromEntry`), `photoCaption(flags)` (`???` stays; a Case Files entry's label wins, since renames don't reach handouts; else stored text, else the link label) and `reframe()` (new size/fill/flags, centred on the old note).

- **Alt+drop** — `dropCanvasData` reads `event.altKey` and passes `frame: "other"` to `_createNoteFromDrop()` (sidebar) and `createNoteFromEntry()` (Case Files row; also Alt+click "Add to board"). The photo/handout creators (`createPhotoNoteFrom{Actor,Item,Scene}`, `createHandoutNoteFromPage`, `createNoteFromEntry`) take a `frame` option and run their payload through `applyFrame()`. API `caseFiles.place(target, {frame})` accepts `"photo"`/`"handout"`.
- **Context menu** — "Show as Handout" / "Show as Photo" on photo/handout notes calls `swapNoteFrame()` (all users; routed through `collaborativeUpdate`, every key is socket-whitelisted).
- **Rendering a type change** — `updateDrawing` calls `placeable.draw()` (not `refresh()`) when `flags.type` changed, so the per-type controls patch is rebuilt; `_doUpdateSprites()` tracks `_ibLayoutType` and destroys the layout sprites (`bgShadow`, `bgSprite`, `photoImageSprite`, `photoMask`, `noteText`, `stampSprite`) when the type differs, because each layout reuses whatever sprites it finds (a leftover would keep the old shadow, or stack the polaroid frame over its photo).

`stripHtml(html)` and `sanitizeForPixiHtml(html)` are module-private (not exported) helpers in `creation-utils.js`:
- `stripHtml(html)` — converts HTML to plain text, preserving paragraph and line breaks. Used by index card creation.
- `sanitizeForPixiHtml(html)` — converts HTML to PIXI.HTMLText-safe markup. Whitelisted tags: `b`, `strong`, `i`, `em`, `u`, `s`, `strike`, `br`, `p`, `span`, `font`. Preserves `text-align` on `<p>` tags. Non-whitelisted tags are stripped (text content kept).

### Bulk Import

`importFolderAsNotes(folder)` and `importPlaylistAsNotes(playlist)` in `creation-utils.js` create notes in a grid layout using `collaborativeCreateMany`. Supports Actor, Item, Scene, and Playlist folder types. Uses `foundry.applications.api.DialogV2.wait()` for confirmation, with an optional lo-fi audio effect checkbox for playlist imports.

### Additional Context Menus

Beyond the directory context menus documented above, these hooks extend creation:

- `getHeaderControlsImagePopout` — adds "Create Handout Note" to the Image Popout header controls via `onClick` + `app.options.src` (v14 pattern; the old `renderImagePopout` + `menu.controls-dropdown` approach no longer works)
- `getJournalEntryPageContextOptions` — journal page context options:
  - **Text pages** → "Text to Document Note" via `createDocNoteFromPage(page, background)` — prompts for background (parchment/old paper/white paper) then creates a document note with PIXI.HTMLText-safe markup

> **v14 note:** `renderJournalSheet` / `renderJournalPageSheet` + `app.contextMenus` was the v13 approach for journal image context menus. In v14, `JournalEntrySheet` is AppV2 and has no public `contextMenus` array — that feature is currently absent. Use `getHeaderControlsJournalEntrySheet` hook if re-implementing.

### Video Player (`apps/video-player.js`)

`VideoPlayer` extends `HandlebarsApplicationMixin(ApplicationV2)`. One singleton per drawing (`id: "video-player-{drawingId}"`). Opened by clicking a video media note on canvas, or via GM broadcast (`openVideoPlayer` socket action).

**Format system** — `VIDEO_FORMATS` in `config.js` defines five formats (`cctv`, `crt`, `flatscreen`, `filmProjector`, `cellphone`). Each has `aspectRatio`, `padding`, optional `mechanicalSfx`, and `defaultEffects`. Format key stored in `flags.videoFormat`; effects stored in `flags.videoEffects`. Window sizing actually uses `window.innerWidth * 0.6`, not a per-format value.

**Visual effects (RAF-based):**

- `filmGrain` — canvas element drawn at 30fps via `requestAnimationFrame`; intensity configurable
- `timestamp` — live running clock overlay, driven by `video.currentTime` + `recordingStartISO`; shares the grain RAF loop when both are active
- `trackingGlitch` — CSS animation `div` appended at random intervals (`_startGlitchInterval`)
- `rollingShutter` — one-shot CSS animation on open
- `mechanicalSound` — plays `format.mechanicalSfx` via `game.audio.play()` on open

**Broadcast mode (GM only):**

1. GM clicks "Open for All" (`_startBroadcast`) → `activeVideoBroadcasts.set(drawingId, ...)` + emits `openVideoPlayer` socket action
2. GM `play`/`pause`/`seek` events emit corresponding socket actions
3. Non-GM clients receive events and call `app.syncPlayback(action, currentTime)`
4. A click-to-play overlay (`ib-click-to-play`) handles browsers that block autoplay

`applyEffects(effects)` — hot-reloads running effects from the open edit dialog without closing/reopening the window.

`updateTimestampStyle({ x, y, fontSize, color })` — partial live update of timestamp position/color from the edit dialog sliders without triggering a full `applyEffects`.

**Edit dialog integration** — `CustomDrawingSheet._activateListeners()` wires up live preview for open `VideoPlayer` instances:

- Timestamp X/Y/size/color sliders call `getPlayer()?.updateTimestampStyle(...)` on `input`.
- Any change in the effects tab panel debounces 500ms then calls `getPlayer()?.applyEffects(this._readEffectsFromForm())`.
- "Reset effects" button applies the current format's `defaultEffects` to all effect checkboxes without saving.
- "Preview Video" button opens a `VideoPlayer` for the note inline.
- Foundry AppV2 intercepts bubbled `change` events in capture phase — attach listeners directly to checkboxes/radios (target-phase) to reliably receive them.

### Case Files (GM organizer) — `utils/case-files.js`, `apps/case-files.js`, `templates/case-files.html`

A GM / Assistant GM-only window (scene tool "Case Files", `visible: game.user.isGM`) for staging and tracking investigation assets. Players have no UI for it; they only ever see notes on the board. Replaced the earlier player-facing "Discovered" gallery.

- **Data:** world setting `caseFiles` = `{ entries: { [id]: { id, kind: "image"|"text"|"actor"|"item"|"scene"|"audio"|"video", sourceUuid, src?, label, image?, text?, portrait?, sourceKey, comment, revealed, groupId, sort, addedAt, by } }, groups: { [id]: { id, name, comment, collapsed, sort } } }`. All writes go through `mutate()`, which serializes read-modify-write on the setting. World-readable like any setting: **GM comments are UI-hidden, not secret** (readable from the console).
- **Adding:** drop Actors, Items, Scenes, Journals, journal pages, Playlist sounds or Folders on the window (or on a group). There is no "Add to Case Files" menu item; discovering a document from a context menu (below) adds it quietly if it isn't in yet. A Journal expands to its image/text pages, and a Folder to its contents. Either becomes a new group when it yields more than one entry. Duplicates (same `sourceUuid`) are skipped. One click, no prompt. The default `label` is the actor's display name (`characterNameKey`) or the document name, and it is editable inline.
- **`revealed` (row discovery icon, group `n/m` badge)**: the row icon uses the directory-marker symbology and cycle (`markerInfo()` + `cycleDiscovery()`: actors hidden → partial → full, others hidden ↔ full), centered at ~half the row height; the group badge reveals all, or hides all once all are revealed, via `setRevealed()` (so partial actors keep their name withheld). `setRevealed()` sets `hidden` on every IB note made from the entry (`flags.revealId`) **or** linked to its source (`flags.linkedObject` UUID), across all scenes. New entries start revealed only if they already have notes on the board and all of them are visible.
- **Page access (`syncPageAccess`)**: revealing an image/text entry also sets its journal page's `ownership.default` to Observer (hiding sets None), so the page shows in the player's Journal sidebar and the note's "Open" item works. The sidebar only lists a journal at Observer, so when the journal must be raised, its other inheriting pages are first pinned to the old level, the old level is stored in the journal's `flags.investigation-board.priorDefault`, and it's restored once no page is visible. A `preCreateJournalEntryPage` hook makes pages added to a raised journal start at that stored level, not Observer. Only `default` is touched; compendium pages are skipped. Import only grants, never hides.
- **Actor/Item access (`syncDocAccess`)**: a *fully* discovered world Actor/Item gets `ownership.default` raised to Limited (shows in the players' sidebar, limited sheet), the old level kept in its `flags.investigation-board.priorDefault`. Hidden or partial (name withheld) restores it, only if Case Files raised it and it's still Limited. `syncAccess()` = pages + actors/items. Scene ownership is never changed: scenes are locations (photo notes); activating one is a separate journal control (below).
- **Media (audio/video) entries**: every media note with a file belongs to an entry. The active GM registers unmatched notes on create/path change and on `ready` (`registerMediaNotes`, debounced via `queueMedia`): a note linked to a PlaylistSound adds that sound (`kind: "audio"`, `sourceUuid` = sound, `src` = its path); any other note adds a bare-file entry (`sourceUuid: null`, `src` = file). Notes match media entries by file too (`mediaOf(flags)` → `kind:src` in `collectNotes()`/`entryOf()`), so every note playing the same file reveals together. `identityOf()` (sourceUuid, or `kind:src`) is the dedupe key, incl. import. "Open" on a video entry opens its note's `VideoPlayer`; on audio, a local preview (second click stops). Notes made from an image/text entry (`revealId`, no `linkedObject`) get "Open" via the entry's `sourceUuid` (`openableUuid()` in `custom-drawing.js`); pages open inside their journal at that page.
- **Discovery levels** (`discoveryOf(entry)` → `"hidden"` | `"partial"` | `"full"`): `revealed` = notes visible; actor entries also carry `unnamed` (partial = revealed + unnamed: face shown, every photo note reads `???`, link label relabelled `{???}`). `setDiscovery(ids, level)` writes names first, then visibility (a partial reveal never flashes the name). `setNameHidden(id, bool)` (API/internal only — the window no longer has a separate name toggle) flips `unnamed` alone. `syncNoteNames()` writes `???` or the label into **all** the actor's photo notes, including ones already reading `???`: a full reveal is when players learn the name. While `unnamed`, name sync is off both ways (`namedNotes()` → `[]`, `labelFromText()` → null), so neither a GM rename nor a player's guess crosses over. New actor entries start `unnamed` if all their existing photo notes read `???`.
- **Context menus (GM only, one click):** Item/Scene directories, journal page TOC and Journal directory get "Discovered by Players" / "Hide from Players"; the Actor directory gets "Partially Discovered" / "Fully Discovered" / "Hide from Players" (`discoveryMenu()`). Each item is hidden when it would change nothing. A Journal acts on all its image/text pages (mixed levels show both items). Removing an entry is done from the window only.
- **GM-created notes follow their entry:** a `preCreateDrawing` hook (GM creator only, incl. not socket-routed player requests) sets `hidden = !revealed` when the payload has no `hidden`, and `???` for photo notes of an unnamed actor — so dragging a partially discovered actor onto the board doesn't leak its name.
- **Notes from an entry** (`createNoteFromEntry()` in `creation-utils.js`): drag a row's thumbnail onto the canvas (`dropCanvasData` with `data.type === "IBCaseEntry"`) or click "Add to board". The note type follows the kind: image → handout, text → index (`composeEntryText()`), actor/item/scene → photo. The note starts with `hidden = !entry.revealed` and carries `flags.revealId`, with no `linkedObject`.
- **Notes already on the board** (made before their asset was in Case Files, or linked to another copy of it: a compendium actor, an item on an actor's sheet, or nothing): dropping a Case Files row **onto a note** (not a pin) calls `attachNotes(entryId, [note])`: writes `flags.revealId` (which wins over `linkedObject` in `collectNotes()`), then names (`syncNoteNames`/`pushLabel`) and visibility follow the entry. Right-click → "Add to Case Files" (GM, shown while `canAddNote()`; acts on all selected notes when the clicked one is selected) calls `addNotes()`: a link to an addable document adds that document, a media note its file, anything else becomes an entry of its own (`entryFromNote()`: `sourceUuid: null`, image kind for photo/handout, text kind for sticky/index/document with the first paragraph or document title as label; an image note keeps its caption as written, "???" included; without one it's named by `readableFileName()` only when the file name reads like words, else "Photo"/"Handout") tagged via `revealId`. `identityOf()` falls back to `entry:<id>` for these, so re-importing an export doesn't duplicate them; "Open" on one shows its image (`ImagePopout`, local) or pans to its note.
- **Note ↔ entry ties are ids only** (user's rule: never file paths or names — those differ between world and `assets/` folders and break on export). `matchNote()` order: `revealId` (an existing entry outside the matched set means the note is someone else's), linked UUID, `revealSource`, then a media note's file (a bare media entry's identity). Entry ids are `stableEntryId(sourceUuid)` (bare media: `kind:src`; note-made: `note:<drawing uuid>`), so removing a document and adding it again gives the same id. Notes made from / joined to an entry store `revealSource` (the entry's source UUID); `repairNotes()` (active GM: `ready`, after adding entries, after import) backfills it and re-points notes whose `revealId` entry is gone but which matched through their source. A UUID also matches through Foundry's `_stats.compendiumSource` (`compendiumSourceOf()`), so a note linked to a compendium actor matches the world actor imported from it. Dropping a clue document onto a note (`dropCanvasData`, actor-onto-photo replace) clears `revealId`/`revealSource`, so the note follows the new link. Notes made before 6.x stored only a random `revealId`; if that entry was removed they can't be matched by id and must be joined once (row dropped on the note, or the menu below).
- **Stand-ins and the join menu:** an entry made from a note alone (`isStandIn()`: no `sourceUuid`, no `src`) is deleted by `attachNotes()` once its notes have joined another entry, so joining never leaves a duplicate. A source-less photo/handout (no link, no `revealSource`; not in Case Files, or only in a stand-in) gets "Add to Case Files" as a **submenu** when `similarEntries()` finds real-asset entries with the same `image`: one item per entry (→ `attachNotes`), then "New Entry" (→ `addNotes`, while `canAddNote`). The same-picture test is only a suggestion the GM clicks; ties are still ids. Example: a "???" photo made from an actor's entry that was removed and re-added joins that actor's entry instead of becoming a "???" duplicate; the entry's discovery level then decides "???" vs the name.
- **Name sync (both ways):** renaming an entry (`updateEntry`) writes the label into its "named notes" (`pushLabel`, update option `ibCaseLabel`). Named notes are those made from the entry or linked to its source, of the matching type: photo for actor/item/scene, index for text, where an index card's first paragraph is the name and the body is kept. Editing a named note's text, by anyone (player edits arrive through the GM socket), is picked up by the active GM's `updateDrawing` hook (`onNoteTextEdited`), which adopts it as the label and pushes it to the other notes. Notes reading `???` are never synced either way, so a rename can't leak a name. Edits made while no GM was online are adopted on `ready` (`adoptOfflineLabel`): the most recent note edit (`_stats.modifiedTime`) after the entry's `labelAt` wins.
- **Show to Players** (row eye button, journal clue eye, API `caseFiles.show()`): `showEntryToPlayers()` opens Foundry's `ImagePopout` and calls its `shareImage()`, the same as the core "Show Players" button. Picture: actor (portrait/token per entry), item img, image page src, and for a scene its full `background.src`, not the thumbnail. A hidden entry is discovered first (actors partially, so the popout title is `???`; others fully); an already discovered entry keeps its level. Text/audio/video entries have no button.
- **Reset** (`resetDiscovery(ids)` = `setDiscovery(ids, "hidden")`, API `caseFiles.reset()`): group header button (shown while the group has anything revealed) and a toolbar "Reset all" (disabled when nothing is revealed). Hides every note (attached pins follow), withdraws sidebar access. One click, no confirm.
- **Groups:** inline-renamed (a new group is created as "New Group" with its name field focused), collapsible, with a GM comment and a clickable `n/m` reveal-all badge. Rows can be dragged between groups or reordered (drop on a row = insert before it). Deleting a group moves its entries to "Ungrouped".
- **Sort within groups** (toolbar segmented control, client setting `caseFilesView`, per GM): `manual` (default, the GM's drag order), `kind` (actor → item → scene → image → text, then A–Z) or `alpha` (A–Z, locale-aware, numeric). Groups always stay, in the GM's order, with all their controls; only the row order inside each group changes. In `kind`/`alpha` rows can still be dragged to another group (they land at the end of its manual order), but a drop inside the same group does nothing, so the stored manual order is never disturbed.
- **Public API** (also `investigationBoard.caseFiles.macros(targets?)`, `investigationBoard.maps.macros(scenes?)` and `investigationBoard.controls.{press(markup, part), parts()}`, see Case Files macros) (`scripts/api.js`, registered in `init` via `registerApi()`; fires `investigationBoard.apiReady`): `investigationBoard.open.caseFiles()` / `.open.batchEdit()`, and `investigationBoard.caseFiles.{open, close, entries, entry, groups, status, add, remove, discover(targets, level="full"), hide, show, reset(targets?), place, export, import}`. A target is an entry, entry id, Document or UUID (arrays OK); `entryOf()` resolves a string as an entry id first, then a source UUID. Read calls return deep clones (never the setting's cached objects). Writes go through the same `case-files.js` functions as the UI, so they stay GM-only; `discover()` on a Document/UUID not yet in Case Files adds it first (`discoverDocuments()`, same as the sidebar menu). Both API objects are frozen; keep the surface additive — macros depend on it.
- **Export / import:** toolbar buttons. `exportCaseFiles()` downloads `{format: "investigation-board.case-files", version: 1, groups, entries}` as JSON (`foundry.utils.saveDataToFile`). Import picks the JSON with Foundry's FilePicker (`type: "text"`, any browsable source) and fetches it. `importCaseFiles(json)` **merges, never overwrites**: entries whose `sourceUuid` is already present are skipped (re-importing is harmless), id clashes get a fresh id, groups are reused by id or created. Imported entries then apply their state to this world's notes (`syncNoteNames` → `syncNoteVisibility`) and refresh from their sources (`syncEntry`). Notes themselves are not exported (they live in scenes); in another world, sources resolve only if the UUIDs exist there (e.g. compendium imports keep cached label/image/text and show "Source deleted" otherwise).
- **Window details:** client-side filter (label + comment); a re-render keeps focus, caret and in-progress text (`_preRender`/`_onRender`); scroll is kept via `PARTS.scrollable`. The note-count badge pans to the entry's notes, cycling through them and switching scene if needed. The window re-renders (debounced) on note create/delete/hidden changes.
- **Hot sync (active GM client only):** `updateJournalEntryPage` (src/text), `updateActor` (img/prototypeToken), `updateItem` (img), `updateScene` (thumb/background), plus a `reconcileCaseFiles()` pass on `ready`, refresh the entry and `propagate()` into notes with that `revealId`. The label never comes from the source document; it only syncs with the notes, as described above. `reconcileCaseFiles()` also migrates the legacy `revealedAssets` setting (old Discovered entries arrive as revealed and ungrouped).
- **Markers (GM only):** an archive icon (not discovered), amber user-secret icon (partially discovered actor) or circle-check icon (discovered; the eye is reserved for Show to Players, Foundry's own icon for it) next to Actors, Items and Scenes in the directories and next to pages in the journal TOC, plus an `n/m` pages badge on journals. Markers are one-click toggles (`asToggle()`, which stops click/dblclick propagation so the row's sheet doesn't open): actors cycle hidden → partial → full → hidden (`nextLevel()`), others toggle hidden ↔ full; the journal badge discovers all its Case Files pages, or hides them all when every one is already revealed. Documents not in Case Files have no marker; they're added via the context menu or by dropping them on the window.
- **Actor photo notes:** no Actor context-menu create items. Dragging an actor to empty canvas creates a linked photo note. Dropping one onto an existing photo note asks to confirm, then replaces its image/name/link (`_replacePhotoNoteWithActor()` in `main.js`; a note reading "???", or an `unnamed` actor, keeps "???"). The note's "Open" menu item is shown only to the GM or users with Limited+ on the linked document (`canOpenLinked()` in `custom-drawing.js`).
- **Unverified in a live Foundry client** — written against the v14 core source only.

### Journal clue controls — `utils/journal-clues.js`

The GM's case journal is a control sheet for Case Files (not meant for players). Registered in `init` via `registerJournalClues()`.

- **Text pages:** dropping a Case Files row into a ProseMirror editor writes `@Clue[key]{Label}` (`key` = `clueKey(entry)`: source UUID, or entry id for a bare media file; resolved by `resolveClue()`). Shift+drop of a scene (row or Scene sidebar entry) writes `@Activate[sceneUuid]{Label}`. The drop is a ProseMirror plugin added in `createProseMirrorEditor` and **moved ahead of core's `contentLinks` plugin** (which claims every drop it can't resolve and inserts nothing). Other drops fall through to core.
- **Enricher** (`CONFIG.TextEditor.enrichers`, id `ib-clue`, `onRender` binds events): renders a clue-coloured pill: kind icon + label (`.ib-clue-link`, both pinned to `--ib-clue-ink`), discovery button (`.ib-clue-reveal`: dark red eye-slash = not discovered, orange user-secret = partial, green eye = discovered — journal only; Case Files and directory markers keep their own symbols), a black activate button (`.ib-clue-activate`, dimmed when already the active scene) on scene clues and `@Activate` controls, and a black GM-only Show to Players image icon (`.ib-clue-show`, `showClue()`) on actor/item/scene/image clues (photo form: top-left corner). Region controls (`@Reveal`) use Foundry's Regions icon (`game-board`, regular weight) and a black cloud (veiled) / dark blue check (revealed); `@Map`'s reveal-all button uses the same colours. Colours are `--ib-clue-*` variables. Text pills always use the light set on their own solid paper background (a tint over `#fbf4e2`), never following `.theme-dark`: a dark-theme UI often shows journal pages on light parchment, and the dark set was unreadable there. Hotspots (on images) use the dark set; photo-form buttons sit on light chips with the light set.
- **Picture preview:** hovering a control's kind icon (link form) or the photo (photo form) shows its picture (`setPreview()` → `data-ib-tip-image`, see Tooltips) — entry/source image, actor portrait, a scene's full background, a region's illustration or its scene. Players with Observer only get previews of discovered clues / revealed regions.
- **Photo form:** `@Clue[key|photo]{Label}` / `@Activate[uuid|photo]{Label}` (`|photo` is parsed off the key by `parseKey()`; UUIDs never contain `|`). A drop writes the photo form when the world setting `cluePhotoDefault` ("Drop Clues as Photos", Journal Clues section) is on; Alt+drop gives the other form (`dropAsPhoto()`). Toggled with right-click → "Show as Photo" / "Show as Link" (`setPhoto()` → `rewriteInText()`, the same nth-occurrence rewrite as Remove). Renders a ~96px polaroid floated right, so the paragraph wraps around it (the page content becomes `display: flow-root` so a photo near the end stays inside the page): the active theme's `noteBackgrounds.photo` frame, photo inset at the same percentages as `CustomDrawing` photo notes, caption in the world `font` + theme ink, tilt seeded from the key. Picture: `pictureOf()` = entry image → source img/thumb/image-page src → theme cassette/video image → kind icon (text pages). Undiscovered = grayscale photo; the reveal button sits in the pin spot. Text only: hotspots stay pills. Limited users get a black photo-sized block.
- **Icons:** every icon inside a control is `<i class="ib-icon" data-icon="name">` (`setIcon()`), drawn by dedicated CSS in `style.css` (font family + per-name codepoint, all `!important`), never by `.fa-*` classes — systems that restyle Font Awesome or journal links can't hide them. A new icon name needs its codepoint added there (from Foundry's `fontawesome/css/all.min.css`); unknown names fall back to the magnifying glass.
- **One code path for clicks and macros:** every click goes through `pressControl({type, key, label}, part)` (exported; API `investigationBoard.controls.press(markup, part)`), parts `reveal` (discovery / region reveal / map reveal-all button), `activate`, `show`, `label` (click), `open` (double-click). The alternate-map menu button isn't a part. Change behaviour there, not in the click handler, so macros stay identical.
- **Interaction:** label click pans to the clue's notes (`panToEntry()`, cycles, switches scene for the GM; 250ms delay so a double-click doesn't also pan); double-click opens the asset (`openEntrySource()`); the small icon cycles discovery (`cycleClue()` → `cycleDiscovery()`, adding a not-yet-tracked document to Case Files first); activate calls `scene.activate()`. Right-click → "Remove Clue Control" (GM or page editors): text controls become `@UUID[key]{Label}` (the nth matching occurrence on the page); hotspots are deleted.
- **Image pages (hotspots):** `renderJournalEntryPageImageSheet` (view mode) wraps the `<img>` in `.ib-hotspot-frame` and places controls from `page.flags.investigation-board.hotspots = [{id, type: "clue"|"activate", key, label, x, y}]` (x/y = 0–1 of the image). GM drops a Case Files row (Shift+scene → activate) or a sidebar Actor/Item/Scene/page/sound (added to Case Files quietly) onto the image; drag a hotspot by its label to move it.
- **Visibility:** GM sees and uses everything. Users with Observer+ on the page see the same controls read-only. Below that, text controls render as a redaction bar (no label text in the DOM) and hotspots are not drawn.
- **Live state:** `refreshClueControls()` updates every on-screen control in place on `createSetting`/`updateSetting` of `caseFiles` (all clients) and `updateScene` with `active`.

### Case Files macros — `utils/clue-macros.js`

Made only on request, one click, no dialog: Clues tab toolbar "Make macros" (every entry), group header code icon (that group), Maps tab toolbar "Make macros" (every Maps scene), scene header code icon (that scene). API `caseFiles.macros(targets?)` / `maps.macros(scenes?)`. Meant for the hotbar and the user's Macro Button module (drop a macro on the scene = a button).

- **Folders** (Macro folders tagged `flags.investigation-board.macroFolder`: `root`, `clues`, `maps`, `group:<id>` (`group:` = Ungrouped), `scene:<id>`): `Case Files Macros / Clues / <group>` and `Case Files Macros / Maps / <scene>`. Group/scene folders follow renames and are deleted once empty.
- **Macros** (script; command `investigationBoard.controls.press("@Clue[key]{Label}", "reveal")`, so a macro does exactly what that control click does): per entry the discovery cycle (`<Label>`) and `Activate: <Label>` (scene entries); per Maps scene each region's reveal cycle (`<Region>`) and `Reveal all: <Scene>`. No "go to"/pan or Show to Players macros (the user's choice); Show macros made earlier count as stale and are deleted on the next run. Icon: entry picture / source img / scene thumb / region illustration (stills only), else a core `icons/svg/` icon.
- **Re-running** matches macros by `flags.investigation-board.control = {type, key, part}`: updates name/img/command in place, moves them between our folders (a macro the GM moved outside our folders stays put), never duplicates. Macros whose clue left Case Files, or whose region/scene left Maps (or was deleted), are deleted (all of that category, whatever the scope of the run); the rest are kept.
- New macros have default ownership: players can't run them; the actions are GM-only anyway.

### Revelation maps — `utils/revelation.js`, `canvas/revelation-layer.js`, `apps/case-maps.js`

Reveal a scene region by region instead of making players explore it (no token vision needed). GM UI is the Case Files **Maps** tab (the old view is the **Clues** tab; `CaseFiles.open({tab})`, last tab remembered). **Terms (user-chosen, use them everywhere):** *Veil* (the cover; never "fog" — Foundry's Fog of War is a separate system), *Regions*, *Illustration*, *Alternate map* and its *Seers*, *Key item*. Region states: Veiled · Seers only · Revealed. Alternate maps were first called "sights"; the code and stored data still say `sight` (setting `sights`, region flag `sight`, `getSights()`…), every UI string and the API say alternate map. Their icon is `ALT_ICON` in `case-maps.js` (also the journal `layer-group` icon codepoint in `style.css`). Keep mechanics system-agnostic: no flavour (orbs, netherworld) in code or labels.

- **Data:** scene flag `flags.investigation-board.revelation = {enabled, sort, veil: {off, blur, desaturate, darken, tint, tintAmount, feather, gmHatch, gmHatchOpacity, gmHatchSize}, alternates: {[sightId]: src}}` (the alternate maps the scene uses; `""`/null = used, no image yet; removed with `ForcedDeletion`) (added by dropping a Scene on the Maps tab; removing sets `enabled: false` and keeps region state; `veil.off` = the "None" preset, no veil, `isVeiledScene()`). Regions are ordinary Foundry Regions the GM draws ("Add region" button, Foundry's Regions icon `fa-regular fa-game-board`: `ui.controls.activate({control: "regions", tool: "rectangle"})`, template mode off, then `releaseAll()`, because core adds a drawn shape to the controlled region and controls each region it creates (`controlObject`); so every click starts a separate region), but **only regions tagged `flags.investigation-board.mapRegion` belong to the map** (GMs use regions for traps, teleports, sounds…). `isMapRegion()`, `mapRegions(scene)`, `setMapRegions(regions, on)`; `sortedRegions()` lists map regions only, `allSortedRegions()` every region. Untagged regions: `revealOf()` → `"hidden"`, skipped by `setReveal()` (so reveal-all/reset/macros/`@Map` never touch them), no illustration, never a hole in the veil. Tagging: regions created by the GM while the Regions layer stays active after the Maps tab's "Add region" button (client `drawingFor` in `case-maps.js`, `preCreateRegion`, not in `templateMode`; cleared on `deactivateRegionLayer`/`canvasTearDown`), or ticked in the scene's **List regions** panel. No migration: regions from before the tag must be ticked there. Map region flags: `reveal` (`"hidden"|"seers"|"all"`), `sight` (sight id or null: its seers may see the region before everyone), `image` (illustration path or null). World setting `sights` (= alternate maps) = `{[id]: {id, name, item: {name, img}|null, users: [userId], sort}}`.
- **Seers:** a user has a sight if the GM switched them on (chip) **or** a world actor they own (`hasPlayerOwner`, OWNER) carries an item whose name matches the key item (case-insensitive) — works in any system. GMs are never seers; they preview a sight instead.
- **Rules:** `revealOf()` ("seers" without a living sight = hidden), `nextReveal()` (with a sight: hidden → seers → all; else hidden ↔ all), `isRevealedToViewer()`, `showsArt()` (an illustration is seen by whoever sees the region, and the GM unless "view as players"; illustrations are never per sight). `viewerAlternate(scene)` = the alternate map of this client's first sight (sight order) that has one on the scene. `viewerSights()` = the player's sights, or the GM's previewed sight. Client-only GM view `{asPlayer, sight}` via `getGMView/setGMView` (never stored).
- **Veil rendering:** a `PIXI.Container` added to `canvas.interface` at `zIndex: -1000` (under every interface layer, above primary, so it covers map, tiles and tokens). Content = a copy of `canvas.primary.background` (anchor/position/scale copied) with a desaturate `ColorMatrixFilter` + `BlurFilter` (blur is screen px: rescaled on `canvasPan`), then tint and darken fills; `darken >= 1` = plain black, no copy. Masked by a sprite of a ≤2048px `RenderTexture` (`renderMask()`): black (clear) rect, veiled map regions in white, revealed ones back in black on top (a revealed region wins where they overlap; holes via `beginHole`), feathered **outward only**: a blur, then `outwardFeather()` (colour matrix ×4, clamped) so the veil stays solid up to and past a veiled region's border (corners included) and fades only outside it, never showing the region's rim. **Only map regions are veiled**: the rest of the scene rect, and a Maps scene with no map region, is never covered. Then **IB notes cut out sharp** (rotated rect, `noteAboveVeil()`: every note but pins for the GM; for players / "view as players" only the notes players see), since note sprites live in `canvas.primary` and would otherwise be veiled. Note create/delete and x/y/shape/rotation/hidden/type changes re-render only the mask (`renderMaskSoon`), not the whole veil. GM (unless "view as players") sees the same look, but with the scene's `veil.gmHatch` on (default) only in diagonal stripes: `drawHatchGaps()` cuts black 45° bands into the mask in `renderMask()` (after the feather, before the note cut-outs), stripe = gap = half of the scene's `veil.gmHatchSize` (period in world px along each axis, default 24, `clampHatchSize()` 8–512), so the GM always sees the map between stripes and Foundry's region colours stay untouched above; veil root alpha = `veil.gmHatchOpacity` (default 0.55). Both live in the scene's veil look (`GM_HATCH_DEFAULTS` in `revelation.js`, merged by `veilOf()`, not in `VEIL_PRESETS`, so a preset keeps them) and are set in the Maps tab's veil look panel under a "GM view only" caption: one row: a switch (`veil.gmHatch`, read from `checked`; `VEIL_FIELDS` get `(value, target)`), then while it's on an Opacity slider and a Size stepper (number input `veil.gmHatchSize` + −/+ buttons, action `hatchSize`, step `GM_HATCH_SIZE.step` = 8). With the setting off, the whole veil at 0.45 alpha. Visible tokens punch through it on their own (`Token#voidMesh`).
- **Shown to everyone:** scene flag `revelation.everyone` = an attached alternate map's id (or null): every player (and the GM) sees it on that scene, over their own (`everyoneOf()`/`setEveryone()`; detaching it clears it). Toggled by the users icon on a scene's alternate-map slot, or a journal `@Map` control. A GM preview still wins on the GM's screen.
- **Transitions:** when the map this client sees changes on the scene it's viewing (shown to everyone, a seer gained/lost, a preview, an image change), `buildArt()` morphs from the old map into the new one with Foundry's `TextureTransitionFilter.animate()` (same effects as scene transitions, `CONFIG.Canvas.sceneTransitions`, and their default durations), instead of a cut. The effect is the alternate map's `transition` (sight field; null = default), else world setting `mapsTransition` (default `"fade"`; `"none"` = cut). Going to or from the normal map uses the alternate map involved. The previous art container stays on screen until the new one is built (`staleArt`), so rebuilds don't flash; `shownAlt` remembers what this client saw (reset on canvas teardown, so loading a scene never animates).
- **Alternate maps (per scene, per sight):** a scene uses only the alternate maps attached to it (`sceneAlternates()`, `attachAlternate()`/`detachAlternate()`); elsewhere seers see the normal map. A seer sees the alternate map's image instead of the scene's map, sized/placed like `canvas.primary.background` (`placeAsBackground()`, any resolution); same tokens, tiles, lights, regions and veil as everyone (one shared scene). The veil's faint map is swapped to it once loaded (`setVeilMap()`). The GM sees it while previewing the sight.
- **Illustrations:** cover-fitted sprites clipped to the region shape. Alternate map and illustrations go in one container added to `canvas.primary` (elevation of the background, `sortLayer: SCENE`, `sort: 1e6`; alternate map first), so they sit above the map and under tiles/tokens/notes. Video files loop muted.
- **Players' visibility:** `isVeiledAt(point)` (players only, Maps scenes only: inside a map region not revealed to the viewer and in no revealed one; `isVeiledForViewer()` is the same test without the GM exemption, used for "view as players"; `viewerRegions(scene)` = cached `{revealed, veiled}` map regions, invalidated by `drawRevelation()`). Token and Note `isVisible` are wrapped on `setup` (`hideUnderVeil()`, configured class, once; a player's own tokens stay visible); drawings via `CustomDrawing.isVisible`; IB pins/yarn/`_canView` via `isBoardHidden()` → `isUnderVeil()` in `connection-manager.js`. Movement re-tests only when an object crosses the veil edge (`refreshToken`/`refreshDrawing` hooks compare `_ibVeiled`).
- **Rebuild triggers** (`drawRevelation()`, debounced): `canvasReady`, scene revelation flag change, region create/update/delete on the viewed scene, `sights` setting, and key-item relevant changes (item create/delete/rename, actor ownership, user character) when any sight has a key item.
- **Maps tab:** a collapsible "Alternate Maps" section (client setting `mapsAltCollapsed`; "+" makes one; each: preview toggle that is also the drag handle (`ALT_MAP_DRAG`, drop on a scene section = use it there), inline name, key-item drop slot, seer chips — no player tables), then one section per Maps scene: a "+" after the scene name (picker chips: the unused alternate maps + "New", which also lists it in the section; with none yet it makes one straight away), n/m badge (reveal all / veil all), the scene's alternate-map slots (click → FilePicker, drop an image or a Scene = its background; red while it has no image; hover x = stop using it here), veil look panel (Faint/Black/None presets, sliders; saved on `change`), Add region, List regions (panel, window state `listOpen`: every region of the scene as a tag chip, "on" = map region; the dot in the region's colour toggles it (`toggleMapRegion`), a leading "All"/"None" chip does the whole scene (`toggleAllMapRegions`); clicking the name views the scene, activates the Regions `select` tool, controls the region and pans to it), view scene, remove. Region rows: thumb = illustration slot (click → FilePicker `imagevideo`; drop a FilePicker image (`Tile` drag data), a Case Files clue with an image, an image page, or any document `img`), inline region name, "seen first by" select (the scene's alternate maps; shown once it has one), find, reveal toggle. Dragging a row's thumb gives `{type: "IBMapRegion", uuid}` (`MAP_REGION_DRAG`), ignored on the canvas.
- **Journal map control:** dragging a scene's name from the Maps tab into a text page writes `@Map[SceneUuid]{Name}` (photo form per the usual `|photo` rules; onto an image page, a `map` hotspot). Its reveal button = reveal all / veil all (n/m tooltip); a layer button (GM, shown when the scene has an alternate map with an image) opens a small menu (`openAltMenu()`, plain DOM, closes on choice/outside click/Escape): "Normal map" or an alternate map for everyone. The photo shows what everyone sees now. Label click: the GM views the scene; double-click: Maps tab.
- **Journal:** dropping a region row into a text page writes `@Reveal[RegionUuid]{Name}` (photo form via the same `|photo` rules); onto an image page, a `reveal` hotspot. The reveal button cycles the region; the label pans to it (`panToRegion()`: GM switches scene; players only to regions revealed to them on the scene they view); double-click opens the Maps tab (GM). A photo-form reveal shows the region's illustration or the scene thumbnail. Remove turns it into plain text.
- **API:** `investigationBoard.maps.{open, scenes, regions (map regions only), addRegions(regions, {scene}), removeRegions, isMapRegion, isMap, add, remove, setVeil(scene, look|"faint"|"black"|"none"), status, reveal(regions, level="all", {scene}), veil, cycle, reset(scenes?), setIllustration, setSeersFirst(region, alternate), panTo, isVeiled, view, setView({asPlayer, alternate})}` and `maps.{transitions(), defaultTransition(), setDefaultTransition(id)}`, `maps.alternates.{list, get, create(name, {item, users}), update(alt, {name, item, users, transition}), remove, addSeer, removeSeer, seers, has, carries, onScene(scene), image(scene, alt), attach(scene, alt, src?), setImage(scene, alt, src|Scene|null), detach(scene, alt), everyone(scene), showToEveryone(scene, alt|null)}`. Regions may be given as Region, UUID or name (on `{scene}`, default the viewed scene); scenes as Scene, UUID, id or name; alternate maps as id or name; users as User, id or name. Also `investigationBoard.open.maps()`.
- **Not secret:** like Foundry fog, the veil only hides the map on screen; the scene image and region/sight data reach every client. Unverified in a live Foundry client.

### Adventures — `utils/adventure.js`

Case Files and alternate maps are world settings, which an Adventure compendium can't hold. `registerAdventureHooks()` (`init`): `preCreateAdventure` / `preUpdateAdventure` (only an update carrying content fields, i.e. core's exporter save; it updates with `recursive: false`, so `flags` is sent whole) write `flags.investigation-board = {format: "investigation-board.adventure", version, caseFiles: {groups, entries}, alternates: [{id, name, item, transition, sort}]}`. Entries included: source UUID among the Adventure's actors/items/scenes/journals+pages/playlists+sounds, or used by an `@Clue` / clue hotspot in its pages or by a Case Files macro in it, or the `revealId` of a note in its scenes, or a bare media entry whose file a note in its scenes plays. Groups: those of the included entries. Alternate maps: those its scenes attach (`revelation.alternates`), show to everyone, or name on a region; seers (user ids) are never stored. Macro Button notes (`flags["macro-button"].macroUuids`) on its scenes: our tagged macros they run that aren't in the Adventure are added on save (`withButtonMacros()`, `toCompendium` with the exporter's options, plus their folder chain), so the buttons' `Macro.<id>` links resolve after import (ids kept). Other modules' macros are left to the author. Discovery state is stored as it is (reset before exporting to ship everything hidden). `importAdventure` (importing GM): `importSights()` first (keeps ids, skips existing, no seers), then `importCaseFiles()` (takes the object too) with only entries whose source resolves in this world; one notification. Everything else already travels (notes, journal controls, Maps scene/region flags; Adventures keep ids, so UUIDs and `revealId` stay valid). Files never travel: alternate maps, illustrations and handouts must be reachable on the importing server (e.g. the adventure module's own folder). Unverified in a live client.

### Tooltips — `utils/tips.js`

Module UI uses `data-ib-tip="…"` (HTML allowed, cleaned), never core's `data-tooltip`: core shows after 0.5s, then jumps instantly to the next hovered element and opens downward over the row being edited. Ours wait 0.9s every time, open above the element (below only within 70px of the top of the screen), and close on any pointerdown/key/wheel; shown through `game.tooltip.activate()` so they look like core's. Registered in `init` (`registerTips()`, delegated on `document`). `data-ib-tip-image="src"` turns one into a picture preview: a 300×300 `object-fit: contain` image (or looping muted video) in the dark tooltip balloon (`#tooltip.ib-tip-picture`), captioned with the element's `data-ib-tip`; it opens below unless there are 360px above. **Keep tooltip text short** (a few words: the action, no explanations) — the user asked for it.

### Image Import (Clipboard and Drag-and-Drop)

Three entry points all call `_uploadImageHandout(file, prefix)` then `createHandoutNoteFromImage(path)`:

1. **Clipboard paste** — `paste` event on `document`; fires when the board layer is active (`isBoardActive()`) and focus is not in an input/textarea
2. **File drag-and-drop** — `dragover`/`drop` on the `#board` canvas element; handles actual image files (WhatsApp, desktop, Google Images)
3. **URL drag-and-drop** — same `drop` handler, fallback path; fetches the URL, converts to `File`, then uploads. Only triggers when the URL ends with a known image extension (`/\.(png|jpe?g|gif|webp|avif|svg|bmp|tiff?)(\?.*)?$/i`).

`_uploadImageHandout` generates a unique timestamped filename (`${prefix}_handout_${Date.now()}_${randomID}.${ext}`) and uploads via `FilePicker.uploadPersistent(MODULE_ID, "ib-handouts", ...)` — module-scoped persistent storage (resolves to `modules/investigation-board/storage/ib-handouts/` under whatever storage source/bucket is actually active: local, Forge, S3, etc.) rather than a hardcoded `"data"` source write to a world-root `assets/` folder. Requires `"persistentStorage": true` in `module.json`.

## Settings

All settings are registered in `scripts/settings.js`. The UI is organized into sections.

### Settings UI layout

The settings config page shows:

**Buttons (top):**
- **[Configure Appearance]** — opens `AppearanceDialog` (`scripts/apps/appearance-dialog.js`), `restricted: false`
- **[Configure Note Defaults]** — opens `NoteDefaultsDialog` (`scripts/apps/note-defaults-dialog.js`), `restricted: true` (GM only)

**Scale & Layout** *(section header injected via `renderSettingsConfig` hook)*
- `autoScale` — automatic scale per scene
- `sceneScale` — fixed scale or global multiplier

**Selection & Interaction**
- `showSelectionControls` (world, default `false`)
- `allowScaling` (world, default `false`)

**Journal Clues**
- `cluePhotoDefault` (world, default `false`) — drops into journal text write photo-form clues instead of links; Alt flips it

**Advanced**
- `characterNameKey` — dot-path for actor name in photo notes (default: `prototypeToken.name`)

The "Configure Player Permissions" menu (`SetupWarningDialog`) only toggles the optional `FILES_BROWSE` / `FILES_UPLOAD` for player roles; it no longer opens by itself (6.0.0 dropped `DRAWING_CREATE`, the first-run grant and the `showSetupWarning`/`setupInitialized` settings). The module never takes `DRAWING_CREATE` away from worlds that granted it.

Section headers are injected as `<h3 class="ib-settings-header">` elements via a `renderSettingsConfig` hook at the bottom of `registerSettings`.

### Appearance dialog (`AppearanceDialog`)

Manages: `font`, `baseFontSize`, `defaultNoteColor` (client), `defaultInkColor` (client), `pinColor`, `pinImagesFolder`, `connectionLineWidth`. All registered with `config: false` so they don't appear in the flat list. The dialog template (`templates/appearance-dialog.html`) has three fieldsets: Text, Colors, Connections. `restricted: false` so players can change their own client-scope colors.

`pinColor` has two values: `"random"` (pick from folder) and `"none"` (hide all pins, disables connections). `pinImagesFolder` has a folder browse button that opens `FilePicker` in folder mode.

### Note Defaults dialog (`NoteDefaultsDialog`)

Manages: `stickyNoteWidth`, `photoNoteWidth`, `indexNoteWidth`, `handoutNoteWidth`, `handoutNoteHeight`, `stickyNoteDefaultText`, `photoNoteDefaultText`, `indexNoteDefaultText`, `mediaNoteDefaultText` (audio notes), `videoNoteDefaultText`. All registered with `config: false`. Template (`templates/note-defaults-dialog.html`) has two fieldsets: Note Dimensions and Default Text.

### Hidden / internal settings
- `pinColor` — `"random"` | `"none"`, managed via Appearance dialog
- `pinImagesFolder` — folder path for pin images, managed via Appearance dialog; `onChange` calls `invalidatePinFilesCache()` then `refreshAllDrawings()`
- `stampTint` — stamp tint color, managed via Appearance dialog
- `stampImagesFolder` — folder path for stamp images, managed via Appearance dialog; `onChange` calls `invalidateStampFilesCache()` then `refreshAllDrawings()`
- `connectionLineWidth` — managed via Appearance dialog

> Text truncation (`truncateText()` in `helpers.js`) uses a geometric estimate from actual rendered note dimensions (`_computeCharLimit()`), not a stored per-font/type table — there is no `baseCharacterLimits` setting.

All world settings call `refreshAllDrawings()` on change.

### Note Previewer text overflow

Long text in the previewer is contained by `max-height: 55vh; overflow-y: auto` on `.preview-text` in `styles/style.css`. The container (paper background, border) remains full-size; only the text content scrolls inside it.

### Sensitive information visibility (`canViewSensitive`)

Certain fields reveal information players should not see (image file paths, linked object identity). These are gated behind:

```javascript
canViewSensitive = game.user.isGM || game.user.can("FILES_BROWSE")
```

This flag is added to context in both `CustomDrawingSheet._prepareContext()` and `NotePreviewer._prepareContext()`. Fields hidden from non-privileged players:

- **Edit dialog** — Linked Object field, Image Path field (photo/handout), Audio File picker (media); the tape-effect toggle remains visible
- **Note Previewer** — "Linked Reference" footer section

> **This is UI-only, not a real access control.** `canViewSensitive` hides fields in the rendered templates, but the underlying flag data itself is world-visible — Foundry sends full scene/drawing data to every connected client, so `audioPath` still ships in the previewer's `<audio src>` and every flag is readable via the browser console regardless of this gate. Treat it as "not shown in the UI," never as "the player can't get this data."

**Context menu** — the linked-object menu item always shows **"Open"** (no document name), so the object's identity is not revealed in the button text regardless of permission level.

**Opening documents** — every "Open" path (note context menu `openLinkedDocument`, Case Files/journal-clue `openEntrySource`, Note Previewer link) goes through `openDocument(doc)` in `helpers.js`. Journals and journal pages are opened by clicking a hidden `doc.toAnchor()` appended to `body`, i.e. exactly a content-link click: core's body listener calls `doc._onClickDocumentLink(event)`, which is where journal modules (Monk's Enhanced Journal, issue #59) hook in, and pages open inside their journal. Other document types just `sheet.render(true)` — a link click would execute a Macro or play a PlaylistSound. Callers check permission first. Unverified against MEJ itself (not installed here).

## v14 Migration Notes

This module was migrated from Foundry v13 to v14. The following are the breaking changes and their fixes — important context for future work.

### `this.shape` — where sprites live in v14

In v14, `Drawing._draw()` creates `this.shape = canvas.primary.addDrawing(this)` — a `PrimaryGraphics` instance in `canvas.primary`, NOT a child of the Drawing container. **All `addChild`/`removeChild` calls in `_doUpdateSprites()` must target `this.shape`, not `this`.**

- `canvas.primary.addDrawing()` **reuses** the same PrimaryGraphics across `draw()` calls — `_clear()` only hides it, doesn't destroy children. Safe to re-use existing sprites.
- `this.shape` is positioned at `(x + w/2, y + h/2)` with `pivot = (w/2, h/2)`. A sprite added at (0, 0) appears at the note's world position.
- `this` (the Drawing container) is NOT at world coordinates in v14 — do not add visual sprites to `this`.
- `autoScale` defaults to `true` — do NOT apply `getEffectiveScale()` as `this.shape.scale`. The shape's parent handles world scaling automatically; applying scale manually breaks the controls/sprite size alignment.

### `_refreshState` replaces `_refreshFrame`

v14 deprecated `_refreshFrame`. Override `_refreshState()` to control handle visibility per note type. The current implementation:

```javascript
_refreshState() {
  super._refreshState();
  const noteData = this.document.flags[MODULE_ID];
  if (!noteData?.type) return;
  if (noteData.type === "handout") return;          // handout uses Foundry default
  if (noteData.type === "pin") {
    if (this.controls) this.controls.visible = false;
    return;
  }
  const showControls = game.settings.get(MODULE_ID, "showSelectionControls");
  if (!showControls) { this.controls.visible = false; return; }
  this._applyHandleVisibility();
}
```

`this.frame.handleContainer` no longer exists — use `this.controls.handles`. `this.controls` is recreated on every `draw()` call, so any per-instance customisation (like hiding translate handles) must be re-applied via the `controls._refresh` monkey-patch set up in `draw()`.

### `_prepareSubmitData` override in CustomDrawingSheet

AppV2's `DocumentSheetV2._postRender` and `_onChangeForm` call `_prepareSubmitData` which validates all form fields against the `DrawingDocument` schema. IB custom fields (`text`, `image`, `font`, etc.) are not valid schema paths and throw errors. Override to return `{}`:

```javascript
_prepareSubmitData(event, form, formData) {
  return {};  // IB handles all updates manually in the submit handler
}
```

### Context menu hook format

v14 changed directory context menu hook signatures. All hooks now use `(label, onClick(event, li), visible)` — no more `(name, callback, condition)`:

```javascript
// v14
options.push({
  name: "IB.CreateNote",
  icon: '<i class="fas fa-sticky-note"></i>',
  condition: li => ...,
  callback: li => ...
});
```

Actually the format uses `name`/`icon`/`condition`/`callback` keys but the hook is called with `(html, options)` not `(name, ...)`. The IB code uses `getActorDirectoryEntryContext` etc. — verify these fire correctly in v14.

### Folder context menus

v14 consolidated all folder context hooks into a single `getFolderContextOptions` hook. Type-specific hooks (`getActorDirectoryFolderContext`, etc.) are gone.

### Scene navigation context

`getSceneContextOptions` fires for both the Scene directory AND `SceneNavigation` in v14. The separate `getSceneNavigationContext` hook was removed.

### Tool activation

`ui.controls.activate({ control: BOARD_LAYER, tool: "select" })` — use the method, not direct property assignment.

### `Color extends Number` — never store as flag value

In v14, `game.user.color` returns a `Color` object (extends `Number`). **Do not store a `Color` object directly in document flags.** Foundry's `mergeObject` / data pipeline treats `Color` as a plain object, spreads its enumerable own properties (none), and produces `{}`, losing the value entirely.

Always convert to a primitive before storing:

```javascript
// WRONG — stores as {} after Foundry's data pipeline
connections.push({ color: game.user.color });

// RIGHT — stores as "#28afcc" (plain string, survives round-trip)
connections.push({ color: game.user.color?.css ?? "#FF0000" });
```

The same applies to any `Color` value you want to persist. Use `.css` (CSS hex string) or `Number(color)` (plain integer).

### Connection yarn color pipeline

`toYarnColorNum(colorInput)` in `connection-manager.js` converts a stored color (string, number, or Color object) to a plain integer for PIXI `lineStyle`. Uses `foundry.utils.Color.multiplyScalar(raw, factor)` — a static method that takes two plain numbers and returns a plain number, avoiding all `instanceof`/`valueOf` chain issues.

- `Number(colorInput)` correctly extracts the value from Color objects (calls `valueOf()`)
- `typeof colorInput === "string"` branch handles CSS strings like `"#28afcc"`
- Never use `instanceof foundry.utils.Color` for type-checking — class identity can differ between core and module contexts

### `_refreshFrame` → `_refreshState` / dead `_onHandleDrag`

`_onHandleDrag` was calling a non-existent `super._onHandleDrag()` — removed entirely.

## Known Limitations

- GM must be online for players to edit notes (socket routing), and to create them unless the player has core `DRAWING_CREATE`
- Connection lines are one-directional (stored in source note only)
- Pins are repositioned globally on every redraw (mitigated by `requestGlobalRedraw()` coalescing bursts into one pass, but a single move/drag still triggers one full pin+line rebuild across every note on the scene — fine at normal board sizes, a potential cost on very large boards)
- Notes can only be selected/moved while the Investigation Board toolbar group is active (drawing tools can't grab notes, board tools can't grab drawings)
- **Video broadcast state is memory-only on the GM client** (`activeVideoBroadcasts` in `socket-handler.js`). A GM reload/crash mid-broadcast loses that state: players keep synced windows, but the context menu shows "Open for All" again (GM-side desync), and a late-joining player never receives the `openVideoPlayer` event for an already-running broadcast. Accepted; not persisted to a scene/world flag.
- **Image Popout → "Create Handout Note" is GM-only**, while every other creation entry point (paste, drag-drop, scene tools) is open to everyone while the board is active. Inconsistent, but left as-is — not a deliberate design decision, just not worth the churn to align.
- **No i18n** — no `lang/` folder, every user-facing string is hardcoded in JS/Handlebars. A real gap for community translation, but out of scope as a large, separate undertaking.
- **`_showContextMenu` in `custom-drawing.js` is a ~600-line imperative-DOM method** with real duplication (menu-item/separator construction, the two near-identical outside-click-to-close handlers, the linked-object "Open" block and Remove-Connections block each appearing once in the pin branch and once in the normal-note branch). Left unrefactored: it's the single largest interactive surface in the module (pins, stamps, connections, convert-to, linked objects, media broadcast controls) and there is no way to load a live Foundry instance in this environment to click through the result — a structural refactor here without the ability to visually verify every submenu is a bad risk/reward trade. Refactor this with a live Foundry client attached, not blind.
- New `PIXI.TextStyle`/`HTMLTextStyle` objects are constructed on every sprite refresh rather than cached/mutated in place — cheap in practice, left as-is.
