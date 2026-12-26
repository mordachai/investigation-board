import { getActiveTheme } from "./helpers.js";

/**
 * Circled words: `((like this))` in a note's text draws the words with a circle around
 * them, a marker pen on the corkboard, a neon outline in Sci-Fi. Works in sticky notes,
 * photo captions, index cards and lists, on the board and in the preview.
 *
 * The marks are part of the text, so copying, Case Files and the edit window need nothing
 * special; whatever shows or compares text as plain words reads it through plainText().
 * Where the circles are drawn while writing (note-writer.js, the preview), the brackets
 * are swapped for two characters without width: toField() / fromField().
 */

const CIRCLED = /\(\((.*?\S.*?)\)\)/g;
const HAS_CIRCLED = new RegExp(CIRCLED.source);

export const hasCircles = text => HAS_CIRCLED.test(text ?? "");

/** The text without the marks. */
export const plainText = text => String(text ?? "").replace(CIRCLED, "$1");

const OPEN = "\u2062", CLOSE = "\u2063";      // invisible, zero width in every font
export const FIELD_MARKS = [OPEN, CLOSE];

/** The text for a field that draws its circles: brackets become invisible marks. */
export const toField = text => String(text ?? "").replace(CIRCLED, `${OPEN}$1${CLOSE}`);

/** Back to the note's text. A mark left without its pair is dropped; a circle never spans lines. */
export const fromField = value => String(value ?? "")
  .replace(new RegExp(`${OPEN}([^${OPEN}${CLOSE}]*)${CLOSE}`, "g"),
    (_, words) => words.replace(/[^\s|](?:[^\n|]*[^\s|])?/g, "(($&))"))
  .replace(new RegExp(`[${OPEN}${CLOSE}]`, "g"), "");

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
 * counting the other characters. Words over several lines get one circle when those lines
 * hold nothing else, or one on each line.
 * @param {string} text      The text with its marks
 * @param {string} drawn     The text given to PIXI (plain, maybe cut)
 * @param {PIXI.TextStyle} style
 * @returns {{x: number, y: number, width: number, height: number, line: number}[]}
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
  const parts = ranges.map(() => []);
  let seen = 0;
  lines.forEach((line, row) => {
    const free = maxLineWidth - lineWidths[row];
    const indent = style.align === "center" ? free / 2 : style.align === "right" ? free : 0;
    // Position in the line of each character that isn't a space
    const at = [...line.matchAll(/\S/g)].map(m => m.index);
    ranges.forEach(([start, end], i) => {
      const from = Math.max(start, seen) - seen;
      const to = Math.min(end, seen + at.length) - seen;
      if (from >= to) return;
      const x = widthOf(line.slice(0, at[from]));
      parts[i].push({
        x: indent + x,
        y: row * lineHeight,
        width: widthOf(line.slice(0, at[to - 1] + 1)) - x,
        height: lineHeight,
        line: lineHeight,
        alone: to - from === at.length,
      });
    });
    seen += at.length;
  });
  return parts.flatMap(joinLines);
}

/** The same boxes for a text drawn around its centre. */
export function centredCircles(text, drawn, style) {
  if (!hasCircles(text)) return [];
  const { width, height } = PIXI.TextMetrics.measureText(drawn, style);
  return circleBoxes(text, drawn, style).map(box => ({ ...box, x: box.x - width / 2, y: box.y - height / 2 }));
}

/** One box for words that fill all their lines, else a box per line. */
function joinLines(boxes) {
  if (boxes.length < 2 || !boxes.every(b => b.alone)) return boxes;
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  return [{
    x, y, line: boxes[0].line,
    width: Math.max(...boxes.map(b => b.x + b.width)) - x,
    height: Math.max(...boxes.map(b => b.y + b.height)) - y,
  }];
}

/**
 * Draws the circles.
 * @param {PIXI.Graphics} graphics
 * @param {{x: number, y: number}} origin  The text's top left corner
 */
export function drawCircles(graphics, boxes, origin, fontSize, color) {
  for (const box of boxes) {
    const path = outline(box, origin, fontSize);
    for (const [width, alpha] of strokes()) {
      graphics.lineStyle({ width: fontSize * width, color, alpha, cap: "round", join: "round" });
      path.forEach(([x, y], i) => i ? graphics.lineTo(x, y) : graphics.moveTo(x, y));
    }
  }
  graphics.lineStyle(0);
}

/** Glow, then the tube, or a pen's line: [width, alpha], widths in font sizes. */
const strokes = () => getActiveTheme().circle.neon ? [[0.34, 0.14], [0.2, 0.25], [0.07, 1]] : [[0.09, 0.9]];

const outline = (...args) => (getActiveTheme().circle.neon ? pill : penStroke)(...args);

/** A little more than one turn of a pen: it drifts inwards and overshoots its start. */
function penStroke({ x, y, width, height, line }, origin, fontSize) {
  const cx = origin.x + x + width / 2, cy = origin.y + y + height / 2;
  const rx = width / 2 + fontSize * 0.36, ry = (height - line) / 2 + Math.min(line * 0.52, fontSize * 0.85);
  const tall = height > line, round = tall ? 0.42 : 0.8;      // several lines: the corners hold words too
  const tilt = ((Math.round(width * 7) % 5) - 2) * 0.012;    // each circle a bit different
  const STEPS = 56, TURN = Math.PI * 2.16, START = -Math.PI * 0.7;
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const t = i / STEPS, a = START + TURN * t;
    const r = tall ? 1.05 - 0.05 * t : 1.05 - 0.11 * t + 0.02 * Math.sin(a * 3 + width);
    // Squarer than an ellipse, so long words don't stick out at the ends
    const px = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** round * rx * r;
    const py = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** round * ry * r;
    return [cx + px, cy + py + px * tilt];
  });
}

