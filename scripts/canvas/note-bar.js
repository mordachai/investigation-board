import { MODULE_ID, DEFAULT_BOARD_THEME } from "../config.js";
import { getActiveTheme, mediaModeOf, resolveInk } from "../utils/helpers.js";
import { collaborativeUpdate } from "../utils/socket-handler.js";
import { getBoardLayer, isBoardActive, noteCorners } from "./board.js";
import { beginConnectionFrom, isInConnectionMode } from "./connection-manager.js";
import { isWriting } from "./note-writer.js";

/**
 * The bar of quick actions over the selected note: colours, picture, connect, hide/reveal,
 * view, and the rest of the actions in the note's own menu. One note at a time; it steps
 * aside while a note is dragged, written on or being connected.
 */

const FilePicker = foundry.applications.apps.FilePicker.implementation;

const GAP = 10;        // between the bar and the note, in screen pixels
const DRAG_PX = 4;

/** Types whose text has an ink colour. */
const INKED = ["sticky", "photo", "index", "list", "document", "media"];

let bar = null;
let shownFor = null;   // what the bar was built from; rebuilt only when that changes
let dragging = false;
let pressedAt = null;
let scheduled = false;

/** Shows, moves or removes the bar to match the selection. Once per frame at most. */
export function updateNoteBar() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    const note = barNote();
    if (!note) return remove();
    build(note);
    place(note);
  });
}

/** The note the bar belongs to now, or null. */
function barNote() {
  if (!canvas?.ready || !isBoardActive() || dragging || isWriting() || isInConnectionMode()) return null;
  const { controlled } = getBoardLayer();
  return controlled.length === 1 && !controlled[0].destroyed ? controlled[0] : null;
}

function remove() {
  bar?.remove();
  bar = shownFor = null;
}

/* -------------------------------------------- */
/*  Actions                                     */
/* -------------------------------------------- */

const canBrowse = () => game.user.isGM || game.user.can("FILES_BROWSE");

function actionsOf(note) {
  const { document: doc } = note;
  const flags = doc.flags[MODULE_ID];
  const { type } = flags;
  return [
    INKED.includes(type) && { icon: "fa-palette", label: "Colors", run: toggleColors },
    ["photo", "handout"].includes(type) && canBrowse() && { icon: "fa-image", label: "Change picture", run: () => pickPicture(doc) },
    note.pinSprite && { icon: "fa-link", label: "Connect", run: () => beginConnectionFrom(note) },
    game.user.isGM && (doc.hidden
      ? { icon: "fa-eye-slash", label: "Reveal to players", on: true, run: () => doc.update({ hidden: false }) }
      : { icon: "fa-eye", label: "Hide from players", run: () => doc.update({ hidden: true }) }),
    type !== "pin" && { icon: "fa-magnifying-glass", label: "View", run: () => view(doc) },
    { icon: "fa-ellipsis", label: "More", run: event => openMenu(note, event.currentTarget) },
  ].filter(Boolean);
}

async function view(doc) {
  const flags = doc.flags[MODULE_ID];
  const isVideo = flags.type === "media" && mediaModeOf(flags) === "video" && flags.videoPath;
  // Imported here: both apps import canvas modules
  const App = isVideo
    ? (await import("../apps/video-player.js")).VideoPlayer
    : (await import("../apps/note-previewer.js")).NotePreviewer;
  new App(doc).render(true);
}

function pickPicture(doc) {
  const { type, image } = doc.flags[MODULE_ID];
  new FilePicker({
    type: "image",
    current: image ?? "",
    callback: async path => {
      const updates = { [`flags.${MODULE_ID}.image`]: path };
      if (type === "handout") {
        const { handoutSize } = await import("../utils/creation-utils.js");
        const { width, height } = await handoutSize(path);
        updates["shape.width"] = width;
        updates["shape.height"] = height;
      }
      await collaborativeUpdate(doc.id, updates, doc.parent.id);
    }
  }).render(true);
}

/** The note's right-click menu, under the button. */
function openMenu(note, button) {
  const { left, bottom } = button.getBoundingClientRect();
  const { x, y, shape } = note.document;
  note._showContextMenu({
    nativeEvent: { clientX: left, clientY: bottom + 4 },
    noteCenter: { x: x + shape.width / 2, y: y + shape.height / 2 },   // where a stamp goes
  });
}

/* -------------------------------------------- */
/*  Colours                                     */
/* -------------------------------------------- */

function toggleColors() {
  const open = bar.classList.toggle("is-open");
  bar.querySelector(".ib-note-bar-colors").hidden = !open;
  updateNoteBar();     // it's taller now
}

