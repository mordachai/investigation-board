import { refitNotes } from "./utils/text-fit.js";
import { MODULE_ID, DEFAULT_PIN_FOLDER, DEFAULT_STAMP_FOLDER, DEFAULT_CONNECTION_LINE_WIDTH, DEFAULT_STAMP_TINT, DEFAULT_BOARD_THEME, DEFAULT_CONNECTION_LINE_STYLE, THEME_ASSETS } from "./config.js";
import { invalidatePinFilesCache, invalidateStampFilesCache } from "./utils/helpers.js";
import { NoteDefaultsDialog } from "./apps/note-defaults-dialog.js";
import { AppearanceDialog } from "./apps/appearance-dialog.js";
import { SetupWarningDialog } from "./apps/setup-warning.js";
import { refreshCaseUI } from "./utils/case-files.js";
import { boardNotes } from "./canvas/board.js";
import { systemDayFirst } from "./utils/list-note.js";

export const registerSettings = function() {

  // Fitted notes may need another size too; once per burst (a theme change sets several)
  const refit = foundry.utils.debounce(() => refitNotes(), 300);

  const refreshAllDrawings = () => {
    refit();
    boardNotes().forEach(note => note.refresh());
  };

  // -------------------------------------------------------------------------
  // Dialog buttons
  // -------------------------------------------------------------------------
  game.settings.registerMenu(MODULE_ID, "appearanceDefaults", {
    name: "Appearance",
    label: "Configure Appearance",
    hint: "Set font, colors, pin style, and connection line width.",
    icon: "fas fa-palette",
    type: AppearanceDialog,
    restricted: false
  });

  game.settings.registerMenu(MODULE_ID, "playerSetup", {
    name: "Player Setup",
    label: "Configure Player Permissions",
    hint: "Let players browse or upload files (optional; the board itself needs no permissions).",
    icon: "fas fa-user-lock",
    type: SetupWarningDialog,
    restricted: true
  });

  game.settings.registerMenu(MODULE_ID, "noteDefaults", {
    name: "Note Defaults",
    label: "Configure Note Defaults",
    hint: "Set default dimensions and placeholder text for each note type.",
    icon: "fas fa-sliders",
    type: NoteDefaultsDialog,
    restricted: true
  });

  // -------------------------------------------------------------------------
  // Scale & Layout
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "autoScale", {
    name: "Automatic Scale per Scene",
    hint: "If enabled, the module automatically calculates the ideal scale based on map width. The 'Scene Scale' slider then acts as a global multiplier.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "sceneScale", {
    name: "Scene Scale / Multiplier",
    hint: "The fixed scale for notes (if Auto-Scale is OFF) or a global multiplier (if Auto-Scale is ON).",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0.3, max: 2.5, step: 0.1 },
    default: 1.0,
    onChange: () => refreshAllDrawings()
  });

  // -------------------------------------------------------------------------
  // Appearance — managed via the Appearance dialog
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "boardTheme", {
    name: "Board Theme",
    hint: "Swaps note backgrounds, doc backgrounds, media art, and the pin/stamp folders between visual theme packs.",
    scope: "world",
    config: false,
    type: String,
    default: DEFAULT_BOARD_THEME,
    onChange: async (value) => {
      const theme = THEME_ASSETS[value] || THEME_ASSETS[DEFAULT_BOARD_THEME];
      // Cascade: point the existing pin/stamp folder settings at this theme's folder,
      // set a sane default connection line style and font, and update this client's own
      // default ink color (index/doc backgrounds are dark in some themes — a stale black
      // default would be invisible). Each of these has its own onChange that invalidates
      // caches / refreshes drawings. defaultInkColor is client-scoped, so that one line
      // only ever touches the executing client's own local preference, never another
      // player's; font/pinImagesFolder/stampImagesFolder/connectionLineStyle are world-
      // scoped, same as boardTheme itself. A note's own font/textColor flag still
      // overrides these global defaults, same as before theming existed.
      await game.settings.set(MODULE_ID, "pinImagesFolder", theme.pinFolder);
      await game.settings.set(MODULE_ID, "stampImagesFolder", theme.stampFolder);
      if (theme.stampTint) await game.settings.set(MODULE_ID, "stampTint", theme.stampTint);
      await game.settings.set(MODULE_ID, "connectionLineStyle", value === "scifi" ? "circuit" : "yarn");
      await game.settings.set(MODULE_ID, "defaultInkColor", theme.defaultInk);
      if (theme.defaultFont) await game.settings.set(MODULE_ID, "font", theme.defaultFont);
      refreshAllDrawings();
    }
  });

  game.settings.register(MODULE_ID, "font", {
    name: "Font",
    scope: "world",
    config: false,
    type: String,
    default: "Rock Salt",
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "baseFontSize", {
    name: "Base Font Size",
    scope: "world",
    config: false,
    type: Number,
    default: 16,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "defaultNoteColor", {
    name: "Default Note Color (Sticky)",
    scope: "client",
    config: false,
    type: String,
    default: "#ffffff"
  });

  game.settings.register(MODULE_ID, "defaultInkColor", {
    name: "Default Ink Color",
    scope: "client",
    config: false,
    type: String,
    default: "#000000"
  });

  game.settings.register(MODULE_ID, "pinColor", {
    name: "Pin Visibility",
    scope: "world",
    config: false,
    type: String,
    default: "random",
    onChange: refreshAllDrawings
  });

  game.settings.register(MODULE_ID, "pinImagesFolder", {
    name: "Pin Images Folder",
    hint: "Path to a folder containing .webp or .png pin images. Change this to switch the entire pin set (e.g. from pins to nails).",
    scope: "world",
    config: false,
    type: String,
    default: DEFAULT_PIN_FOLDER,
    onChange: () => {
      invalidatePinFilesCache();
      refreshAllDrawings();
    }
  });

  game.settings.register(MODULE_ID, "stampTint", {
    name: "Stamp Tint Color",
    scope: "world",
    config: false,
    type: String,
    default: DEFAULT_STAMP_TINT,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "stampImagesFolder", {
    name: "Stamp Images Folder",
    hint: "Path to a folder containing .webp or .png stamp images. Change to use a custom stamp set.",
    scope: "world",
    config: false,
    type: String,
    default: DEFAULT_STAMP_FOLDER,
    onChange: () => {
      invalidateStampFilesCache();
      refreshAllDrawings();
    }
  });

  game.settings.register(MODULE_ID, "connectionLineWidth", {
    name: "Connection Line Width",
    scope: "world",
    config: false,
    type: Number,
    default: DEFAULT_CONNECTION_LINE_WIDTH,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "connectionLineStyle", {
    name: "Connection Line Style",
    hint: "How connection lines between notes are rendered — sagging yarn or a glowing circuit-style routed line.",
    scope: "world",
    config: false,
    type: String,
    default: DEFAULT_CONNECTION_LINE_STYLE,
    onChange: () => refreshAllDrawings()
  });

  // -------------------------------------------------------------------------
  // Selection & Interaction
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "showSelectionControls", {
    name: "Show Selection Controls",
    hint: "When enabled, selecting a note shows its bounding box and rotation handle. Has no effect on handout or pin notes.",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "allowScaling", {
    name: "Allow Scaling",
    hint: "When enabled (and Show Selection Controls is on), the scale handle is also visible, allowing notes to be resized by dragging.",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => refreshAllDrawings()
  });

  // -------------------------------------------------------------------------
  // Journal Clues
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "cluePhotoDefault", {
    name: "Drop Clues as Photos",
    hint: "Dropping a Case Files entry into a journal page makes a photo instead of a text link. Hold Alt while dropping to get the other one.",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });

  // -------------------------------------------------------------------------
  // Lists
  // -------------------------------------------------------------------------
  // How timelines read an all-number date like 05/10/1925. One choice for the whole
  // world, so every client sorts the same way. The first GM to load the world gets it
  // set from their system's date format (timelineDateOrderSet); they can change it here.
  game.settings.register(MODULE_ID, "timelineDateOrder", {
    name: "Timeline Dates",
    hint: "How timelines read dates written in numbers, like 05/10/1925. The same for everyone.",
    scope: "world",
    config: true,
    type: String,
    choices: {
      dmy: "Day first (dd/mm/yyyy)",
      mdy: "Month first (mm/dd/yyyy)",
    },
    default: "mdy",
    onChange: () => {
      refreshAllDrawings();
      // Open list previews re-sort too
      for (const app of foundry.applications.instances.values()) {
        if (app.id?.startsWith("note-preview-")) app.render();
      }
    }
  });

  game.settings.register(MODULE_ID, "timelineDateOrderSet", {
    scope: "world",
    config: false,
    type: Boolean,
    default: false
  });

  Hooks.once("ready", async () => {
    if (!game.user.isGM || game.settings.get(MODULE_ID, "timelineDateOrderSet")) return;
    await game.settings.set(MODULE_ID, "timelineDateOrder", systemDayFirst() ? "dmy" : "mdy");
    await game.settings.set(MODULE_ID, "timelineDateOrderSet", true);
  });

  // -------------------------------------------------------------------------
  // Advanced
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "characterNameKey", {
    name: "Character Name Key",
    hint: "Specify the key path to retrieve the name (e.g., 'prototypeToken.name' or 'system.alias' for Blades in the Dark). If empty, defaults to 'name'.",
    scope: "world",
    config: true,
    default: "prototypeToken.name",
    type: String,
  });

  // Case Files — GM organizer (entries + groups). See utils/case-files.js.
  game.settings.register(MODULE_ID, "caseFiles", {
    scope: "world",
    config: false,
    type: Object,
    default: { entries: {}, groups: {} },
    onChange: () => refreshCaseUI()
  });

  // Revelation maps: alternate realities (stored as "sights") = named map layers only their seers
  // see ({[id]: {id, name, item: {name, img}|null, users: [userId], sort}}). See utils/revelation.js.
  game.settings.register(MODULE_ID, "sights", {
    scope: "world",
    config: false,
    type: Object,
    default: {}
  });

  // Revelation maps: scene transition played when a player's map switches to/from an
  // alternate map, unless the alternate map has its own (a CONFIG.Canvas.sceneTransitions id, or "none").
  game.settings.register(MODULE_ID, "mapsTransition", {
    scope: "world",
    config: false,
    type: String,
    default: "fade"
  });

  // Case Files row order inside each group, per GM: "manual" (GM order) | "kind" | "alpha".
  game.settings.register(MODULE_ID, "caseFilesView", {
    scope: "client",
    config: false,
    type: String,
    default: "manual",
    onChange: () => foundry.applications.instances.get("ib-case-files")?.render()
  });

  // Legacy "Discovered" entries; migrated into caseFiles on the active GM's first ready.
  game.settings.register(MODULE_ID, "revealedAssets", {
    scope: "world",
    config: false,
    type: Object,
    default: {}
  });

  // -------------------------------------------------------------------------
  // Hidden — managed via the Note Defaults dialog
  // -------------------------------------------------------------------------
  game.settings.register(MODULE_ID, "stickyNoteWidth", {
    name: "Sticky Note Width",
    scope: "world",
    config: false,
    type: Number,
    default: 200,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "photoNoteWidth", {
    name: "Photo Note Width",
    scope: "world",
    config: false,
    type: Number,
    default: 225,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "indexNoteWidth", {
    name: "Index Note Width",
    scope: "world",
    config: false,
    type: Number,
    default: 600,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "handoutNoteWidth", {
    name: "Handout Note Width",
    scope: "world",
    config: false,
    type: Number,
    default: 400,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "handoutNoteHeight", {
    name: "Handout Note Height",
    scope: "world",
    config: false,
    type: Number,
    default: 400,
    onChange: () => refreshAllDrawings()
  });

  game.settings.register(MODULE_ID, "stickyNoteDefaultText", {
    name: "Default Sticky Note Text",
    scope: "world",
    config: false,
    type: String,
    default: "Clue"
  });

  game.settings.register(MODULE_ID, "photoNoteDefaultText", {
    name: "Default Photo Note Text",
    scope: "world",
    config: false,
    type: String,
    default: "Suspect/Place"
  });

  game.settings.register(MODULE_ID, "indexNoteDefaultText", {
    name: "Default Index Note Text",
    scope: "world",
    config: false,
    type: String,
    default: "Notes"
  });

  game.settings.register(MODULE_ID, "mediaNoteDefaultText", {
    name: "Default Audio Note Text",
    scope: "world",
    config: false,
    type: String,
    default: "Audio Recording"
  });

  game.settings.register(MODULE_ID, "videoNoteDefaultText", {
    name: "Default Video Note Text",
    scope: "world",
    config: false,
    type: String,
    default: "Video Recording"
  });

  // -------------------------------------------------------------------------
  // Section headers injected into the settings config UI
  // -------------------------------------------------------------------------
  Hooks.on("renderSettingsConfig", (_app, html) => {
    if (!html) return;
    const inject = (settingKey, label) => {
      const el = html.querySelector(`[data-setting-id="${MODULE_ID}.${settingKey}"]`);
      if (!el) return;
      const h = document.createElement("h3");
      h.className = "ib-settings-header";
      h.textContent = label;
      el.before(h);
    };
    inject("autoScale",             "Scale & Layout");
    inject("showSelectionControls", "Selection & Interaction");
    inject("cluePhotoDefault",      "Journal Clues");
    inject("timelineDateOrder",     "Lists");
    inject("characterNameKey",      "Advanced");
  });
};
