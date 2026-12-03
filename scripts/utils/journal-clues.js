import { MODULE_ID } from "../config.js";
import { getActiveTheme } from "./helpers.js";
import { CASE_ENTRY_DRAG } from "../apps/case-files.js";
import {
  KIND_ICONS, getEntry, findEntryBySource, addDocuments, discoveryOf, markerInfo,
  clueKey, resolveClue, cycleClue, panToEntry, openEntrySource, showClue, canShowKind,
} from "./case-files.js";

/**
 * Journal clue controls: the GM's case journal becomes a control sheet for Case Files.
 *
 * - Text pages: dropping a Case Files row into the editor writes `@Clue[key]{Label}`, rendered
 *   as a clue-coloured link with a discovery button (green magnifier = click to reveal).
 *   Shift+drop of a scene (row or sidebar) writes `@Activate[sceneUuid]{Label}` instead: a
 *   stand-alone "activate scene" control. A scene clue also carries its own activate button.
 * - Image pages: dropping a row (or an Actor/Item/Scene/page/sound from the sidebar) onto the
 *   image pins the same control there as a hotspot, stored in the page's
 *   `flags.investigation-board.hotspots` = [{id, type, key, label, x, y}] (x/y in 0–1).
 *
 * Photo form: `@Clue[key|photo]{Label}` (dropped with the "Drop Clues as Photos" setting, Alt+drop, or right-click → "Show as Photo") renders
 * the same control as a small polaroid in the board's photo-note frame, with the clue's
 * image. Same clicks; the reveal button sits where the pin would be.
 *
 * On a control: the label pans the canvas to the clue's notes (click again for the next one)
 * and opens the asset on double-click; the small icon reveals. Right-click removes the
 * control (text: back to a plain @UUID link). GM only for every change.
 *
 * Who sees what: the GM sees and uses everything. A player with Observer+ on the page sees
 * the same controls, read-only. With less (Limited), labels are redacted and hotspots hidden.
 */

const PATTERN = /@(Clue|Activate)\[([^\]]+)\](?:\{([^}]*)\})?/g;
const TAG = { clue: "Clue", activate: "Activate" };
const TYPE = { Clue: "clue", Activate: "activate" };
const HOTSPOTS = "hotspots";
const SIDEBAR_DROPS = ["Actor", "Item", "Scene", "JournalEntryPage", "PlaylistSound"];

const TextEditor = () => foundry.applications.ux.TextEditor.implementation;
const isGM = () => game.user.isGM;

// "eye" is the Show to Players button (Foundry's own icon for that), so "discovered" is a check.
const LEVEL_ICON = { hidden: "magnifying-glass", partial: "user-secret", full: "circle-check" };

/**
 * Icons are `<i class="ib-icon" data-icon="name">`, drawn by our own CSS (glyph per name in
 * style.css), not by Font Awesome's `.fa-*` classes, so a system or theme that restyles
 * those can't hide them. A name without a CSS glyph falls back to the magnifying glass.
 */
const setIcon = (i, name) => { if (i) i.dataset.icon = String(name ?? "").replace(/^fa-/, "") || "magnifying-glass"; };
const LEVEL_TITLE = {
  hidden: "Not discovered",
  partial: "Partially discovered · name hidden",
  full: "Discovered by players",
};

/** "gm" (full control), "full" (Observer+: read-only view) or "redacted". */
function accessFor(page) {
  if (isGM()) return "gm";
  if (page?.testUserPermission?.(game.user, "OBSERVER")) return "full";
  return "redacted";
}

/** `key|photo` → { key, photo }. UUIDs never contain "|". */
function parseKey(raw) {
  const [key, ...opts] = String(raw).split("|");
  return { key, photo: opts.includes("photo") };
}
const rawKey = (key, photo) => photo ? `${key}|photo` : key;

/** Characters that would break `{label}` markup. */
const safeLabel = s => String(s ?? "").replace(/[[\]{}]/g, "").trim() || "Clue";

