import { MODULE_ID, DEFAULT_PIN_FOLDER, PIN_COLORS, DEFAULT_STAMP_FOLDER, STAMP_IMAGES, FONTS, THEME_ASSETS, DEFAULT_BOARD_THEME, DEFAULT_CONNECTION_LINE_STYLE, fontBoostOf } from "../config.js";

// ---------------------------------------------------------------------------
// Media notes
// ---------------------------------------------------------------------------

/**
 * A media note's mode, "audio" or "video": set when the note is created (Audio Note /
 * Video Note) and never switched. Notes from before the flag existed: video if they
 * have a videoPath. Decide by this, never by which path is set: an old note may keep
 * the other mode's path.
 * @param {object} flags  flags[MODULE_ID] of a media note
 */
export function mediaModeOf(flags) {
  return (flags?.mediaMode ?? (flags?.videoPath ? "video" : "audio")) === "video" ? "video" : "audio";
}

/**
 * Whether a media note plays through the lo-fi tape effect.
 * Audio notes: flag `audioEffectEnabled`, on unless switched off.
 * Video notes: `videoEffects.tapeEffect`, off unless switched on, so a video keeps its
 * own sound. A video note never reads `audioEffectEnabled`: notes switched from audio
 * to video before 6.0.0 still carry it, usually true.
 * @param {object} flags  flags[MODULE_ID] of a media note
 */
export function tapeEffectOn(flags) {
  return mediaModeOf(flags) === "video"
    ? flags?.videoEffects?.tapeEffect === true
    : flags?.audioEffectEnabled !== false;
}

// ---------------------------------------------------------------------------
// Board theme
// ---------------------------------------------------------------------------

/**
 * Returns the active theme's asset set (THEME_ASSETS entry keyed by the
 * `boardTheme` world setting). Every visual-category consumer (note/doc
 * backgrounds, media images, sticky tints) reads through here rather than
 * importing the raw classic constants directly, so a theme switch changes
 * everything at once.
 * @returns {object}
 */
export function getActiveTheme() {
  const key = game.settings.get(MODULE_ID, "boardTheme") || DEFAULT_BOARD_THEME;
  return THEME_ASSETS[key] || THEME_ASSETS[DEFAULT_BOARD_THEME];
}

/**
 * Options for a font <select>: the fonts of the board theme plus the plain ones. `current`
 * is always listed, so a note keeps a font that belongs to the other theme.
 * @param {string} current
 * @param {string} [themeKey]  Defaults to the active theme
 * @returns {{value: string, label: string, selected: boolean}[]}
 */
export function fontChoices(current, themeKey = game.settings.get(MODULE_ID, "boardTheme") || DEFAULT_BOARD_THEME) {
  const choices = FONTS
    .filter(f => !f.theme || f.theme === themeKey || f.name === current)
    .map(f => ({ value: f.name, label: f.label ?? f.name, selected: f.name === current }));
  if (current && !choices.some(c => c.selected)) choices.unshift({ value: current, label: current, selected: true });
  return choices;
}

const isThemeInk = (theme, color) =>
  typeof color === "string" && Object.values(theme.inkColors).some(c => c.toLowerCase() === color.toLowerCase());

/**
 * Ink color to render with: the note's own color if it belongs to the active theme,
 * otherwise the theme's default. A color left over from another theme (e.g. Sci-Fi's
 * near-white ink on Classic's white polaroid) would be unreadable. Render-time only —
 * the stored flag is untouched, so switching back to that theme restores it.
 * @param {string} [color]
 */
export function resolveInk(color) {
  const theme = getActiveTheme();
  return isThemeInk(theme, color) ? color : theme.defaultInk;
}

/**
 * Ink color to store on a new note: this client's `defaultInkColor` if it belongs to the
 * active theme, else the theme default. The setting is client-scoped and only follows a
 * theme change on clients that were online at the time, so it can be stale.
 */
