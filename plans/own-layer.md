# Plan: Investigation Board on its own canvas layer

**Branch:** `own-layer` (from `main` at `e247efe`, revelation maps merged)
**Status: PLAN.** No code written yet.
**Release order:** first release `main` as it is now (revelation maps), test it, ship it. This plan is the release after that.

Every statement about Foundry core below was checked against the installed v14 source (`D:\FoundryVTT-14\App\resources\app\client`, abbreviated `core/`). Anything not checked that way is marked **UNVERIFIED**. Nothing here has been tried in a running Foundry client yet.

---

## Goal

Notes stop living inside the Drawing tool. They get their own toolbar group and their own canvas layer. Players no longer need the core "Use Drawing Tools" permission (`DRAWING_CREATE`), which also gives them freehand, shapes, text and "clear drawings".

Notes are still stored as **Drawing documents**. No data migration: existing scenes, the `ib-scenes` compendium and Case Files keep working.

## Why this works (core facts)

| Fact | Where |
|---|---|
| Modules can add layers: every entry of `CONFIG.Canvas.layers` becomes `canvas.<name>` inside its group. | `core/canvas/groups/canvas-group-mixin.mjs:78-84` |
| The left toolbar builds one group per layer from `layerClass.prepareSceneControls()`, then fires `getSceneControlButtons`. | `core/applications/ui/scene-controls.mjs:380-392` |
| The Drawings group is hidden unless `game.user.can("DRAWING_CREATE")`. That gate, not the documents, is why players need the permission today. Default role for it: Trusted Player. | `core/canvas/layers/drawings.mjs:157`, `common/constants.mjs` |
| A document picks its layer through the `layer` getter (`canvas.getLayerByEmbeddedName(documentName)`); its placeable is created by `this.layer.createObject(this)` and added to `this.layer.objects`. The getter can be overridden in a `CONFIG.Drawing.documentClass` subclass. | `core/documents/abstract/canvas-document.mjs:31-58, 141, 226` |
| A layer draws only what `viewedDocuments()` yields. | `core/canvas/layers/base/placeables-layer.mjs:307-352` |
| Placeables reach their layer only through `this.layer` (→ `document.layer`): control, HUD, drag preview, snapping. | `core/canvas/placeables/placeable-object.mjs:294-296` and uses |
| `layer.get(id)` looks the id up in the scene's collection, not in the layer. So `canvas.drawings.get(noteId)` still returns a note that lives on our layer. `canvas.drawings.placeables` will **not** list notes any more. | `placeables-layer.mjs:447-449` |
| Note visuals don't depend on the layer: sprites are in `canvas.primary` (`this.shape`). | `core/canvas/placeables/drawing.mjs:217-245` |
| A left-drag with a tool named `select` (or `target`) starts box-select. With any other non-button tool, the drag goes to the layer's `_onDragLeftStart`, which on a `DrawingsLayer` subclass starts drawing a new shape. | `core/canvas/board.mjs:2201-2222` |
| Delete key, Copy/Cut/Paste, Undo, Select All, Bring to Front/Send to Back, arrow keys and mouse wheel all act on `canvas.activeLayer`. | `core/helpers/interaction/client-keybindings.mjs`, `mouse-manager.mjs:54` |
| Undo history is filed under `canvas.getCollectionLayer("drawings")`, which is hard-coded to `canvas.drawings`. | `core/documents/scene.mjs:1545-1600`, `board.mjs:1673` |
| "Clear all drawings" works on the whole Drawing collection, not on the layer's objects. | `placeables-layer.mjs:763-801` |
| The Delete key only deletes documents where `document.canUserModify(user, "delete")` is true. For a Drawing that is the GM or its author only. | `placeables-layer.mjs:1240-1262`, `common/documents/drawing.mjs:130-146` |
| Copy/paste and undo call `canvas.scene.*EmbeddedDocuments` directly. | `placeables-layer.mjs:908-947, 684-760` |

