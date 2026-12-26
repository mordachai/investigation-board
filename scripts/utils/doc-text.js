import { MODULE_ID, FONTS } from "../config.js";

/**
 * Text of document notes: cleaning journal HTML, the body's geometry and style, and
 * cutting a long text into pages. The board draws the body with PIXI.HTMLText, which
 * measures it inside the page and then draws it as an isolated SVG image: whatever the
 * page styles (or a font only the page has) changes the first and not the second, and the
 * text that doesn't fit the measured box is cut off without an error. So the text carries
 * no styling of its own, and `bodyCSS()` shuts the page's styles out of the measurement.
 */

const HEADINGS = new Set(["H1", "H2", "H3", "H4", "H5", "H6"]);
const BLOCKS = new Set(["P", "DIV", "SECTION", "ARTICLE", "HEADER", "FOOTER", "ASIDE", "MAIN", "BLOCKQUOTE", "UL", "OL",
  "LI", "DL", "DT", "DD", "FIGURE", "FIGCAPTION", "TABLE", "CAPTION", "TR", "PRE", "DETAILS", "SUMMARY", "HR", ...HEADINGS]);
const SKIPPED = new Set(["SCRIPT", "STYLE", "TEMPLATE", "HEAD", "TITLE", "IMG", "VIDEO", "AUDIO", "IFRAME", "SVG"]);
const INLINE = { B: "b", STRONG: "b", I: "i", EM: "i", U: "u", S: "s", STRIKE: "s", DEL: "s" };

/** The formats an element gives its text, from its tag or its inline style. */
function formatsOf(el) {
  const out = [];
  if (INLINE[el.tagName]) out.push(INLINE[el.tagName]);
  if (HEADINGS.has(el.tagName) || el.tagName === "TH") out.push("b");
  if (el.tagName === "BLOCKQUOTE" || el.tagName === "FIGCAPTION") out.push("i");
  const { fontWeight, fontStyle, textDecoration, textDecorationLine } = el.style;
  if (/^(bold|bolder|[6-9]00)$/.test(fontWeight)) out.push("b");
  if (/^(italic|oblique)/.test(fontStyle)) out.push("i");
  const line = `${textDecoration} ${textDecorationLine}`;
  if (line.includes("underline")) out.push("u");
  if (line.includes("line-through")) out.push("s");
  return out;
}

const escapeText = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\u00a0/g, "&nbsp;");

/** `@UUID[…]{Label}`, `@Clue[…]{Label}`, `@Actor[…]{Label}`… and the same without a label. */
const LINK_CODE = /@(\w+)\[([^\]]+)\](?:\{([^}]*)\})?/g;

/**
 * Journal HTML as a note may show it, parsed: without the GM's unrevealed secrets, and with
 * link codes as their label, or the linked document's name.
 * @param {string} html
 * @returns {HTMLElement}
 */
function readableBody(html) {
  const text = html.replace(LINK_CODE, (code, type, target, label) => {
    if (label) return label;
    const name = type === "UUID" ? fromUuidSync(target, { strict: false })?.name : null;
    return name ? escapeText(name) : code;
  });
  const { body } = new DOMParser().parseFromString(text, "text/html");
  for (const secret of body.querySelectorAll("section.secret:not(.revealed)")) secret.remove();
  return body;
}

/** Whether journal HTML holds a secret block the GM hasn't revealed. */
export const hasSecrets = html => /<section\b[^>]*\bsecret\b/i.test(html ?? "")
  && !!new DOMParser().parseFromString(html, "text/html").querySelector("section.secret:not(.revealed)");

/** The same as HTML, for notes that make their own plain text of it. */
export const readableHtml = html => html ? readableBody(html).innerHTML : "";

/**
 * Journal HTML (or a note's stored body) → paragraphs with bold, italic, underline,
 * strikethrough and alignment only. Fonts, sizes, colours and every other style are
 * dropped. Text outside any block stays outside, as typed in the edit dialog.
 * @param {string} html
 * @returns {string}
 */
export function cleanDocHtml(html) {
  if (!html) return "";
  const root = readableBody(html);
  let out = "", run = "", open = [], bullet = "";

  // Close the open formats down to those shared with `formats`, then open the rest
  const setFormats = formats => {
    let same = 0;
    while (same < open.length && open[same] === formats[same]) same++;
    for (const tag of open.slice(same).reverse()) run += `</${tag}>`;
    for (const tag of formats.slice(same)) run += `<${tag}>`;
    open = formats;
  };
  const flush = (inBlock, align) => {
    setFormats([]);
    if (run.replace(/<\/?[bius]>/g, "").trim()) {
      const text = run.trim();
      out += inBlock ? `<p${align ? ` style="text-align:${align}"` : ""}>${text}</p>` : text;
    }
    run = "";
  };

  const walk = (node, formats, inBlock, align) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (!run && !child.data.trim()) continue;
        setFormats(formats);
        run += bullet + escapeText(child.data);
        bullet = "";
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE || SKIPPED.has(child.tagName.toUpperCase())) continue;
      if (child.tagName === "BR") { run += "<br>"; continue; }
      const next = [...new Set([...formats, ...formatsOf(child)])];
      if (!BLOCKS.has(child.tagName)) {
        walk(child, next, inBlock, align);
        if (child.tagName === "TD" || child.tagName === "TH") run += " ";
        continue;
      }
      flush(inBlock, align);
      const own = child.style.textAlign;
      const childAlign = /^(left|center|right|justify)$/.test(own) ? own : align;
      if (child.tagName === "LI") bullet = "• ";
      walk(child, next, true, childAlign);
      flush(true, childAlign);
      if (child.tagName === "LI") bullet = "";
    }
  };
  walk(root, [], false, "");
  flush(false, "");
  return out;
}

