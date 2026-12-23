import { MODULE_ID, DEFAULT_CONNECTION_LINE_STYLE, fontBoostOf } from "../config.js";
import { getActiveTheme, resolveInk } from "./helpers.js";
import { circleBoxes, hasCircles, plainText } from "./circled-words.js";

/**
 * Notes that take the size of their text (sticky, photo, index card).
 *
 * Flag `autoFit`: true = the note follows its text, false = the user sized it by hand.
 * Notes from before this existed don't have the flag; they keep their size and their old
 * text layout until "Fit to text" is switched on in their edit dialog.
 *
 * The size is an ordinary shape.width/height on the document, so pins, connections,
 * selection and every client agree on it. It's computed by the client that writes the
 * document: buildNoteCreateData() for new notes, fitOnUpdate() (preUpdateDrawing) after.
 */

export const FIT_TYPES = ["sticky", "photo", "index"];

/** Flags whose change can change the size. */
const SIZE_FLAGS = ["type", "text", "font", "fontSize", "autoFit"];

/** Long text shrinks down to this share of its size before it's cut. */
const MIN_TEXT = 0.5;

const PHOTO_ASPECT = 225 / 290;
const CAPTION_TOP = 0.855;   // just under the picture, as a share of the polaroid's height

/** The horizontal band of each note's art that may stretch, as shares of its height. */
const STRETCH = { sticky: [0.15, 0.85], photo: [0.858, 0.87], index: [0.18, 0.84] };

const setting = key => game.settings.get(MODULE_ID, key);
const baseWidth = type => type === "photo" ? setting("photoNoteWidth") || 225
  : type === "index" ? setting("indexNoteWidth") || 600
  : setting("stickyNoteWidth") || 200;

/** Does the note use the fitted layout (following its text, or sized by hand since)? */
export const hasFitLayout = flags => FIT_TYPES.includes(flags?.type) && typeof flags.autoFit === "boolean";

/** Font and size of a note's text. The size follows the width in the settings, not the note's. */
export function textStyleOf(flags) {
  const font = flags.font || setting("font");
  const size = flags.fontSize || (flags.type === "index" ? 9 : setting("baseFontSize"));
  return { font, fontSize: (baseWidth(flags.type) / 200) * size * fontBoostOf(font) };
}

function measure(flags, text, fontSize, wrapWidth, breakWords = true) {
  const style = new PIXI.TextStyle({
    fontFamily: textStyleOf(flags).font,
    fontSize,
    fill: resolveInk(flags.textColor),
    wordWrap: true,
    wordWrapWidth: Math.max(10, wrapWidth),
    breakWords,
    align: "center",
  });
  return { style, metrics: PIXI.TextMetrics.measureText(plainText(text) || " ", style) };
}

/**
 * Text size for a given line width: a word slightly too long for the line makes the whole
 * text a bit smaller rather than being broken in two.
 */
export function wordSafeSize(flags, wrapWidth) {
  const { fontSize } = textStyleOf(flags);
  const { maxLineWidth } = measure(flags, flags.text, fontSize, wrapWidth, false).metrics;
  return maxLineWidth <= wrapWidth ? fontSize : fontSize * Math.max(0.7, (wrapWidth / maxLineWidth) * 0.99);
}

/** Height of the polaroid itself; what a note has beyond it is extra caption strip. */
export function polaroidHeight(flags, width, height) {
  return flags.autoFit === true ? Math.min(height, Math.round(width / PHOTO_ASPECT)) : height;
}