## What users will see

- A new **Investigation Board** group in the left toolbar: Select, the six note tools, Batch Edit, Case Files (GM).
- The IB tools are gone from the Drawings group. The Drawings group is normal core again.
- Notes can only be selected and moved while the Investigation Board group is active (as now with Drawings). Drawing tools can no longer grab notes, and the IB tools can no longer grab drawings.
- Players without "Use Drawing Tools" can use the board. Their new notes are created by the GM's client through the socket, so **the GM must be online for players to create notes** (editing already works this way).
- Existing worlds keep whatever permissions they have. The module stops granting `DRAWING_CREATE`; it does not take it away.

---

## Steps

### 1. The layer: `scripts/canvas/board-layer.js` (new)

`class BoardLayer extends DrawingsLayer` (get it from `foundry.canvas.layers.DrawingsLayer`). Extending it inherits `documentName = "Drawing"`, `objects` always visible, rotation and the shape mixin.

- `layerOptions`: `name: "investigation"`, `zIndex` just above drawings (e.g. 510; only matters for hit-testing while active).
- `*viewedDocuments()`: only drawings with `flags["investigation-board"].type`.
- `get hookName()` → `"BoardLayer"` (fires `activateBoardLayer` / `deactivateBoardLayer`).
- `get hud()` → `null`. Right-click already opens our own menu, never the Drawing HUD.
- `static prepareSceneControls()`: the new group. Its only selectable tool **must be named `select`** (`interaction: true, control: true`); every other tool is `button: true`. Otherwise a left-drag would start drawing a core shape (see facts table).
- `_activate()` / `_deactivate()`: what `activateInvestigationBoardMode()` / `deactivateInvestigationBoardMode()` do today (body class `investigation-board-mode`, reset connection state, clear connection numbers).
- `deleteAll()`: not offered (no "clear" tool).
- Clipboard, Delete key, undo: see step 6.

### 2. Registration (`main.js`, `init`)

- `CONFIG.Canvas.layers.investigation = { layerClass: BoardLayer, group: "interface" }`.
- `CONFIG.Drawing.documentClass = class extends CONFIG.Drawing.documentClass { get layer() { … } }`: notes → `canvas.investigation`, everything else → `super.layer`. Subclass whatever class is configured at that moment, so a system's own class is kept.
- Make the Drawings layer skip notes: `CONFIG.Canvas.layers.drawings.layerClass = class extends <current class> { *viewedDocuments() { …non-notes… } }`, same "extend what's there" rule.
- **Load order risk:** a module that replaces `CONFIG.Drawing.documentClass` or the drawings layer class *after* us, without extending ours, undoes this. Notes would then appear on the Drawings layer again. Worth a console warning on `ready` if `canvas.drawings` contains notes.

### 3. Remove "IB mode"

`scripts/state.js` (`InvestigationBoardState`) goes. One helper `isBoardActive()` = `!!canvas.investigation?.active`.

Delete:
- `refreshDrawingsInteractivity()`, `activateInvestigationBoardMode()`, `deactivateInvestigationBoardMode()` (`main.js:51-116`)
- the `renderSceneControls` hook (`main.js:237-245`)
- the re-activation in `canvasReady` (`main.js:982-987`)
- the `refreshDrawingsInteractivity()` call in `createDrawing` (`main.js:649-656`)

Replace `InvestigationBoardState.isActive` with `isBoardActive()`:
- `connection-manager.js:584, 701, 1178, 1236, 1611`
- `custom-drawing.js:308, 321`
- `creation-utils.js:150, 351`
- `main.js:314, 365, 454, 492, 502`

### 4. Toolbar

- Move the tools from `getSceneControlButtons` (`main.js:164-234`) into `BoardLayer.prepareSceneControls()`.
- `creation-utils.js:352`: `ui.controls.activate({ control: "investigation", tool: "select" })`.
- Visible to everyone. Case Files stays GM-only.
- Icon and title: to be decided (see Decisions).