/** Photo or link form for a drop: the "Drop Clues as Photos" setting, flipped by holding Alt. */
const dropAsPhoto = event => game.settings.get(MODULE_ID, "cluePhotoDefault") !== !!event.altKey;

/** Markup for an entry dropped into a text page. Shift on a scene → activate control. */
function markupFor(entry, { shift = false, photo = false } = {}) {
  if (shift && entry.kind === "scene" && entry.sourceUuid) return `@Activate[${rawKey(entry.sourceUuid, photo)}]{${safeLabel(entry.label)}}`;
  return `@Clue[${rawKey(clueKey(entry), photo)}]{${safeLabel(entry.label)}}`;
}

/* -------------------------------------------- */
/*  Building and refreshing controls            */
/* -------------------------------------------- */

/**
 * A clue / activate control element. State (icons, tooltips) is filled in by `updateControl`
 * so the same element can be refreshed in place when Case Files changes.
 */
function buildControl({ type, key, label, page, hotspot = null, photo = false, access }) {
  const el = document.createElement("span");
  photo &&= !hotspot;
  el.className = `ib-clue ib-clue--${type}${access === "gm" ? " is-gm" : ""}${hotspot ? " ib-hotspot" : ""}${photo ? " ib-clue-photo" : ""}`;
  el.dataset.ibType = type;
  el.dataset.ibClue = key;
  if (photo) el.dataset.ibPhoto = "1";
  el.dataset.ibLabel = label ?? "";
  if (page) el.dataset.ibPage = page.uuid;
  if (hotspot) {
    el.dataset.ibHotspot = hotspot.id;
    el.style.left = `${hotspot.x * 100}%`;
    el.style.top = `${hotspot.y * 100}%`;
  }
  el.innerHTML = photo ? `
    <a class="ib-clue-link"><span class="ib-clue-pic"><i class="ib-icon ib-clue-kind"></i><img alt="" draggable="false" hidden></span><span class="ib-clue-label"></span></a>
    <a class="ib-clue-btn ib-clue-reveal" role="button"><i class="ib-icon"></i></a>
    <a class="ib-clue-btn ib-clue-activate" role="button"><i class="ib-icon" data-icon="person-walking-arrow-right"></i></a>
    <a class="ib-clue-btn ib-clue-show" role="button" hidden><i class="ib-icon" data-icon="eye"></i></a>` : `
    <a class="ib-clue-link"><i class="ib-icon ib-clue-kind"></i><span class="ib-clue-label"></span></a>
    <a class="ib-clue-btn ib-clue-reveal" role="button"><i class="ib-icon"></i></a>
    <a class="ib-clue-btn ib-clue-activate" role="button"><i class="ib-icon" data-icon="person-walking-arrow-right"></i></a>
    <a class="ib-clue-btn ib-clue-show" role="button" hidden><i class="ib-icon" data-icon="eye"></i></a>`;
  el.querySelector(".ib-clue-label").textContent = label || "Clue";
  if (photo) stylePhoto(el, key);
  updateControl(el);
  return el;
}

/** Labels the GM can't read are replaced by a bar of roughly the same width. No text leaks. */
function buildRedacted(label, photo = false) {
  const el = document.createElement("span");
  el.className = `ib-clue-redacted${photo ? " ib-clue-redacted--photo" : ""}`;
  el.textContent = photo ? "" : " ".repeat(Math.max(3, Math.min(40, (label ?? "").length)));
  el.dataset.tooltip = "Redacted";
  return el;
}

/**
 * Photo form: the active theme's photo-note frame, the board's note font and ink, and a small
 * tilt that stays the same for a given clue (seeded from its key) so the page doesn't jump.
 */