export function getDefaultInk() {
  return resolveInk(game.settings.get(MODULE_ID, "defaultInkColor"));
}

// ---------------------------------------------------------------------------
// Folder-backed image sources (pins, stamps) — a GM-configurable world setting
// points at a folder; bare filenames stored in flags are resolved against it at
// render time so the whole set can be swapped without touching note data.
// ---------------------------------------------------------------------------

/**
 * Builds the {resolve, getAvailableFiles, invalidateCache} trio for a folder-backed
 * image source. Both the pin and stamp image pickers are the same shape: a world
 * setting holds the folder path, results are cached per-folder, and a built-in
 * fallback list is used when the folder can't be browsed (e.g. no FILES_BROWSE).
 * @param {string} settingKey    World setting name holding the folder path
 * @param {string} defaultFolder Folder path used when the setting is unset
 * @param {string[]} fallbackList Built-in filenames to use if browsing fails
 */
function makeFolderImageSource(settingKey, defaultFolder, fallbackList) {
  let filesCache = null;
  let folderCache = null;

  function currentFolder() {
    return game.settings.get(MODULE_ID, settingKey) || defaultFolder;
  }

  return {
    invalidateCache() {
      filesCache = null;
      folderCache = null;
    },
    /** Full URL for a bare filename, e.g. "redPin.webp" → ".../pins/redPin.webp" */
    resolve(filename) {
      return `${currentFolder()}/${filename}`;
    },
    /**
     * Scans the configured folder and returns the list of available filenames
     * (.webp / .png), cached per-folder until invalidateCache() is called.
     * @returns {Promise<string[]>}
     */
    async getAvailableFiles() {
      const FilePicker = foundry.applications.apps.FilePicker.implementation;
      const folder = currentFolder();

      if (folderCache === folder && filesCache !== null) {
        return filesCache;
      }

      try {
        const result = await FilePicker.browse("data", folder);
        filesCache = result.files
          .filter(f => /\.(webp|png)$/i.test(f))
          .map(f => f.split("/").pop())
          .sort();
      } catch {
        // No FILES_BROWSE permission or folder doesn't exist — use built-in list
        filesCache = [...fallbackList].sort();
      }
      folderCache = folder;

      return filesCache;
    },
  };
}

// ---------------------------------------------------------------------------
// Pin image helpers
// ---------------------------------------------------------------------------

const pinImageSource = makeFolderImageSource("pinImagesFolder", DEFAULT_PIN_FOLDER, PIN_COLORS);

/** Bust the cached pin file list. Call this when pinImagesFolder setting changes. */
export function invalidatePinFilesCache() {
  pinImageSource.invalidateCache();
}

/**
 * Returns the full URL for a bare pin filename, resolved against the
 * configured (or default) pin images folder.
 * @param {string} filename  e.g. "redPin.webp"
 * @returns {string}         e.g. "modules/investigation-board/assets/pins/redPin.webp"
 */
export function resolvePinImage(filename) {
  return pinImageSource.resolve(filename);
}

/**
 * Scans the configured pin images folder and returns the list of available
 * filenames (.webp / .png). Results are cached per-folder until
 * invalidatePinFilesCache() is called.
 *
 * Falls back to PIN_COLORS (the built-in list) when the folder cannot be
 * read (e.g. players without FILES_BROWSE permission).
 *
 * @returns {Promise<string[]>}  Array of bare filenames, e.g. ["redPin.webp", ...]
 */
export async function getAvailablePinFiles() {
  return pinImageSource.getAvailableFiles();
}

/**
 * Deterministically pick a pin file for a drawing so every client resolves
 * the same "random" pin without needing a flag write to land first.
 * Hashes the drawing ID into an index over the sorted file list.
 *
 * @param {string} drawingId
 * @param {string[]} files  Sorted list of bare filenames
 * @returns {string|undefined}
 */