### 5. Replace drawings-layer references

`canvas.drawings.get(id)` keeps working (facts table); switch it to the board layer anyway for clarity. These **must** change, because they read the layer's own objects or add children to it:

| File:line | Today | Becomes |
|---|---|---|
| `connection-manager.js:519, 538, 675, 767, 794, 979, 1062` | `canvas.drawings.placeables` | board layer placeables |
| `connection-manager.js:531, 709-710, 772, 777, 911, 950-951, 1122-1123` | containers added to `canvas.drawings` | added to the board layer |
| `main.js:764, 999`, `settings.js:12, 146`, `creation-utils.js:285` | `canvas.drawings.placeables` | board layer placeables |
| `batch-edit-dialog.js:133, 137` | `canvas.drawings.placeables / .controlled` | board layer |
| `revelation-layer.js:312` | refreshes drawings under the veil | refresh **both** layers (the veil also hides ordinary drawings) |
| `main.js:313-326` (`dropCanvasData`) | "drawings control active" check + search in `canvas.drawings.placeables` | `isBoardActive()` + board layer |

Connection mode itself (`canvas.stage` listeners in `connection-manager.js`) does not depend on the layer and stays as is.

### 6. Permissions, clipboard, Delete key, undo

**Permission checks**
- `main.js:365` (dragging Actors out of the sidebar), `main.js:494, 504` (dropping image files): `DRAWING_CREATE` → `isBoardActive()`. Uploading still needs `FILES_UPLOAD`; unchanged.
- Setup warning (`setup-warning.js`): drop the `DRAWING_CREATE` entry and its "needs attention" test; `firstRunSetup()` stops granting it. Browse/Upload stay as optional switches. If nothing is left to warn about, the dialog only shows file permissions on request.

**Copy / paste** (layer acts on `canvas.activeLayer`)
- `DrawingsLayer._getCopyableObjects` refuses users without `DRAWING_CREATE`. Override it on `BoardLayer`.
- Core paste calls `canvas.scene.createEmbeddedDocuments` directly, which fails for players without the permission. Override `pasteObjects` on `BoardLayer` to go through `collaborativeCreateMany`. The existing `preCreateDrawing` hook (clear connections, no auto-open) keeps working.
- Cut moves documents across scenes in core (`placeables-layer.mjs:920-947`). For players this would need a socket delete too: treat Cut as Copy for non-GMs.

**Delete key**
- Today, and after this change unless decided otherwise: a player can only delete notes they authored with the Delete key; everyone can delete any note from the right-click menu (`collaborativeDelete`). See Decisions.
- `preDeleteDrawing` guard (`main.js:689-701`) stays: "Clear all drawings" still sees notes, because it works on the whole collection.

**Undo (Ctrl+Z)**
- History for any Drawing change is filed on `canvas.drawings`, never on our layer. So on the board layer, Ctrl+Z would say "nothing to undo", and Ctrl+Z on the Drawings layer could undo a note change. (The second part is also true today.)
- Fix: our drawings-layer subclass (step 2) overrides `storeHistory(type, data, options)` and forwards events about notes to `canvas.investigation`. Update and delete events carry full document data, so notes can be recognised by their flags. Create events carry only ids (`scene.mjs:1548-1551`), and the document isn't in the collection yet at that moment: **needs a spike**.
- Fallback if the spike fails: no Ctrl+Z for notes in this release.
- **UNVERIFIED:** whether a player's update that we cancel in `preUpdateDrawing` (socket reroute) is recorded in history first.

### 7. Cleanup found while researching