/** Room kept free around the text: beside it, above it and below it. */
export function textMargins(flags, width, height) {
  if (flags.type === "photo") {
    const h = polaroidHeight(flags, width, height);
    return { side: width * 0.08, top: h * CAPTION_TOP, bottom: h * (getActiveTheme().captionInset ?? 0.03) };
  }
  if (flags.type === "index") {
    const unit = width / 600;
    return { side: 40 * unit, top: Math.max(46, 72 * unit), bottom: 36 * unit };
  }
  const unit = baseWidth("sticky") / 200;
  // Clear of the pin at the top, which the circuit style doesn't have
  const pinned = (setting("connectionLineStyle") || DEFAULT_CONNECTION_LINE_STYLE) !== "circuit";
  return { side: 20 * unit, top: pinned ? Math.max(46, 22 * unit) : 20 * unit, bottom: 20 * unit };
}

/* -------------------------------------------- */
/*  Size from text                              */
/* -------------------------------------------- */

/** A sticky stays about square: the narrowest width at which the text is no taller than wide. */
function fitSticky(flags) {
  const base = baseWidth("sticky");
  const { side, top, bottom } = textMargins(flags, base, base);
  const { fontSize } = textStyleOf(flags);
  const steps = Array.from({ length: 16 }, (_, i) => base * (0.7 + i * 0.1));
  for (const width of steps) {
    const { metrics } = measure(flags, flags.text, fontSize, width - 2 * side, false);
    if (metrics.maxLineWidth > width - 2 * side) continue;     // a word wider than the note
    const height = top + metrics.height + bottom;
    if (height <= width) return { width, height: Math.max(height, width * 0.7) };
  }
  const width = steps.at(-1);
  const { metrics } = measure(flags, flags.text, fontSize, width - 2 * side);
  return { width, height: Math.clamp(top + metrics.height + bottom, width * 0.7, width * 1.5) };
}

function fitPhoto(flags, width) {
  const natural = Math.round(width / PHOTO_ASPECT);
  const { side, top, bottom } = textMargins({ ...flags, autoFit: true }, width, natural);
  const { metrics } = measure(flags, flags.text, wordSafeSize(flags, width - 2 * side), width - 2 * side);
  // One line fits an ordinary polaroid, unless the theme's art has a label down there
  const roomy = metrics.lines.length === 1 && !getActiveTheme().captionInset;
  const extra = roomy ? 0 : metrics.height - (natural - top - bottom);
  return { width, height: natural + Math.clamp(extra, 0, natural * 0.8) };
}

function fitIndex(flags, width) {
  const { side, top, bottom } = textMargins(flags, width);
  const { metrics } = measure(flags, flags.text, wordSafeSize(flags, width - 2 * side), width - 2 * side);
  return { width, height: Math.clamp(top + metrics.height + bottom, width * 0.35, width * 2) };
}

/**
 * The size a note needs for its text. Photos and index cards keep `width`.
 * @param {object} flags   flags[MODULE_ID] of a sticky, photo or index note
 * @param {number} [width]
 */
export function fitSize(flags, width = baseWidth(flags.type)) {
  const fit = flags.type === "photo" ? fitPhoto : flags.type === "index" ? fitIndex : fitSticky;
  const size = fit(flags, width);
  return { width: Math.ceil(size.width), height: Math.ceil(size.height) };
}

/** Geometry that fits a note at x, its pin (top centre) staying where it is. */
export function fitGeometry(flags, x, width) {
  const size = fitSize(flags, width);
  return { x: x + (width - size.width) / 2, ...size };
}

/* -------------------------------------------- */
/*  Drawing                                     */
/* -------------------------------------------- */

/**
 * What to draw in a note of a given size: text, style, centre and the boxes of its
 * circled words (relative to the centre). Text too long for it
 * (sized by hand, or past the largest size) shrinks, and is cut only when it can't shrink
 * any further.
 */