/** Where a document note's title and body go, in note coordinates. */
export function docLayout({ width, height, fontSize, hasTitle }) {
  const margin = Math.round(width * 0.105);
  const titleFontSize = Math.round((width / 595) * 28);
  const bodyTop = margin + (hasTitle ? titleFontSize * 3 + 20 : 0);
  return {
    margin,
    titleFontSize,
    bodyFontSize: Math.round((width / 595) * Math.max(8, fontSize || 14)),
    bodyTop,
    bodyWidth: width - margin * 2,
    bodyHeight: Math.max(0, height - margin - bodyTop),
  };
}

/** The body's rules: browser defaults only, whatever Foundry, systems and modules style. */
function bodyCSS(root) {
  const strong = `${root}:not(#ib#ib)`;   // two ids' worth of specificity
  return `${strong} { all: initial; }
${strong} * { all: revert; font-family: inherit; }`;
}

/**
 * PIXI style of the body. The box is as wide as the text column and at least as tall as
 * the page's text area, so nothing that fits the page can be cut. The font file goes into
 * the SVG, which can't see the page's fonts.
 */
export async function docBodyStyle({ font, color, layout }) {
  const { bodyFontSize, bodyWidth, bodyHeight } = layout;
  const style = new PIXI.HTMLTextStyle({
    fontFamily: `"${font}"`, fontSize: bodyFontSize, fill: color, wordWrap: true, wordWrapWidth: bodyWidth, align: "left",
  });
  style.stylesheet = bodyCSS("svg > foreignObject > div");
  style.addOverride(`width: ${bodyWidth}px`, `min-height: ${bodyHeight}px`);
  const file = FONTS.find(f => f.name === font)?.file;
  if (file) await style.loadFont(`modules/${MODULE_ID}/assets/fonts/${file}`, { family: font });
  return style;
}

/**
 * Cut a cleaned text into the pages of a document note, by laying it out for real in the
 * note's font. A paragraph that straddles two pages breaks between words.
 * @param {string} html - output of cleanDocHtml()
 * @param {{width: number, height: number, fontSize: number, font: string, title: string}} note
 * @returns {Promise<string[]>} one body per page, at least one
 */
export async function paginateDocHtml(html, { width, height, fontSize, font, title }) {
  const first = docLayout({ width, height, fontSize, hasTitle: !!title });
  const rest = docLayout({ width, height, fontSize, hasTitle: false });
  try { await document.fonts.load(`${first.bodyFontSize}px "${font}"`); } catch { /* a system font */ }

  const host = document.createElement("div");
  host.style.cssText = "position:fixed; left:-10000px; top:0; visibility:hidden;";
  const sheet = document.createElement("style");
  sheet.textContent = bodyCSS(".ib-doc-measure");
  const page = document.createElement("div");
  page.className = "ib-doc-measure";
  page.style.cssText = `display:inline-block; width:${first.bodyWidth}px; font-family:"${font}"; `
    + `font-size:${first.bodyFontSize}px; word-wrap:break-word;`;
  host.append(sheet, page);
  document.body.append(host);

  const pages = [];
  const fits = () => page.getBoundingClientRect().height <= (pages.length ? rest : first).bodyHeight;
  const turn = () => { pages.push(page.innerHTML); page.replaceChildren(); };

  try {
    for (let block of blocksOf(html)) {
      while (block) {
        page.append(block);
        if (fits()) break;
        block.remove();
        const [head, tail] = splitBlock(block, part => {
          page.append(part);
          const ok = fits();
          part.remove();
          return ok;
        }, !page.childNodes.length);
        if (head) page.append(head);
        turn();
        block = tail;
      }
    }
    if (page.childNodes.length) turn();
  } finally {
    host.remove();
  }
  return pages.length ? pages : [html];
}

/** The text's paragraphs; loose text between them becomes paragraphs too. */
function blocksOf(html) {
  const body = new DOMParser().parseFromString(html, "text/html").body;
  const blocks = [];
  let loose = null;
  for (const node of [...body.childNodes]) {
    if (node.nodeName === "P") { loose = null; blocks.push(node); continue; }
    if (!loose) blocks.push(loose = document.createElement("p"));
    loose.append(node);
  }
  return blocks.filter(b => b.textContent.trim()).map(b => document.adoptNode(b));
}

/**
 * Split a paragraph at the last space where its first part still `fits`.
 * @param {boolean} force - the page is empty: take one word even if it doesn't fit
 * @returns {[HTMLElement|null, HTMLElement|null]}
 */
function splitBlock(block, fits, force) {
  const breaks = [];   // [text node, offset of the space]
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let seen = false;    // a word has started
  while (walker.nextNode()) {
    const text = walker.currentNode;
    for (const m of text.data.matchAll(/[^\S\u00a0]+|[\S\u00a0]+/g)) {
      if (m[0].trim() || m[0].includes("\u00a0")) seen = true;
      else if (seen) breaks.push([text, m.index]);
    }
  }
  const part = (at, head) => {
    const range = document.createRange();
    range.selectNodeContents(block);
    if (head) range.setEnd(...at); else range.setStart(...at);
    const p = block.cloneNode(false);
    p.append(range.cloneContents());
    return p;
  };
  let low = 0, high = breaks.length;   // the first `low` breaks fit
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (fits(part(breaks[mid - 1], true))) low = mid; else high = mid - 1;
  }
  if (!low) {
    if (!force) return [null, block];
    if (!breaks.length) return [block, null];
    low = 1;
  }
  const at = breaks[low - 1];
  const tail = part(at, false);
  return [part(at, true), tail.textContent.trim() ? tail : null];
}