- `CustomDrawing.canUserModify()` and `testUserPermission()` (`custom-drawing.js:133-155`) are defined on the **placeable**. Core calls these on the **document**, and `Drawing` (the placeable) has neither method, so `super.…` would throw if anything called them. Nothing does: dead code. Remove.
- With our own layer, the `_canControl`/`_canDrag`/`_canView`/`_canConfigure`/`isInteractable` overrides only need the note check, because no non-note drawing reaches them on this layer. Simplify, don't widen.
- CLAUDE.md says any player can delete any selected note with the Delete key. Core's check (facts table) says only the author or GM. Correct the doc.

### 8. Documentation and release

- CLAUDE.md: new layer section; remove "IB mode", Drawings toolbar and `DRAWING_CREATE` text; update Known Limitations ("Notes can only be edited/moved in drawing mode").
- README: new toolbar group, permissions no longer needed.
- Version: 6.0.0 (changed UI, see Decisions).
- Release note for GMs: "Notes have their own toolbar. Players no longer need *Use Drawing Tools*. If you granted it only for this module, you can remove it in Configure Permissions."

---

## Test checklist (manual, in Foundry)

There are no automated tests; everything below is by hand, GM and a Player (role Player, **without** `DRAWING_CREATE`) at the same time.

1. Existing world with notes loads: notes on the board layer, ordinary drawings on the Drawings layer, connections and pins drawn.
2. `ib-scenes` compendium scene imported and viewed: same.
3. Player sees the Investigation Board group, not the Drawings group.
4. Player creates each note type → GM's client creates it, edit dialog opens on the player's side. GM offline: creation fails cleanly (10 s timeout, nothing hangs).
5. Select, box-select, move, rotate, scale (settings on/off), connect, re-wire, Escape, context menu, double-click preview, video, audio.
6. Drawing tools can't select notes; board Select can't select drawings.
7. Copy/paste notes (GM and player), Delete key, right-click Delete, "Clear all drawings" leaves notes.
8. Ctrl+Z on the board layer and on the Drawings layer.
9. Drop actor/item/scene/page/Case Files row on the canvas; paste and drop images (player with and without `FILES_UPLOAD`).
10. Hidden notes, attached pins, Case Files reveal/hide, revelation veil over notes **and** over ordinary drawings.
11. Switching scenes and levels; `canvasReady` redraw; fonts.
12. Setup warning on a fresh world: no longer asks for drawing tools.
13. Another module that replaces the drawings layer or the Drawing document class (if one is used in your test world): notes still on the board layer.

## Open risks (honest list)

- **Undo for created notes:** needs a spike (step 6). Might ship without Ctrl+Z for notes.
- **Load order with other modules** that replace `CONFIG.Drawing.documentClass` or the drawings layer class (step 2).
- **v14 Placeables sidebar tab:** it lists the scene's Drawings, notes included, and acts through `canvas.getCollectionLayer("drawings")`. Selecting a note from that list while the Drawings layer is active will probably fail silently (`control()` needs the note's own layer active). **UNVERIFIED**; acceptable if so.
- **Other modules that read `canvas.drawings.placeables`** expecting to find notes won't find them.
- **GM online:** players without the permission need an online GM to create notes. GMs who want direct creation can still grant `DRAWING_CREATE`.

## Decisions for you

1. **Delete key for players:** keep it as now (only notes they authored), or route it through `collaborativeDelete` so it matches the right-click Delete (any note)?
2. **Toolbar visibility:** visible to everyone (proposed), or a world setting?
3. **Toolbar name and icon.**
4. **Version:** 6.0.0?
5. **Undo:** if the spike fails, ship without Ctrl+Z for notes, or hold the release?

---

## Later, not in this branch: notes usable on the token layer

Possible after this branch, behind a client toggle like core's "Toggle Map Notes" (`core/canvas/layers/notes.mjs`, which keeps `interactiveChildren` on while inactive). Would need: overriding `isInteractable` and `control()` (both check `layer.active`), lowering the board layer's hit order below tokens while inactive, and accepting that keyboard actions (Delete, copy/paste, undo, arrows) act on tokens, not notes. Mouse only.
