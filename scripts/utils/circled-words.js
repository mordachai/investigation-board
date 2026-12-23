import { getActiveTheme } from "./helpers.js";

/**
 * Circled words: `((like this))` in a note's text draws the words with a circle around
 * them, a marker pen on the corkboard, a neon outline in Sci-Fi. Works in sticky notes,
 * photo captions, index cards and lists, on the board and in the preview.
 *
 * The marks are part of the text, so copying, Case Files and the edit window need nothing
 * special; whatever shows or compares text as plain words reads it through plainText().
 */

const CIRCLED = /\(\((.*?\S.*?)\)\)/g;
const HAS_CIRCLED = new RegExp(CIRCLED.source);

export const hasCircles = text => HAS_CIRCLED.test(text ?? "");

/** The text without the marks. */
export const plainText = text => String(text ?? "").replace(CIRCLED, "$1");

/** Circle colour on a note (sticky notes: on that tint). */
export function circleColor(flags) {
  const { color, onTint } = getActiveTheme().circle;
  return (flags?.type === "sticky" && onTint?.[String(flags.tint).toLowerCase()]) || color;
}

/* -------------------------------------------- */
/*  On the board                                */
/* -------------------------------------------- */

/**
 * Boxes around the circled words of a drawn text, relative to its top left corner.
 * Wrapping only changes the spaces, so words are found again in the wrapped lines by
 * counting the other characters. Words split over two lines get a circle on each.
 * @param {string} text      The text with its marks
 * @param {string} drawn     The text given to PIXI (plain, maybe cut)
 * @param {PIXI.TextStyle} style
 * @returns {{x: number, y: number, width: number, height: number}[]}
 */
export function circleBoxes(text, drawn, style) {
  if (!hasCircles(text)) return [];
  const count = s => s.replace(/\s/g, "").length;
  const ranges = [];
  let before = 0, last = 0;
  for (const match of text.matchAll(CIRCLED)) {
    const start = before + count(text.slice(last, match.index));
    before = start + count(match[1]);
    last = match.index + match[0].length;
    ranges.push([start, before]);
  }

  const flat = new PIXI.TextStyle({ fontFamily: style.fontFamily, fontSize: style.fontSize });
  const widthOf = s => s ? PIXI.TextMetrics.measureText(s, flat).maxLineWidth : 0;
  const { lines, lineWidths, lineHeight, maxLineWidth } = PIXI.TextMetrics.measureText(drawn, style);
  const boxes = [];
  let seen = 0;
  lines.forEach((line, row) => {
    const free = maxLineWidth - lineWidths[row];
    const indent = style.align === "center" ? free / 2 : style.align === "right" ? free : 0;
    // Position in the line of each character that isn't a space
    const at = [...line.matchAll(/\S/g)].map(m => m.index);
    for (const [start, end] of ranges) {
      const from = Math.max(start, seen) - seen;
      const to = Math.min(end, seen + at.length) - seen;
      if (from >= to) continue;
      const x = widthOf(line.slice(0, at[from]));
      boxes.push({
        x: indent + x,
        y: row * lineHeight,
        width: widthOf(line.slice(0, at[to - 1] + 1)) - x,
        height: lineHeight,
      });
    }
    seen += at.length;
  });
  return boxes;
}

/**
 * Draws the circles.
 * @param {PIXI.Graphics} graphics
 * @param {{x: number, y: number}} origin  The text's top left corner
 */
export function drawCircles(graphics, boxes, origin, fontSize, color) {
  const strokes = getActiveTheme().circle.neon
    ? [[0.34, 0.14], [0.2, 0.25], [0.07, 1]]      // glow, then the tube: [width, alpha]
    : [[0.09, 0.9]];
  for (const box of boxes) {
    const path = getActiveTheme().circle.neon ? pill(box, origin, fontSize) : penStroke(box, origin, fontSize);
    for (const [width, alpha] of strokes) {
      graphics.lineStyle({ width: fontSize * width, color, alpha, cap: "round", join: "round" });
      path.forEach(([x, y], i) => i ? graphics.lineTo(x, y) : graphics.moveTo(x, y));
    }
  }
  graphics.lineStyle(0);
}

/** A little more than one turn of a pen: it drifts inwards and overshoots its start. */
function penStroke({ x, y, width, height }, origin, fontSize) {
  const cx = origin.x + x + width / 2, cy = origin.y + y + height / 2;
  const rx = width / 2 + fontSize * 0.36, ry = Math.min(height * 0.52, fontSize * 0.85);
  const tilt = ((Math.round(width * 7) % 5) - 2) * 0.012;    // each circle a bit different
  const STEPS = 56, TURN = Math.PI * 2.16, START = -Math.PI * 0.7;
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const t = i / STEPS, a = START + TURN * t;
    const r = 1.05 - 0.11 * t + 0.02 * Math.sin(a * 3 + width);
    // Squarer than an ellipse, so long words don't stick out at the ends
    const px = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.8 * rx * r;
    const py = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.8 * ry * r;
    return [cx + px, cy + py + px * tilt];
  });
}

function pill({ x, y, width, height }, origin, fontSize) {
  const h = Math.min(height, fontSize * 1.5) / 2;
  const left = origin.x + x, right = origin.x + x + width;
  const cy = origin.y + y + height / 2;
  const arc = (cx, from) => Array.from({ length: 13 }, (_, i) => {
    const a = from + (Math.PI * i) / 12;
    return [cx + Math.cos(a) * fontSize * 0.24, cy + Math.sin(a) * h];
  });
  const path = [...arc(right, -Math.PI / 2), ...arc(left, Math.PI / 2)];
  return [...path, path[0]];
}

/* -------------------------------------------- */
/*  In HTML                                     */
/* -------------------------------------------- */

/** The text as safe HTML, its circled words in `.ib-circled` spans. */
export function circledHTML(text) {
  return foundry.utils.escapeHTML(String(text ?? "")).replace(CIRCLED, '<span class="ib-circled">$1</span>');
}

/* -------------------------------------------- */
/*  Marking words                               */
/* -------------------------------------------- */

/**
 * Circles the selected words of a text field (or the word at the caret), or takes the
 * circle off when there is one there. Goes through the browser's own typing, so Ctrl+Z
 * in the field undoes it.
 * @param {HTMLTextAreaElement|HTMLInputElement} field
 */
export function toggleCircle(field) {
  const { value } = field;
  let { selectionStart: start, selectionEnd: end } = field;

  const existing = [...value.matchAll(CIRCLED)]
    .find(m => start <= m.index + m[0].length && end >= m.index && (start !== end || start > m.index && start < m.index + m[0].length));
  if (existing) return replace(field, existing.index, existing.index + existing[0].length, existing[1]);

  if (start === end) {
    while (start > 0 && /[^\s|()]/.test(value[start - 1])) start--;
    while (end < value.length && /[^\s|()]/.test(value[end])) end++;
  }
  // One circle per line; a list's [hidden] marker and date separator stay outside
  const marked = value.slice(start, end)
    .replace(/(^|[\n|])(\s*(?:\[(?:hidden|date)\]\s*)?)([^\n|]*[^\s|])/gi, "$1$2(($3))");
  if (marked !== value.slice(start, end)) replace(field, start, end, marked);
}

function replace(field, start, end, text) {
  field.focus();
  field.setSelectionRange(start, end);
  if (!document.execCommand("insertText", false, text)) {
    field.setRangeText(text, start, end, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

/** Ctrl+B in a text field. @returns {boolean} Was it that key? */
export function onCircleKey(event) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "b") return false;
  event.preventDefault();
  toggleCircle(event.target);
  return true;
}
