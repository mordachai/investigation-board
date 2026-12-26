import { MODULE_ID, NOTE_TYPE_LABELS, DOC_BACKGROUNDS, fontBoostOf } from "../config.js";
import { getActiveTheme, resolveInk, resolvePinImage, textInset, handoutTextOf, handoutTextStyle, isTextOnly, DEFAULT_HANDOUT_IMAGE } from "../utils/helpers.js";
import { playerListText, mergeHiddenLines, pruneDone } from "../utils/list-note.js";
import { FIELD_MARKS, circleColor, circledHTML, drawRings, fromField, onCircleKey, plainText, toField, toggleCircle } from "../utils/circled-words.js";
import { collaborativeUpdate, collaborativeDelete } from "../utils/socket-handler.js";
import { getBoardLayer, isBoardActive } from "./board.js";

/**
 * Writing on a note without opening its dialog: a sheet with the note's own art, font and
 * margins is laid over it, holding a text field. A click elsewhere or Ctrl+Enter saves,
 * Escape doesn't. One sheet at a time.
 */

const WRITABLE = ["sticky", "photo", "index", "list"];
const PLACEHOLDER = { sticky: "Write here", photo: "Caption", index: "Write here", list: "One item per line", handout: "Write here" };

/** Text is never smaller than this on screen: zoomed out, the sheet is larger than the note. */
const READABLE_PX = 15;

export const canWriteOn = flags => WRITABLE.includes(flags?.type) || !!handoutTextOf(flags).trim();

let open = null;

/** Save and close the open sheet, if any. */
export const finishWriting = () => open?.close({ save: true });

/** @param {CustomDrawing} note */
export function writeOnNote(note, { isNew = false } = {}) {
  if (!note || note.destroyed || !canWriteOn(note.document.flags[MODULE_ID])) return;
  if (open?.doc === note.document) return open.field.focus();
  finishWriting();
  open = new NoteWriter(note.document, isNew);
}

/**
 * Runs `callback` once the mouse button is released: the browser moves the focus to the
 * canvas on the press that got us here, which would take it away from the text field.
 */
export function afterPress(callback) {
  let timer = null;
  const run = () => {
    clearTimeout(timer);
    window.removeEventListener("pointerup", run, true);
    setTimeout(callback, 0);
  };
  window.addEventListener("pointerup", run, true);
  timer = setTimeout(run, 250);
}

class NoteWriter {
  constructor(doc, isNew) {
    this.doc = doc;
    this.isNew = isNew;
    this.type = doc.flags[MODULE_ID].type;
    this.isList = this.type === "list";
    this.textFlag = this.type === "handout" ? "handoutText" : "text";
    this.#build();
    this.start = { text: this.text, title: this.titleText };
    this.known = this.#liveText();     // the note's text our edits are based on

    this.onPress = event => { if (!this.sheet.contains(event.target)) this.close({ save: true }); };
    this.onMove = () => this.#place();
    document.addEventListener("pointerdown", this.onPress, true);
    window.addEventListener("resize", this.onMove);
    this.panHook = Hooks.on("canvasPan", this.onMove);

    document.body.append(this.sheet);
    this.#hideNote(true);
    this.arrange();
    this.field.focus();
    // The text a new note starts with is there to be replaced
    if (this.text && this.text === defaultText(this.type)) this.field.select();
    else this.field.setSelectionRange(this.field.value.length, this.field.value.length);
  }

  get flags() {
    return this.doc.flags[MODULE_ID];
  }

  get edited() {
    return this.text !== this.start.text || this.titleText !== this.start.title;
  }

  // The fields hold circled words with invisible marks, not their (( ))
  get text() {
    return fromField(this.field.value);
  }

  get titleText() {
    return this.title && fromField(this.title.value);
  }