function stylePhoto(el, key) {
  const theme = getActiveTheme();
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) | 0;
  el.style.setProperty("--ib-photo-frame", `url("${theme.noteBackgrounds.photo}")`);
  el.style.setProperty("--ib-photo-ink", theme.defaultInk);
  el.style.setProperty("--ib-photo-tilt", `${((Math.abs(h) % 7) - 3) * 0.8}deg`);
  const font = game.settings.get(MODULE_ID, "font");
  if (font) el.style.setProperty("--ib-photo-font", `"${font}"`);
}

/** Picture for a photo-form control: the entry's snapshot, else its source, else a theme default. */
function pictureOf(entry, doc, kind) {
  if (entry?.image) return entry.image;
  const src = doc ?? (entry?.sourceUuid ? fromUuidSync(entry.sourceUuid, { strict: false }) : null);
  const fromDoc = src && (src.documentName === "Scene" ? (src.thumb || src.background?.src)
    : src.documentName === "JournalEntryPage" ? (src.type === "image" ? src.src : null)
    : src.img);
  if (fromDoc) return fromDoc;
  const theme = getActiveTheme();
  if (kind === "audio") return theme.cassetteImages[0];
  if (kind === "video") return theme.videoImages[0];
  return null;   // text pages: the kind icon on a dark photo
}

const DOC_KIND = { Actor: "actor", Item: "item", Scene: "scene", PlaylistSound: "audio" };

const sceneOf = uuid => {
  const doc = uuid?.includes(".") ? fromUuidSync(uuid, { strict: false }) : null;
  return doc?.documentName === "Scene" ? doc : null;
};

/** Sync a control's icons, state and tooltips with Case Files and the scene's active state. */
function updateControl(el) {
  const { ibType: type, ibClue: key } = el.dataset;
  const gm = isGM();
  const entry = type === "clue" ? resolveClue(key) : null;
  const doc = !entry && key.includes(".") ? fromUuidSync(key, { strict: false }) : null;
  const kind = entry?.kind ?? DOC_KIND[doc?.documentName] ?? (doc?.documentName === "JournalEntryPage" ? doc.type : null);

  // Hotspots show the entry's current label (text pages keep what the GM wrote).
  if (el.dataset.ibHotspot && entry?.label) el.querySelector(".ib-clue-label").textContent = entry.label;
  setIcon(el.querySelector(".ib-clue-kind"), type === "activate" ? "map-location-dot" : KIND_ICONS[kind]);
  el.classList.toggle("is-missing", type === "clue" ? !entry && !doc : !sceneOf(key));

  if (el.dataset.ibPhoto) {
    const img = el.querySelector(".ib-clue-pic img");
    const scene = type === "activate" ? sceneOf(key) : null;
    const pic = scene ? (scene.thumb || scene.background?.src) : pictureOf(entry, doc, kind);
    img.onerror = () => { img.hidden = true; };
    if (pic && img.getAttribute("src") !== pic) img.src = pic;
    img.hidden = !pic;
  }

  const link = el.querySelector(".ib-clue-link");
  link.dataset.tooltip = type === "activate"
    ? (gm ? "Click: view this scene (only you)" : "Scene")
    : (gm ? "Click: pan to its notes · Double-click: open" : "Click: pan to it · Double-click: open");
  if (el.dataset.ibPhoto) link.dataset.tooltip = `<strong>${foundry.utils.escapeHTML(el.querySelector(".ib-clue-label").textContent)}</strong><br>${link.dataset.tooltip}`;

  // Discovery button
  const reveal = el.querySelector(".ib-clue-reveal");
  reveal.hidden = type !== "clue";
  if (type === "clue") {
    const level = discoveryOf(entry);
    el.dataset.ibLevel = level;
    reveal.className = `ib-clue-btn ib-clue-reveal is-${level}`;
    setIcon(reveal.querySelector("i"), LEVEL_ICON[level]);
    let tip = entry ? LEVEL_TITLE[level] : "Not in Case Files yet";
    if (gm) {
      const next = entry ? markerInfo(entry).next : (kind === "actor" ? "partial" : "full");
      tip += ` · click to ${{ hidden: "hide from players", partial: "partially discover", full: "reveal" }[next]}`;
    }
    reveal.dataset.tooltip = tip;
  }

  // Show to Players (GM): the clue's picture in Foundry's shared image popout
  const show = el.querySelector(".ib-clue-show");
  show.hidden = !(gm && type === "clue" && canShowKind(kind) && (entry || doc));
  if (!show.hidden) {
    const hint = kind === "actor" ? "partially discovers it" : "discovers it";
    show.dataset.tooltip = `Show to Players${discoveryOf(entry) === "hidden" ? ` · also ${hint}` : ""}`;
  }

  // Activate button: stand-alone control, or any scene clue
  const scene = type === "activate" ? sceneOf(key) : (kind === "scene" ? sceneOf(entry?.sourceUuid ?? key) : null);
  const act = el.querySelector(".ib-clue-activate");
  act.hidden = !scene;
  if (scene) {
    act.classList.toggle("is-active", !!scene.active);
    act.dataset.tooltip = scene.active ? "Active scene" : (gm ? "Activate scene · moves every player there" : "Scene");
  }
}

