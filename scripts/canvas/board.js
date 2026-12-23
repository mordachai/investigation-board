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

/** A note's corners in scene coordinates, rotation included, clockwise from the top left. */
export function noteCorners({ x, y, rotation, shape }) {
  const angle = Math.toRadians(rotation || 0);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const w = shape.width / 2, h = shape.height / 2;
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([dx, dy]) => ({
    x: x + w + dx * cos - dy * sin,
    y: y + h + dx * sin + dy * cos,
  }));
}

/** The topmost note this user can see at a point of the scene, or null. */
export function noteAt(point) {
  let top = null;
  for (const note of boardNotes()) {
    const { x, y, rotation, shape, sort } = note.document;
    if (!note.visible || (top && sort < top.document.sort)) continue;
    // The point in the note's own axes
    const angle = -Math.toRadians(rotation || 0);
    const dx = point.x - (x + shape.width / 2), dy = point.y - (y + shape.height / 2);
    const u = dx * Math.cos(angle) - dy * Math.sin(angle);
    const v = dx * Math.sin(angle) + dy * Math.cos(angle);
    if (Math.abs(u) <= shape.width / 2 && Math.abs(v) <= shape.height / 2) top = note;
  }
  return top;
}

/** Every note placeable on the viewed scene (the board layer only holds notes). */
export function boardNotes() {
  return getBoardLayer()?.placeables ?? [];
}