  /** What this user may see of the note's text (players: a list's shown lines only). */
  #liveText() {
    const text = this.flags[this.textFlag];
    return this.isList && !game.user.isGM ? playerListText(text) : (text ?? "");
  }

  #build() {
    this.sheet = document.createElement("div");
    this.sheet.className = `ib-writer ib-writer-${this.type}`;
    this.art = document.createElement("div");
    this.art.className = "ib-writer-art";
    this.sheet.append(this.art);

    if (this.isList) {
      this.title = document.createElement("input");
      this.title.type = "text";
      this.title.placeholder = "Title";
      this.title.value = toField(this.flags.title);
      this.title.addEventListener("keydown", event => {
        if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.isComposing) return;
        event.preventDefault();
        this.field.focus();
      });
      this.sheet.append(this.title);
    }

    this.field = document.createElement("textarea");
    this.field.spellcheck = false;
    this.field.placeholder = PLACEHOLDER[this.type];
    this.field.setAttribute("aria-label", NOTE_TYPE_LABELS[this.type]);
    this.field.value = toField(this.#liveText());
    this.sheet.append(this.field);

    // The same text, unseen, under each field: its circles are drawn there
    this.rings = [this.title, this.field].filter(Boolean).map(field => {
      const layer = document.createElement("div");
      layer.className = "ib-writer-rings";
      layer.setAttribute("aria-hidden", "true");
      this.sheet.append(layer);
      field.addEventListener("scroll", () => this.#drawRings());
      return { field, layer };
    });

    // The sheet covers the note's pin, so it shows one too (circuit style has none)
    const pin = getBoardLayer()?.get(this.doc.id)?.pinSprite;
    if (this.type !== "photo" && pin?.visible && pin.parent && this.flags.pinColor) {
      const img = document.createElement("img");
      img.className = "ib-writer-pin";
      img.src = resolvePinImage(this.flags.pinColor);
      img.alt = "";
      this.sheet.append(img);
    }

    const circle = document.createElement("button");
    circle.type = "button";
    circle.className = "ib-writer-circle";
    circle.textContent = "Circle";
    circle.dataset.ibTip = "Circle words (Ctrl+B)";
    circle.addEventListener("mousedown", event => event.preventDefault());    // the text keeps its selection
    circle.addEventListener("click", () => {
      toggleCircle(document.activeElement === this.title ? this.title : this.field, FIELD_MARKS);
    });
    this.sheet.append(circle);

    this.sheet.addEventListener("input", event => {
      if (!event.isComposing) hideMarks(event.target);
      this.arrange();
    });
    for (const type of ["copy", "cut"]) this.sheet.addEventListener(type, copyWithMarks);
    this.sheet.addEventListener("keydown", event => {
      event.stopPropagation();      // no Foundry shortcuts while writing
      if (event.isComposing || (event.target.matches("textarea, input") && onCircleKey(event, FIELD_MARKS))) return;
      const save = event.key === "Enter" && (event.ctrlKey || event.metaKey);
      if (!save && event.key !== "Escape") return;
      event.preventDefault();
      this.close({ save });
    });
    // Tab or a window taking the focus; not switching to another program
    this.sheet.addEventListener("focusout", event => {
      if (document.hasFocus() && !this.sheet.contains(event.relatedTarget)) this.close({ save: true });
    });
  }

  /** The sheet stands in for the note; on a photo only for its caption. */
  #hideNote(hide) {
    const shape = getBoardLayer()?.get(this.doc.id)?.shape;
    if (this.type !== "photo" && shape && !shape.destroyed) shape.renderable = !hide;
  }

  /** Size, margins and look for the text as it is now, in scene units. */
  arrange() {
    if (this.closed) return;
    const flags = { ...this.flags, text: this.text };
    const theme = getActiveTheme();
    let { width, height } = this.doc.shape;
    let font, fontSize, side, top, bottom;
    let art, tint = "#ffffff";
    this.offset = 0;

    if (this.isList) {
      font = flags.font || game.settings.get(MODULE_ID, "font");
      fontSize = ((game.settings.get(MODULE_ID, "indexNoteWidth") || 600) / 200) * (flags.fontSize || 9) * fontBoostOf(font);
      side = width * 0.06;
      top = Math.max(55, height * 0.075);
      bottom = height * 0.06;
      art = (theme.docBackgrounds?.whitepaper ?? DOC_BACKGROUNDS.whitepaper).path;
    }
    else if (this.type === "handout") {
      // No paper: just the text, over the picture if there's one
      ({ fontFamily: font, fontSize } = handoutTextStyle(flags));
      side = 1;
      top = bottom = 0;
      art = isTextOnly(this.flags) ? null : (this.flags.image || DEFAULT_HANDOUT_IMAGE);
      tint = "transparent";
    }
    else {
      // Same size, wrapping and centre as the text on the board (CustomDrawing#_doUpdateSprites)
      const setting = key => game.settings.get(MODULE_ID, key);
      font = flags.font || setting("font");
      fontSize = (setting(`${this.type}NoteWidth`) / 200) * fontBoostOf(font)
        * (flags.fontSize || (this.type === "index" ? 9 : setting("baseFontSize")));
      side = 1;
      top = bottom = textInset(this.type);
      art = theme.noteBackgrounds[this.type];
      if (this.type === "sticky") tint = flags.tint || "#ffffff";
      if (this.type === "photo") {
        // Only the strip under the picture, on plain card, the caption centred where it's drawn
        this.offset = height * 0.852;
        top = 0;
        bottom = height * (0.148 - 2 * (1 - 25 / 290 - 0.852));
        height -= this.offset;
        art = null;
        tint = theme.captionPaper;
      }
    }
    this.size = { width, height, fontSize };

    const style = this.sheet.style;
    style.setProperty("--ib-writer-accent", theme.writerAccent);
    style.width = `${width}px`;
    style.minHeight = `${height}px`;
    style.padding = `${top}px ${side}px ${bottom}px`;
    style.fontFamily = `"${font}"`;
    style.fontSize = `${fontSize}px`;
    style.color = resolveInk(flags.textColor);
    this.art.style.backgroundImage = art ? `url("${foundry.utils.getRoute(art)}")` : "none";
    this.art.style.backgroundColor = tint;

    if (this.isList) {
      this.field.style.height = `${height - top - bottom - fontSize * 2.4}px`;
    }
    else {
      const { lineHeight } = PIXI.TextMetrics.measureText("M", new PIXI.TextStyle({ fontFamily: font, fontSize }));
      this.field.style.lineHeight = `${lineHeight}px`;
      this.field.style.height = "0";
      this.field.style.height = `${Math.max(lineHeight, this.field.scrollHeight)}px`;
    }
    this.#place();
    this.#drawRings();
  }

  #drawRings() {
    for (const { field, layer } of this.rings) {
      const style = getComputedStyle(field);
      Object.assign(layer.style, {
        left: `${field.offsetLeft}px`,
        top: `${field.offsetTop}px`,
        width: `${field.clientWidth}px`,
        height: `${field.clientHeight}px`,
        fontSize: style.fontSize,
        textAlign: style.textAlign,
        lineHeight: field === this.title ? `${field.clientHeight}px` : style.lineHeight,
        whiteSpace: field === this.title ? "pre" : "pre-wrap",
      });
      const text = document.createElement("div");
      text.style.transform = `translate(${-field.scrollLeft}px, ${-field.scrollTop}px)`;
      text.innerHTML = circledHTML(fromField(field.value));
      layer.replaceChildren(text);
      drawRings(text, new PIXI.Color(circleColor(this.flags)).toHex());
    }
  }

  /** Over the note, whatever the view: larger when zoomed out, always within the screen. */
  #place() {
    const { width, fontSize } = this.size;
    const { x, y, shape } = this.doc;
    const height = this.sheet.offsetHeight;
    const scale = Math.min(
      Math.max(canvas.stage.scale.x, READABLE_PX / fontSize),
      (window.innerWidth - 20) / width,
      (window.innerHeight - 52) / height
    );
    const at = canvas.clientCoordinatesFromCanvas({ x: x + shape.width / 2, y: y + this.offset });
    const left = Math.clamp(at.x - (width * scale) / 2, 10, Math.max(10, window.innerWidth - width * scale - 10));
    const top = Math.clamp(at.y, 42, Math.max(42, window.innerHeight - height * scale - 10));
    this.sheet.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
    this.sheet.style.setProperty("--ib-writer-px", `${1 / scale}px`);   // one screen pixel
  }

  /** The note changed while we write on it. */
  onNoteUpdate() {
    this.#hideNote(true);      // redrawn meanwhile
    const live = this.#liveText();
    if (live !== this.known) {
      this.known = live;
      if (this.text === this.start.text) {
        this.field.value = toField(live);
        this.start.text = this.text;
      }
      // Our own words are kept; say so, since saving them replaces the other version
      else if (live !== this.text) this.#warn();
    }
    this.arrange();
  }

  #warn() {
    this.warning ??= Object.assign(document.createElement("div"), {
      className: "ib-writer-warning",
      textContent: "Someone else changed this note. Saving replaces their text; Esc keeps it.",
    });
    this.warning.setAttribute("role", "status");
    this.sheet.append(this.warning);
  }

  async close({ save = false } = {}) {
    if (this.closed) return;
    this.closed = true;      // removing the focused field fires focusout
    if (open === this) open = null;
    document.removeEventListener("pointerdown", this.onPress, true);
    window.removeEventListener("resize", this.onMove);
    Hooks.off("canvasPan", this.panHook);
    this.sheet.remove();
    this.#hideNote(false);

    const { doc } = this;
    const scene = doc.parent;
    if (!scene?.drawings.has(doc.id)) return;

    // A note started on the board and left empty was a stray double-click
    const text = save ? this.text : (this.flags[this.textFlag] ?? "");
    if (this.isNew && !text.trim() && !isConnected(doc)) return collaborativeDelete(doc.id, scene.id);
    if (!save || !this.edited) return;
    await collaborativeUpdate(doc.id, this.#changes(), scene.id);
  }

  #changes() {
    const updates = {};
    const textKey = `flags.${MODULE_ID}.${this.textFlag}`;
    if (this.isList) {
      if (this.text !== this.start.text) {
        const text = game.user.isGM ? this.text : mergeHiddenLines(this.flags.text, this.text);
        updates[textKey] = text;
        Object.assign(updates, pruneDone(this.flags, text));
      }
      if (this.titleText !== this.start.title) {
        updates[`flags.${MODULE_ID}.title`] = this.titleText;
        updates.name = plainText(this.titleText).trim() || NOTE_TYPE_LABELS.list;
      }
      return updates;
    }
    const text = this.text.trimEnd();
    updates[textKey] = text;
    updates.name = plainText(text).trim() || NOTE_TYPE_LABELS[this.type];
    return updates;
  }
}