/** Refresh every clue control on screen (Case Files changed, a scene was activated…). */
export function refreshClueControls() {
  document.querySelectorAll(".ib-clue").forEach(el => {
    try { updateControl(el); } catch (err) { console.error("Investigation Board: clue refresh failed", err); }
  });
}
const refreshSoon = foundry.utils.debounce(refreshClueControls, 50);

/* -------------------------------------------- */
/*  Interaction                                 */
/* -------------------------------------------- */

/** Entry a control stands for, or a bare stand-in so a non-Case-Files document still pans/opens. */
function targetOf(el) {
  const key = el.dataset.ibClue;
  return resolveClue(key) ?? { id: key, sourceUuid: key.includes(".") ? key : null, kind: null };
}

async function activate(el) {
  if (!isGM()) return;
  const entry = el.dataset.ibType === "clue" ? resolveClue(el.dataset.ibClue) : null;
  const scene = sceneOf(entry?.sourceUuid ?? el.dataset.ibClue);
  if (!scene) return ui.notifications.warn("Investigation Board: that scene no longer exists.");
  if (scene.active) return ui.notifications.info(`Investigation Board: "${scene.name}" is already the active scene.`);
  await scene.activate();
}

async function onLinkClick(el) {
  if (el.dataset.ibType === "activate") {
    if (isGM()) await sceneOf(el.dataset.ibClue)?.view();
    return;
  }
  const target = targetOf(el);
  if (await panToEntry(target)) return;
  ui.notifications.info(`Investigation Board: "${el.querySelector(".ib-clue-label").textContent}" has no ${isGM() ? "" : "visible "}note on the board${isGM() ? " yet" : " here"}.`);
}

async function onLinkOpen(el) {
  if (el.dataset.ibType === "activate") {
    if (isGM()) await sceneOf(el.dataset.ibClue)?.view();
    return;
  }
  await openEntrySource(targetOf(el));
}

/**
 * Delegated click handling for every control inside `container`. A single click on the label
 * waits a moment so a double-click (open) doesn't also pan.
 */