function pill({ x, y, width, height, line }, origin, fontSize) {
  const h = (height - line) / 2 + Math.min(line, fontSize * 1.5) / 2;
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

/**
 * The text as safe HTML, its circled words in `.ib-circled` spans; drawRings() circles them.
 * The spans hold the invisible marks, so an edited element's text goes back through fromField().
 */
export function circledHTML(text) {
  return foundry.utils.escapeHTML(String(text ?? ""))
    .replace(CIRCLED, `<span class="ib-circled">${OPEN}$1${CLOSE}</span>`);
}

/**
 * Draws the circles of an element's `.ib-circled` spans, the same as on the board. Call it
 * again whenever its text or size changes.
 * @param {HTMLElement} el
 */
export function drawRings(el, color) {
  el.querySelector(":scope > .ib-rings")?.remove();
  const spans = [...el.querySelectorAll(".ib-circled")];
  if (!spans.length || !el.offsetWidth) return;
  const style = getComputedStyle(el);
  if (style.position === "static") el.style.position = "relative";
  const fontSize = parseFloat(style.fontSize);
  const frame = el.getBoundingClientRect();
  const scale = frame.width / el.offsetWidth;      // the writer's sheet is zoomed
  const line = parseFloat(style.lineHeight) || fontSize * 1.4;
  const left = frame.left + el.clientLeft * scale - el.scrollLeft * scale;
  const top = frame.top + el.clientTop * scale - el.scrollTop * scale;
  const words = wordRects(el);

  const paths = spans.flatMap(span => {
    const rows = [];
    for (const rect of words.filter(w => w.span === span)) {
      const row = rows.find(r => sameRow(r, rect));
      if (row) row.right = Math.max(row.right, rect.right);
      else rows.push({ ...rect });
    }
    return joinLines(rows.map(row => ({
      x: (row.left - left) / scale,
      y: ((row.top + row.bottom) / 2 - top) / scale - line / 2,
      width: (row.right - row.left) / scale,
      height: line, line,
      alone: !words.some(w => w.span !== span && sameRow(row, w)),
    })));
  }).map(box => `M${outline(box, { x: 0, y: 0 }, fontSize).map(p => p.map(n => n.toFixed(1)).join(" ")).join("L")}`);

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "ib-rings");
  svg.setAttribute("contenteditable", "false");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = strokes().map(([width, alpha]) =>
    `<path d="${paths.join("")}" stroke="${color}" stroke-width="${fontSize * width}" stroke-opacity="${alpha}"/>`).join("");
  el.append(svg);
}

const sameRow = (a, b) => a.top < (b.top + b.bottom) / 2 && a.bottom > (b.top + b.bottom) / 2;

/** Where each word of an element is on screen, and the circled span it belongs to. */
function wordRects(el) {
  const rects = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const span = node.parentElement.closest(".ib-circled");
    for (const match of node.data.matchAll(new RegExp(`[^\\s${OPEN}${CLOSE}]+`, "g"))) {
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      for (const { left, right, top, bottom } of range.getClientRects()) rects.push({ span, left, right, top, bottom });
    }
  }
  return rects;
}

/* -------------------------------------------- */
/*  Marking words                               */
/* -------------------------------------------- */

/**
 * Circles the selected words of a text field (or the word at the caret), or takes the
 * circle off when there is one there. Goes through the browser's own typing, so Ctrl+Z
 * in the field undoes it.
 * @param {HTMLTextAreaElement|HTMLInputElement} field
 * @param {string[]} [marks]  FIELD_MARKS in a field that draws its circles
 */
export function toggleCircle(field, [open, close] = ["((", "))"]) {
  const circled = open === OPEN ? new RegExp(`${OPEN}([^${OPEN}${CLOSE}]*)${CLOSE}`, "g") : CIRCLED;
  const { value } = field;
  let { selectionStart: start, selectionEnd: end } = field;

  const existing = [...value.matchAll(circled)]
    .find(m => start <= m.index + m[0].length && end >= m.index && (start !== end || start > m.index && start < m.index + m[0].length));
  if (existing) return replace(field, existing.index, existing.index + existing[0].length, existing[1]);

  if (start === end) {
    while (start > 0 && /[^\s|()]/.test(value[start - 1])) start--;
    while (end < value.length && /[^\s|()]/.test(value[end])) end++;
  }
  // One circle per line; a list's [hidden] marker and date separator stay outside
  const marked = value.slice(start, end)
    .replace(/(^|[\n|])(\s*(?:\[(?:hidden|date)\]\s*)?)([^\n|]*[^\s|])/gi, `$1$2${open}$3${close}`);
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
export function onCircleKey(event, marks) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "b") return false;
  event.preventDefault();
  toggleCircle(event.target, marks);
  return true;
}