/** The text given to a new note of this type (Note Defaults). */
const defaultText = type => ["list", "handout"].includes(type) ? "" : game.settings.get(MODULE_ID, `${type}NoteDefaultText`);

/** Brackets typed or pasted into a field turn into a circle. */
function hideMarks(field) {
  const value = toField(field.value);
  if (value === field.value) return;
  const caret = toField(field.value.slice(0, field.selectionStart)).length;
  field.value = value;
  field.setSelectionRange(caret, caret);
}

/** Copied text carries the brackets, not the invisible marks. */
function copyWithMarks(event) {
  const { value, selectionStart, selectionEnd } = event.target;
  if (value === undefined || selectionStart === selectionEnd) return;
  event.preventDefault();
  event.clipboardData.setData("text/plain", fromField(value.slice(selectionStart, selectionEnd)));
  if (event.type === "cut") document.execCommand("delete");
}

function isConnected(doc) {
  return !!doc.flags[MODULE_ID]?.connections?.length
    || doc.parent.drawings.some(d => d.flags[MODULE_ID]?.connections?.some(c => c.targetId === doc.id));
}

export function registerNoteWriter() {
  Hooks.on("updateDrawing", doc => { if (open?.doc === doc) open.onNoteUpdate(); });
  Hooks.on("deleteDrawing", doc => { if (open?.doc === doc) open.close(); });
  Hooks.on("canvasTearDown", finishWriting);

  // A sticky started with a double-click on the board (BoardLayer), for whoever made it
  Hooks.on("createDrawing", (doc, options, userId) => {
    if (!options.ibWrite || (options.ibRequestingUser || userId) !== game.user.id) return;
    afterPress(() => {
      const note = getBoardLayer()?.get(doc.id);
      if (!note || !isBoardActive()) return;
      note.control({ releaseOthers: true });
      writeOnNote(note, { isNew: true });
    });
  });
}