function bindControls(container, { signal } = {}) {
  container.addEventListener("click", event => {
    const el = event.target.closest?.(".ib-clue");
    const part = event.target.closest?.(".ib-clue-reveal, .ib-clue-activate, .ib-clue-show, .ib-clue-link");
    if (!el || !part || !container.contains(el)) return;
    event.preventDefault();
    event.stopPropagation();
    if (el._ibDragged) { el._ibDragged = false; return; }
    if (part.matches(".ib-clue-reveal")) return isGM() && cycleClue(el.dataset.ibClue);
    if (part.matches(".ib-clue-activate")) return activate(el);
    if (part.matches(".ib-clue-show")) return isGM() && showClue(el.dataset.ibClue);
    clearTimeout(el._ibClickTimer);
    el._ibClickTimer = setTimeout(() => onLinkClick(el), 250);
  }, { signal });

  container.addEventListener("dblclick", event => {
    const el = event.target.closest?.(".ib-clue");
    if (!el || !container.contains(el)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.target.closest(".ib-clue-link")) return;
    clearTimeout(el._ibClickTimer);
    onLinkOpen(el);
  }, { signal });

  // The menu listener can't be aborted, so add it once even if the element reconnects.
  if (container._ibClueMenu) return;
  container._ibClueMenu = true;
  const canEdit = el => {
    const page = fromUuidSync(el?.dataset.ibPage ?? "", { strict: false });
    return !!page && (isGM() || page.canUserModify(game.user, "update"));
  };
  const inText = el => !!el && !el.dataset.ibHotspot;
  new foundry.applications.ux.ContextMenu(container, ".ib-clue", [
    {
      label: "Show as Photo",
      icon: "fa-solid fa-camera-polaroid",
      visible: el => inText(el) && !el.dataset.ibPhoto && canEdit(el),
      onClick: (event, el) => setPhoto(el, true),
    },
    {
      label: "Show as Link",
      icon: "fa-solid fa-link",
      visible: el => inText(el) && !!el.dataset.ibPhoto && canEdit(el),
      onClick: (event, el) => setPhoto(el, false),
    },
    {
      label: "Remove Clue Control",
      icon: "fa-solid fa-link-slash",
      visible: el => canEdit(el),
      onClick: (event, el) => removeControl(el),
    },
  ], { jQuery: false, fixed: true });
}

/**
 * Take a control off its page. A hotspot is deleted; a text control becomes a plain
 * `@UUID[key]{Label}` link (or plain text for a bare media file). When the same control
 * appears several times on a page, the one clicked is the one removed.
 */
async function removeControl(el) {
  const page = fromUuidSync(el.dataset.ibPage ?? "", { strict: false });
  if (!page) return;
  if (el.dataset.ibHotspot) {
    const list = (page.getFlag(MODULE_ID, HOTSPOTS) ?? []).filter(h => h.id !== el.dataset.ibHotspot);
    return page.update({ [`flags.${MODULE_ID}.${HOTSPOTS}`]: list });
  }
  await rewriteInText(el, page, (tag, key, label) => {
    const text = label || el.dataset.ibLabel || "";
    return key.includes(".") ? `@UUID[${key}]{${safeLabel(text)}}` : text;
  });
}

/** Switch a text control between its link and photo forms. */
async function setPhoto(el, photo) {
  const page = fromUuidSync(el.dataset.ibPage ?? "", { strict: false });
  if (!page || el.dataset.ibHotspot) return;
  await rewriteInText(el, page, (tag, key, label) =>
    `@${tag}[${rawKey(key, photo)}]${label !== undefined ? `{${label}}` : ""}`);
}

/**
 * Replace the markup of one text control on its page. When the same control appears several
 * times, the one clicked (nth among identical rendered controls) is the one changed.
 * @param {(tag: string, key: string, label?: string) => string} replace
 */
async function rewriteInText(el, page, replace) {
  const { ibType: type, ibClue: key } = el.dataset;
  const photo = !!el.dataset.ibPhoto;
  const root = el.closest(".journal-entry-page") ?? el.ownerDocument;
  const same = [...root.querySelectorAll(".ib-clue:not(.ib-hotspot)")]
    .filter(c => c.dataset.ibPage === page.uuid && c.dataset.ibType === type
      && c.dataset.ibClue === key && !!c.dataset.ibPhoto === photo);
  const nth = Math.max(0, same.indexOf(el));
  let i = 0;
  const raw = page.text?.content ?? "";
  const next = raw.replace(new RegExp(PATTERN.source, "g"), (match, tag, k, label) => {
    const parsed = parseKey(k);
    if (TYPE[tag] !== type || parsed.key !== key || parsed.photo !== photo || i++ !== nth) return match;
    return replace(tag, parsed.key, label);
  });
  if (next !== raw) await page.update({ "text.content": next });
}