export function layoutText(flags, width, height) {
  const { side, top, bottom } = textMargins(flags, width, height);
  const room = Math.max(10, height - top - bottom);
  const wrap = width - 2 * side;
  const full = wordSafeSize(flags, wrap);
  let text = plainText(flags.text);

  let size = full;
  let { style, metrics } = measure(flags, text, size, wrap);
  // A single line may fill a slim caption strip: nothing below it to run into
  const fits = () => metrics.lines.length === 1 || metrics.height <= room + 1;
  while (!fits() && size > full * MIN_TEXT) {
    size = Math.max(full * MIN_TEXT, size * 0.94);
    ({ style, metrics } = measure(flags, text, size, wrap));
  }
  if (!fits()) {
    const lines = Math.max(1, Math.floor(room / metrics.lineHeight));
    text = `${metrics.lines.slice(0, lines).join("\n").replace(/.?\s*$/, "")}…`;
  }
  const circles = hasCircles(flags.text) ? centredCircles(flags.text, text, style) : [];
  return { text, style, circles, x: width / 2, y: top + room / 2 };
}

/** Boxes of the circled words of a text drawn around its centre. */
export function centredCircles(text, drawn, style) {
  const { width, height } = PIXI.TextMetrics.measureText(drawn, style);
  return circleBoxes(text, drawn, style).map(box => ({ ...box, x: box.x - width / 2, y: box.y - height / 2 }));
}

/**
 * Sizes a note's art so that only its plain band stretches: borders, corners, the index
 * card's header and the labels keep their proportions.
 * @param {PIXI.NineSlicePlane} plane
 */
export function stretchArt(plane, texture, type, width, height) {
  const [from, to] = STRETCH[type];
  const scale = width / texture.width;
  plane.texture = texture;
  plane.leftWidth = plane.rightWidth = 1;
  plane.topHeight = texture.height * from;
  plane.bottomHeight = texture.height * (1 - to);
  plane.scale.set(scale);
  plane.width = texture.width;
  plane.height = height / scale;
}

/* -------------------------------------------- */
/*  Document changes                            */
/* -------------------------------------------- */

const differs = (a, b) => Math.abs(a - b) > 1;

/**
 * preUpdateDrawing, on the client that writes: a note following its text gets its new
 * size with the change, and one resized by hand stops following it.
 */
export function fitOnUpdate(doc, changes, options = {}) {
  if (options.isUndo || options.ibRefit) return;
  const current = doc.flags[MODULE_ID] ?? {};
  const changed = changes.flags?.[MODULE_ID] ?? {};
  const next = { ...current, ...changed };
  if (!FIT_TYPES.includes(next.type) || next.autoFit !== true) return;

  const width = changes.shape?.width ?? doc.shape.width;
  const height = changes.shape?.height ?? doc.shape.height;

  if (SIZE_FLAGS.some(key => key in changed && changed[key] !== current[key])) {
    const fit = fitGeometry(next, changes.x ?? doc.x, width);
    if (differs(fit.width, width)) changes.x = fit.x;
    changes.shape = { ...changes.shape, width: fit.width, height: fit.height };
    return;
  }

  if (!differs(width, doc.shape.width) && !differs(height, doc.shape.height)) return;
  const fit = fitSize(next, width);
  if (differs(fit.width, width) || differs(fit.height, height)) {
    foundry.utils.setProperty(changes, `flags.${MODULE_ID}.autoFit`, false);
  }
}

/** After a font, size or theme setting changed: refit the notes that follow their text. */
export async function refitNotes() {
  if (!game.users.activeGM?.isSelf) return;
  for (const scene of game.scenes) {
    const updates = [];
    for (const doc of scene.drawings) {
      const flags = doc.flags[MODULE_ID];
      if (!FIT_TYPES.includes(flags?.type) || flags.autoFit !== true) continue;
      const { x, width, height } = fitGeometry(flags, doc.x, doc.shape.width);
      if (!differs(width, doc.shape.width) && !differs(height, doc.shape.height)) continue;
      updates.push({ _id: doc.id, x, "shape.width": width, "shape.height": height });
    }
    // ibSocket keeps this out of the GM's undo history (see BoardLayer)
    if (updates.length) await scene.updateEmbeddedDocuments("Drawing", updates, { ibRefit: true, ibSocket: true });
  }
}