function colorRows(doc) {
  const flags = doc.flags[MODULE_ID];
  const theme = getActiveTheme();
  const rows = document.createElement("div");
  rows.className = "ib-note-bar-colors";
  rows.hidden = !bar?.classList.contains("is-open");

  const row = (label, colors, current, key) => {
    const el = document.createElement("div");
    el.className = "ib-note-bar-row";
    el.append(Object.assign(document.createElement("span"), { textContent: label }));
    for (const [name, color] of Object.entries(colors)) {
      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.className = "ib-note-bar-swatch";
      swatch.style.setProperty("--ib-swatch", color);
      swatch.setAttribute("aria-label", `${label}: ${name}`);
      swatch.setAttribute("aria-pressed", String(color.toLowerCase() === String(current).toLowerCase()));
      swatch.addEventListener("click", () => collaborativeUpdate(doc.id, { [`flags.${MODULE_ID}.${key}`]: color }, doc.parent.id));
      el.append(swatch);
    }
    rows.append(el);
  };
  if (flags.type === "sticky") row("Note", theme.stickyTints, flags.tint || "#ffffff", "tint");
  row("Ink", theme.inkColors, resolveInk(flags.textColor), "textColor");
  return rows;
}

/* -------------------------------------------- */
/*  Element                                     */
/* -------------------------------------------- */

function build(note) {
  const { document: doc } = note;
  const { type, tint, textColor, image } = doc.flags[MODULE_ID];
  const theme = game.settings.get(MODULE_ID, "boardTheme") || DEFAULT_BOARD_THEME;
  const key = JSON.stringify([doc.id, type, tint, textColor, image, doc.hidden, !!note.pinSprite, theme]);
  if (bar && key === shownFor) return;

  const sameNote = bar?.dataset.noteId === doc.id;
  const el = document.createElement("div");
  el.className = "ib-note-bar";
  el.dataset.noteId = doc.id;
  el.dataset.theme = theme;
  el.setAttribute("role", "toolbar");
  el.setAttribute("aria-label", "Note actions");
  // The canvas keeps the keyboard: Delete, arrows and Ctrl+C still act on the note
  el.addEventListener("mousedown", event => event.preventDefault());

  const buttons = document.createElement("div");
  buttons.className = "ib-note-bar-actions";
  for (const { icon, label, on, run } of actionsOf(note)) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.ibTip = label;
    button.setAttribute("aria-label", label);
    if (on) button.classList.add("is-on");
    button.innerHTML = `<i class="fa-solid ${icon}" inert></i>`;
    button.addEventListener("click", run);
    buttons.append(button);
  }
  if (!sameNote) bar?.classList.remove("is-open");   // colours stay open for the same note only
  if (INKED.includes(type)) el.append(colorRows(doc));
  if (sameNote && bar.classList.contains("is-open")) el.classList.add("is-open");
  el.append(buttons);

  bar?.remove();
  document.body.append(el);
  bar = el;
  shownFor = key;
}

/** Above the note, or below it when there's no room; clear of Foundry's side panels. */
function place(note) {
  const points = noteCorners(note.document).map(p => canvas.clientCoordinatesFromCanvas(p));
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };

  const offScreen = box.right < 0 || box.left > window.innerWidth || box.bottom < 0 || box.top > window.innerHeight;
  bar.hidden = offScreen;
  if (offScreen) return;

  const { offsetWidth: width, offsetHeight: height } = bar;
  const controls = document.getElementById("scene-controls")?.getBoundingClientRect();
  const sidebar = document.getElementById("sidebar")?.getBoundingClientRect();
  const minX = (controls?.right || 0) + GAP;
  const maxX = Math.max(minX, (sidebar?.left || window.innerWidth) - width - GAP);
  const below = box.top - GAP - height < GAP;
  const y = below ? Math.min(box.bottom + GAP, window.innerHeight - height - GAP) : box.top - GAP - height;
  bar.classList.toggle("is-below", below);
  bar.style.left = `${Math.round(Math.clamp((box.left + box.right - width) / 2, minX, maxX))}px`;
  bar.style.top = `${Math.round(y)}px`;
}

/* -------------------------------------------- */

export function registerNoteBar() {
  for (const hook of ["controlDrawing", "updateDrawing", "deleteDrawing", "canvasPan", "canvasReady",
    "canvasTearDown", "investigationBoard.mode"]) Hooks.on(hook, updateNoteBar);
  // A pin loads after its note is drawn, and the Connect button depends on it
  Hooks.on("refreshDrawing", note => { if (note.controlled) updateNoteBar(); });
  window.addEventListener("resize", updateNoteBar);

  // Out of the way while a note (or its pin) is dragged
  window.addEventListener("pointerdown", event => {
    pressedAt = event.button === 0 && event.target.id === "board" ? { x: event.clientX, y: event.clientY } : null;
  }, true);
  window.addEventListener("pointermove", event => {
    if (!pressedAt || dragging) return;
    if (Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y) <= DRAG_PX) return;
    dragging = true;
    updateNoteBar();
  }, true);
  for (const type of ["pointerup", "pointercancel"]) {
    window.addEventListener(type, () => {
      pressedAt = null;
      if (!dragging) return;
      dragging = false;
      updateNoteBar();
    }, true);
  }
}