/* -------------------------------------------- */
/*  Text pages: enricher + editor drop          */
/* -------------------------------------------- */

async function enrichClue(match, options) {
  const [, tag, raw, label] = match;
  const { key, photo } = parseKey(raw);
  const page = options?.relativeTo?.documentName === "JournalEntryPage" ? options.relativeTo : null;
  const access = accessFor(page);
  if (access === "redacted") return buildRedacted(label, photo);
  return buildControl({ type: TYPE[tag], key, label: label ?? "", page, photo, access });
}

/**
 * A drop on a ProseMirror editor: a Case Files row becomes a clue control, and Shift+drop
 * of a scene (row or sidebar) an activate control. Photo or link form per the
 * "Drop Clues as Photos" setting; holding Alt gives the other one.
 * Anything else is left to core.
 * Must decide synchronously — ProseMirror only asks once.
 */
function onEditorDrop(view, event, slice, moved) {
  if (moved || !isGM()) return false;
  const data = TextEditor().getDragEventData(event);
  let markup = null;
  if (data?.type === CASE_ENTRY_DRAG) {
    const entry = getEntry(data.entryId);
    if (entry) markup = markupFor(entry, { shift: event.shiftKey, photo: dropAsPhoto(event) });
  } else if (data?.type === "Scene" && event.shiftKey && data.uuid) {
    markup = `@Activate[${rawKey(data.uuid, dropAsPhoto(event))}]{${safeLabel(fromUuidSync(data.uuid, { strict: false })?.name ?? "Scene")}}`;
  }
  if (!markup) return false;

  const pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
  const tr = view.state.tr;
  if (pos) tr.insertText(markup, pos.pos);
  else tr.replaceSelectionWith(view.state.schema.text(markup));
  view.dispatch(tr);
  setTimeout(() => view.focus(), 0);
  event.preventDefault();
  event.stopPropagation();
  return true;
}

/* -------------------------------------------- */
/*  Image pages: hotspots                       */
/* -------------------------------------------- */

function decorateImagePage(page, root) {
  const access = accessFor(page);
  if (access === "redacted") return;   // Limited sees the picture only
  const img = root.querySelector("figure img");
  if (!img) return;
  const hotspots = page.getFlag(MODULE_ID, HOTSPOTS) ?? [];
  if (!hotspots.length && access !== "gm") return;

  const frame = document.createElement("div");
  frame.className = "ib-hotspot-frame";
  img.replaceWith(frame);
  frame.append(img);
  img.draggable = false;
  for (const h of hotspots) {
    const type = h.type === "activate" ? "activate" : "clue";
    frame.append(buildControl({ type, key: h.key, label: h.label, page, hotspot: h, access }));
  }
  bindControls(frame);
  if (access !== "gm") return;
  bindHotspotDrop(frame, img, page);
  bindHotspotMove(frame, img, page);
}

const clamp01 = n => Math.min(1, Math.max(0, n));
function pointIn(img, event) {
  const r = img.getBoundingClientRect();
  return { x: clamp01((event.clientX - r.left) / r.width), y: clamp01((event.clientY - r.top) / r.height) };
}