export function pickPinFileForDrawing(drawingId, files) {
  if (!files?.length) return undefined;
  let hash = 0;
  for (let i = 0; i < drawingId.length; i++) {
    hash = (hash * 31 + drawingId.charCodeAt(i)) >>> 0;
  }
  return files[hash % files.length];
}

// ---------------------------------------------------------------------------
// Stamp image helpers
// ---------------------------------------------------------------------------

const stampImageSource = makeFolderImageSource("stampImagesFolder", DEFAULT_STAMP_FOLDER, STAMP_IMAGES);

export function invalidateStampFilesCache() {
  stampImageSource.invalidateCache();
}

export function resolveStampImage(filename) {
  return stampImageSource.resolve(filename);
}

export async function getAvailableStampFiles() {
  return stampImageSource.getAvailableFiles();
}

/**
 * Helper to resolve actor display name based on characterNameKey setting.
 */
export function getActorDisplayName(actor) {
  const keyPath = game.settings.get(MODULE_ID, "characterNameKey") || "prototypeToken.name";

  // Navigate the key path (e.g., "prototypeToken.name" or "system.alias")
  const keys = keyPath.split(".");
  let value = actor;
  for (const key of keys) {
    value = value?.[key];
    if (value === undefined) break;
  }

  // Fallback to actor name if path doesn't resolve
  return value || actor.name || "Unknown";
}

/**
 * Put a context menu on screen at a point, moved back in where it would run off an edge.
 * Its submenus open to the left when there's no room on the right, and move up to fit.
 * @param {HTMLElement} menu
 * @param {number} x
 * @param {number} y
 */
