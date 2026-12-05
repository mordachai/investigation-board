// Small, dependency-free accessors for the Investigation Board canvas layer
// (board-layer.js). Kept apart from the layer class so any module can import them
// without pulling in the layer's own imports.

/** The layer's name: `canvas.investigation`, and the name of its toolbar group. */
export const BOARD_LAYER = "investigation";

/** @returns {import("./board-layer.js").BoardLayer|null} The board layer, once the canvas exists. */
export function getBoardLayer() {
  return globalThis.canvas?.[BOARD_LAYER] ?? null;
}

/** Is the Investigation Board toolbar group active (notes selectable, pins clickable)? */
export function isBoardActive() {
  return !!getBoardLayer()?.active;
}

/** Every note placeable on the viewed scene (the board layer only holds notes). */
export function boardNotes() {
  return getBoardLayer()?.placeables ?? [];
}