/** GM drops a Case Files row or a sidebar document on the image → new hotspot there. */
function bindHotspotDrop(frame, img, page) {
  frame.addEventListener("dragover", event => {
    event.preventDefault();
    frame.classList.add("is-drop-target");
  });
  frame.addEventListener("dragleave", event => {
    if (!frame.contains(event.relatedTarget)) frame.classList.remove("is-drop-target");
  });
  frame.addEventListener("drop", async event => {
    frame.classList.remove("is-drop-target");
    event.preventDefault();
    event.stopPropagation();
    const { x, y } = pointIn(img, event);
    const data = TextEditor().getDragEventData(event);
    let control = null;

    if (data?.type === CASE_ENTRY_DRAG) {
      const entry = getEntry(data.entryId);
      if (!entry) return;
      control = event.shiftKey && entry.kind === "scene" && entry.sourceUuid
        ? { type: "activate", key: entry.sourceUuid, label: entry.label }
        : { type: "clue", key: clueKey(entry), label: entry.label };
    } else if (data?.uuid && SIDEBAR_DROPS.includes(data.type)) {
      const doc = await fromUuid(data.uuid);
      if (!doc) return;
      if (doc.documentName === "Scene" && event.shiftKey) {
        control = { type: "activate", key: doc.uuid, label: doc.name };
      } else {
        await addDocuments([doc], null, { quiet: true });
        const entry = findEntryBySource(doc.uuid);
        if (!entry) return ui.notifications.warn(`Investigation Board: "${doc.name}" can't be a Case Files clue.`);
        control = { type: "clue", key: clueKey(entry), label: entry.label };
      }
    } else {
      return ui.notifications.warn("Investigation Board: drop a Case Files row, or an Actor, Item, Scene, page or sound.");
    }

    const list = [...(page.getFlag(MODULE_ID, HOTSPOTS) ?? []), { id: foundry.utils.randomID(), ...control, x, y }];
    await page.update({ [`flags.${MODULE_ID}.${HOTSPOTS}`]: list });
  });
}

/** GM drags a hotspot by its label to move it. A drag swallows the click that follows. */
function bindHotspotMove(frame, img, page) {
  frame.addEventListener("pointerdown", event => {
    const el = event.target.closest?.(".ib-hotspot");
    if (!el || event.button !== 0 || event.target.closest(".ib-clue-btn")) return;
    const start = { x: event.clientX, y: event.clientY };
    let moved = false;
    el.setPointerCapture(event.pointerId);

    const onMove = ev => {
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
      moved = true;
      el.classList.add("is-dragging");
      const p = pointIn(img, ev);
      el.style.left = `${p.x * 100}%`;
      el.style.top = `${p.y * 100}%`;
    };
    const onUp = async ev => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.classList.remove("is-dragging");
      if (!moved) return;
      el._ibDragged = true;
      setTimeout(() => { el._ibDragged = false; }, 300);
      const p = pointIn(img, ev);
      const list = (page.getFlag(MODULE_ID, HOTSPOTS) ?? []).map(h => h.id === el.dataset.ibHotspot ? { ...h, ...p } : h);
      await page.update({ [`flags.${MODULE_ID}.${HOTSPOTS}`]: list });
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
  });
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

/** Call during `init`: the enricher must be in CONFIG before any journal is enriched. */
export function registerJournalClues() {
  CONFIG.TextEditor.enrichers.push({
    id: "ib-clue",
    pattern: PATTERN,
    enricher: enrichClue,
    onRender: (element, { signal } = {}) => bindControls(element, { signal }),
  });

  // Put our drop handler ahead of core's content-link plugin, which would otherwise claim
  // (and drop) every drag payload it doesn't recognise.
  Hooks.on("createProseMirrorEditor", (uuid, plugins) => {
    if (!isGM()) return;
    const ours = new foundry.prosemirror.state.Plugin({ props: { handleDrop: onEditorDrop } });
    const rest = { ...plugins };
    for (const k of Object.keys(plugins)) delete plugins[k];
    Object.assign(plugins, { ibClueDrop: ours }, rest);
  });

  Hooks.on("renderJournalEntryPageImageSheet", (app, element) => {
    if (!app.isView) return;
    try { decorateImagePage(app.document, element instanceof HTMLElement ? element : app.element); }
    catch (err) { console.error("Investigation Board: hotspot render failed", err); }
  });

  // Live state: discovery changes (every client), scene activation, ownership changes.
  const onSetting = setting => { if (setting.key === `${MODULE_ID}.caseFiles`) refreshSoon(); };
  Hooks.on("createSetting", onSetting);
  Hooks.on("updateSetting", onSetting);
  Hooks.on("updateScene", (scene, changes) => { if ("active" in changes) refreshSoon(); });
}