export function showContextMenu(menu, x, y) {
  const edge = 4;
  const inside = (start, size, room) => Math.max(edge, Math.min(start, room - size - edge));
  document.body.appendChild(menu);
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${inside(x, width, window.innerWidth)}px`;
  menu.style.top = `${inside(y, height, window.innerHeight)}px`;

  for (const parent of menu.querySelectorAll(".ib-has-submenu")) {
    const submenu = parent.querySelector(":scope > .ib-submenu");
    if (!submenu) continue;
    // Measured when it opens: the stamps are listed after the menu is on screen
    parent.addEventListener("mouseenter", () => {
      submenu.classList.remove("ib-submenu-left");
      submenu.style.top = "0px";
      const sub = submenu.getBoundingClientRect();
      const { left } = parent.getBoundingClientRect();
      if (sub.right > window.innerWidth - edge && left - sub.width >= edge) submenu.classList.add("ib-submenu-left");
      submenu.style.top = `${inside(sub.top, sub.height, window.innerHeight) - sub.top}px`;
    });
  }
}

/**
 * Open a document's sheet. Journals and journal pages open the way a click on their
 * @UUID content link does: core routes that click through the document's
 * `_onClickDocumentLink()`, which is where journal modules (e.g. Monk's Enhanced Journal)
 * take over, and where a page opens inside its journal at that page. Other documents
 * just render their sheet — a link click would run a Macro or play a sound instead.
 * Callers check permission first.
 * @param {foundry.abstract.Document} doc
 */
export function openDocument(doc) {
  if (!doc) return;
  if (doc.documentName !== "JournalEntry" && doc.documentName !== "JournalEntryPage") {
    return doc.sheet?.render(true);
  }
  // A real click on a real anchor: core's body listener (TextEditor.activateListeners)
  // and anything modules hang on it see exactly what a journal link click gives them.
  const a = doc.toAnchor();
  a.hidden = true;
  document.body.append(a);
  try { a.click(); }
  finally { setTimeout(() => a.remove(), 0); }
}

/**
 * Calculates the effective scale for investigation board elements.
 * Honors both the autoScale setting and the manual multiplier.
 * @returns {number}
 */
export function getEffectiveScale() {
  const baseScale = game.settings.get(MODULE_ID, "sceneScale") || 1.0;
  const isAuto = game.settings.get(MODULE_ID, "autoScale");
  
  if (!isAuto || !canvas.scene) return baseScale;

  const width = canvas.scene.width;
  // Formula optimized for: 1280px -> ~0.4, 3376px -> ~1.1, 4000px -> ~1.3
  const autoFactor = width / 3070;
  
  // Return combined scale, clamped to reasonable range
  return Math.clamp(baseScale * autoFactor, 0.1, 5.0);
}

/**
 * Average character width as a fraction of fontSize, per font family, derived from
 * the module's single FONTS list (config.js). Used to estimate how many characters
 * fit on a single wrapped line.
 */
const FONT_WIDTH_FACTORS = Object.fromEntries(FONTS.map(f => [f.name, f.widthFactor]));

/** The picture of a handout that hasn't been given one. */
export const DEFAULT_HANDOUT_IMAGE = "modules/investigation-board/assets/newhandout.webp";

/**
 * Text drawn on a handout, straight on the scene. Not `flags.text`: that one is the caption
 * a photo note keeps while it's shown as a handout, which isn't on the board.
 */
export function handoutTextOf(flags) {
  return flags?.type === "handout" ? String(flags.handoutText ?? "").trimEnd() : "";
}

/** A handout with "Transparent BG" ticked: only its text is drawn. Without text the picture stays, or the note would vanish. */
export function isTextOnly(flags) {
  return !!flags?.transparentBg && !!handoutTextOf(flags).trim();
}

/** Font, size and ink of a handout's text. */
export function handoutTextStyle(flags) {
  const setting = key => game.settings.get(MODULE_ID, key);
  const fontFamily = flags.font || setting("font");
  const fontSize = ((setting("stickyNoteWidth") || 200) / 200) * (flags.fontSize || setting("baseFontSize")) * fontBoostOf(fontFamily);
  return { fontFamily, fontSize, fill: resolveInk(flags.textColor) };
}

/** Room kept free above and below a note's text. Stickies need less where there's no pin (circuit style). */
export function textInset(noteType) {
  const style = game.settings.get(MODULE_ID, "connectionLineStyle") || DEFAULT_CONNECTION_LINE_STYLE;
  return noteType === "sticky" && style === "circuit" ? 20 : 30;
}

/**
 * Compute how many characters fit inside a note given its rendered dimensions.
 *
 * For photo notes only the caption strip at the bottom counts as usable height.
 * A small floor is enforced so very small notes always show something.
 *
 * @param {string} font
 * @param {string} noteType
 * @param {number} fontSize   Rendered font size in px
 * @param {number} width      Actual note width in world px
 * @param {number} height     Actual note height in world px
 * @returns {number}
 */
function _computeCharLimit(font, noteType, fontSize, width, height) {
  const widthFactor = FONT_WIDTH_FACTORS[font] ?? 0.6;
  const charWidth   = fontSize * widthFactor;
  const lineHeight  = fontSize * 1.4;

  const usableW = Math.max(width - 20, 0);
  // Photo notes: text is only the caption strip (~20 % of height, capped 30–70 px)
  const usableH = noteType === "photo"
    ? Math.max(Math.min(height * 0.20, 70), 30)
    : Math.max(height - 2 * textInset(noteType), 0);

  const charsPerLine = Math.floor(usableW / charWidth);
  const lines        = Math.max(Math.floor(usableH / lineHeight), 1);
  return Math.max(charsPerLine * lines, 20);
}

/**
 * Truncate text so it fits inside the note's rendered area.
 * Uses a geometric estimate based on actual note dimensions rather than
 * fixed per-font constants, so scaled notes automatically get more characters.
 *
 * @param {string} text
 * @param {string} font
 * @param {string} noteType
 * @param {number} fontSize   Rendered font size in px
 * @param {number} width      Actual note width in world px
 * @param {number} height     Actual note height in world px
 * @returns {string}
 */
export function truncateText(text, font, noteType, fontSize, width, height) {
  const charLimit = _computeCharLimit(font, noteType, fontSize, width, height);
  return text.length <= charLimit ? text : text.slice(0, charLimit).trim() + "...";
}
