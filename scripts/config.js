export const MODULE_ID = 'investigation-board';
export const DEFAULT_CONNECTION_LINE_WIDTH = 7;
export const DEFAULT_STAMP_TINT = '#990000';
export const DEFAULT_PIN_FOLDER = 'modules/investigation-board/assets/pins';
export const PIN_COLORS = [
  'redPin.webp',
  'bluePin.webp',
  'yellowPin.webp',
  'greenPin.webp',
];

export const DEFAULT_STAMP_FOLDER = 'modules/investigation-board/assets/stamps';
export const STAMP_IMAGES = [
  'classified.webp',
  'deceased.webp',
  'evidence.webp',
  'missing.webp',
  'redacted.webp',
  'x-mark.webp',
];
export const SOCKET_NAME = `module.${MODULE_ID}`;

export const NOTE_TYPE_LABELS = {
  sticky: 'Sticky Note',
  photo: 'Photo Note',
  index: 'Index Card',
  handout: 'Handout Note',
  media: 'Media Note',
  pin: 'Pin',
  document: 'Document Note',
  list: 'List',
};

/** List note styles: the marker in front of each item. */
export const LIST_STYLES = {
  bullets: 'Bullets',
  boxes: 'Boxes',
  numbered: 'Numbered',
  timeline: 'Timeline',
};

/**
 * Single source of truth for the module's font list. `widthFactor` is the average
 * character width as a fraction of font size (used to estimate text-wrap capacity).
 * `theme` limits a font to one board theme's font lists (see fontChoices() in helpers.js);
 * without it the font is offered in every theme.
 * `custom: true` marks the bundled @font-face webfonts that need to be
 * explicitly force-loaded via document.fonts.load() before PIXI can use them —
 * see MODULE_FONTS below and the `ready`/`init` hooks in main.js.
 * `file` (custom fonts only) is the module-relative asset path — used to embed the
 * font directly into PIXI.HTMLText's generated SVG via HTMLTextStyle.loadFont().
 * Without that, a document note's rasterized SVG has no @font-face of its own and
 * silently falls back to a generic font for painting (even though measurement,
 * which runs in the page's own DOM, correctly used the real font) — the fallback's
 * different line-height then overflows the box that was sized for the real font,
 * and the excess is clipped with no error. See custom-drawing.js's document body
 * rendering for where this gets called.
 */
export const FONTS = [
  { name: "Rock Salt",            widthFactor: 0.72, custom: true, file: "rock_salt.ttf", theme: "classic" },
  { name: "Caveat",               widthFactor: 0.50, custom: true, file: "caveat.ttf", theme: "classic", boost: 1.6 },
  { name: "Kalam",                widthFactor: 0.50, custom: true, file: "kalam.ttf", theme: "classic", boost: 1.15 },
  { name: "Gochi Hand",           widthFactor: 0.48, custom: true, file: "gochi_hand.ttf", theme: "classic", boost: 1.2 },
  { name: "Typewriter Condensed", widthFactor: 0.45, custom: true, file: "typewcond_regular.otf", theme: "classic" },
  { name: "IB Special Elite",     widthFactor: 0.68, custom: true, file: "SpecialElite-Regular.ttf", theme: "classic", label: "Special Elite" },
  { name: "Orbitron",             widthFactor: 0.62, custom: true, file: "orbitron.ttf", theme: "scifi" },
  { name: "Share Tech Mono",      widthFactor: 0.60, custom: true, file: "sharetechmono.ttf", theme: "scifi" },
  { name: "Exo 2",                widthFactor: 0.54, custom: true, file: "exo2.ttf", theme: "scifi" },
  { name: "Tektur",               widthFactor: 0.58, custom: true, file: "tektur.ttf", theme: "scifi" },
  { name: "Courier New",          widthFactor: 0.60, custom: false },
  { name: "Times New Roman",      widthFactor: 0.55, custom: false },
  { name: "Signika",              widthFactor: 0.55, custom: false },
  { name: "Arial",                widthFactor: 0.55, custom: false },
];

/** How much larger a font is drawn than its size says (some handwriting is tiny for its size). */
export const fontBoostOf = name => FONTS.find(f => f.name === name)?.boost ?? 1;

/** Bundled custom webfonts that need explicit document.fonts.load() force-loading. */
export const MODULE_FONTS = FONTS.filter(f => f.custom).map(f => f.name);

export const STICKY_TINTS = {
  white: '#ffffff',
  lightRed: '#ffcccc',
  blue: '#99ccff',
  green: '#99ff99',
  yellow: '#ffff99',
  orange: '#ffcc99',
};

export const INK_COLORS = {
  black: '#000000',
  red: '#cc0000',
  green: '#006600',
  blue: '#0000cc',
};

// Media note — canvas sprite images
export const CASSETTE_IMAGES = [
  'cassette1.webp',
  'cassette2.webp',
  'cassette3.webp',
];
export const VIDEO_IMAGES = ['video1.webp', 'video2.webp', 'video3.webp'];

// File extensions treated as video (webp on a media note is always treated as video)
export const VIDEO_EXTENSIONS = ['mp4', 'webm', 'webp'];

export const DOC_BACKGROUNDS = {
  parchment: {
    label: 'Parchment',
    path: 'modules/investigation-board/assets/doc_parchment.webp',
  },
  oldpaper: {
    label: 'Old Paper',
    path: 'modules/investigation-board/assets/doc_old.webp',
  },
  whitepaper: {
    label: 'White Paper',
    path: 'modules/investigation-board/assets/doc_white.webp',
  },
};

export const DEFAULT_BOARD_THEME = 'classic';
export const DEFAULT_CONNECTION_LINE_STYLE = 'yarn';

/**
 * Board theme registry — single source of truth for every asset category that
 * changes when the `boardTheme` world setting is switched. `docBackgrounds` keeps
 * the same keys (parchment/oldpaper/whitepaper) across themes so a note's stored
 * `docBackground` flag never needs migrating — only what each key resolves to
 * changes. Pin/stamp images are NOT resolved through here: switching themes just
 * writes `pinFolder`/`stampFolder` into the existing pinImagesFolder/stampImagesFolder
 * world settings, so resolvePinImage()/resolveStampImage() (helpers.js) keep working
 * unchanged — filenames inside each theme's pin/stamp folder must match the classic
 * set 1:1 (redPin.webp, classified.webp, etc.). `defaultFont` is cascaded the same way
 * into the world-scoped `font` setting (see settings.js) — a per-note `font` flag still
 * overrides it, same as always.
 */
export const THEME_ASSETS = {
  classic: {
    label: 'Classic (Corkboard)',
    noteBackgrounds: {
      sticky: 'modules/investigation-board/assets/note_white.webp',
      photo: 'modules/investigation-board/assets/photoFrame.webp',
      index: 'modules/investigation-board/assets/note_index.webp',
    },
    docBackgrounds: DOC_BACKGROUNDS,
    // On-board editor (note-writer.js): the photo's caption strip, and the sheet's outline
    captionPaper: '#dadada',
    writerAccent: '#ffffff',
    // Circled words (circled-words.js); onTint: sticky colours the usual one is lost on
    circle: { color: '#d3121f' },
    pinFolder: DEFAULT_PIN_FOLDER,
    stampFolder: DEFAULT_STAMP_FOLDER,
    stampTint: DEFAULT_STAMP_TINT,
    cassetteImages: CASSETTE_IMAGES.map(f => `modules/investigation-board/assets/${f}`),
    videoImages: VIDEO_IMAGES.map(f => `modules/investigation-board/assets/${f}`),
    stickyTints: STICKY_TINTS,
    inkColors: INK_COLORS,
    defaultInk: '#000000',
    defaultFont: 'Rock Salt',
  },
  scifi: {
    label: 'Sci-Fi (Holo)',
    noteBackgrounds: {
      sticky: 'modules/investigation-board/assets/themes/scifi/note_holo.webp',
      photo: 'modules/investigation-board/assets/themes/scifi/photo_frame.webp',
      index: 'modules/investigation-board/assets/themes/scifi/note_index.webp',
    },
    docBackgrounds: {
      parchment: {
        label: 'Terminal',
        path: 'modules/investigation-board/assets/themes/scifi/doc_terminal.webp',
      },
      oldpaper: {
        label: 'Hologram',
        path: 'modules/investigation-board/assets/themes/scifi/doc_hologram.webp',
      },
      whitepaper: {
        label: 'Dataslate',
        path: 'modules/investigation-board/assets/themes/scifi/doc_dataslate.webp',
      },
    },
    pinFolder: 'modules/investigation-board/assets/themes/scifi/pins',
    stampFolder: 'modules/investigation-board/assets/themes/scifi/stamps',
    // On-board editor (note-writer.js): the photo's caption strip, and the sheet's outline
    captionPaper: '#0a1317',
    writerAccent: '#39e6ff',
    // Circled words (circled-words.js); onTint: sticky colours the usual one is lost on
    circle: {
      color: '#ff2bd6',
      neon: true,
      onTint: { '#ff66e8': '#2a1bff', '#ff5c5c': '#2a1bff' },
    },
    // Room under a fitted photo caption (share of the frame): clears "REC ARCHIVED"
    captionInset: 0.105,
    // Amber fill with a thin magenta outline: reads like a neon sign on every holo
    // panel (the classic dark red disappears on them).
    stampTint: '#ffb000',
    stampStroke: '#ff2bd6',
    // Stamps with their own fill/outline. Like the two above, used only while this
    // theme's stamp folder and tint are active (a custom tint gets an automatic outline).
    stampPalette: {
      'evidence.webp': { fill: '#ffffff', stroke: '#39ff7a' },
      'x-mark.webp': { fill: '#ffffff', stroke: '#ffb000' },
    },
    // Menu names for the words this set's art shows (files keep the classic names).
    // Used only while stampImagesFolder is this folder; a custom set keeps its file names.
    stampLabels: {
      'classified.webp': 'Encrypted',
      'deceased.webp': 'Flatlined',
      'evidence.webp': 'Logged',
      'missing.webp': 'Signal Lost',
      'redacted.webp': 'Expunged',
      'x-mark.webp': 'Target',
    },
    cassetteImages: [
      'modules/investigation-board/assets/themes/scifi/cassette1.webp',
      'modules/investigation-board/assets/themes/scifi/cassette2.webp',
      'modules/investigation-board/assets/themes/scifi/cassette3.webp',
    ],
    videoImages: [
      'modules/investigation-board/assets/themes/scifi/video1.webp',
      'modules/investigation-board/assets/themes/scifi/video2.webp',
      'modules/investigation-board/assets/themes/scifi/video3.webp',
    ],
    stickyTints: {
      cyan: '#66fff2',
      magenta: '#ff66e8',
      amber: '#ffcc66',
      green: '#66ff8f',
      white: '#e8f6ff',
      red: '#ff5c5c',
      // Multiply-tints the (light) note_holo base down to a dark navy panel — matches
      // the dark schematic/HUD look, same trick as every other tint here (see the
      // note_holo.webp comment in gen-panels.sh: base must stay light for tint to read).
      dark: '#2a3142',
    },
    // Index/document/photo-caption backgrounds are dark panels in this theme (unlike
    // classic's always-light parchment/paper), so the default ink needs to be light
    // too — a black default would be invisible. cyan/white/magenta/amber read clearly
    // against the dark terminal/hologram/dataslate art. Black is for the bright holo
    // sticky tints (cyan, green, amber…), where the light inks wash out; never the default.
    inkColors: {
      cyan: '#39e6ff',
      white: '#eafcff',
      magenta: '#ff4dee',
      amber: '#ffcc66',
      black: '#000000',
    },
    defaultInk: '#eafcff',
    defaultFont: 'Orbitron',
  },
};

/**
 * Video player window formats.
 *
 * Each entry defines:
 *   aspectRatio   — video element aspect ratio (width / height)
 *   padding       — space (px) reserved around the video for the future format frame image
 *   mechanicalSfx — asset path for the "open" sound effect
 *
 * When format frame images are ready, add:
 *   backgroundImage — "modules/investigation-board/assets/formats/<key>.webp"
 *   screen          — { x, y, w, h } as fractions of the background image dimensions,
 *                     defining the exact viewport rectangle within the frame art.
 */
// Single source of truth for videoEffects fallback values — used by the sheet's getData(),
// the submit handler, and _readEffectsFromForm(). These previously drifted (8/20/13/#00e040
// vs 2/4/30/#008425), so a hidden field (e.g. no FILES_BROWSE) could silently change a note's
// stored effect values between a read and a write.
export const EFFECT_DEFAULTS = {
  filmGrainIntensity: 0.15,
  glitchIntervalMin: 2,
  glitchIntervalMax: 4,
  timestampFontSize: 30,
  timestampColor: '#008425',
};

export const VIDEO_FORMATS = {
  cctv: {
    label: 'CCTV Footage',
    icon: 'fas fa-camera-cctv',
    aspectRatio: 4 / 3,
    padding: { top: 40, right: 30, bottom: 30, left: 30 },
    defaultEffects: {
      rollingShutter: false,
      mechanicalSound: false,
      trackingGlitch: true,
      filmGrain: true,
      timestampEnabled: true,
    },
  },
  crt: {
    label: 'CRT Monitor',
    icon: 'fas fa-tv',
    aspectRatio: 4 / 3,
    padding: { top: 40, right: 30, bottom: 30, left: 30 },
    mechanicalSfx: 'modules/investigation-board/assets/crt-turn-on-off.ogg',
    defaultEffects: {
      rollingShutter: false,
      mechanicalSound: true,
      trackingGlitch: true,
      filmGrain: false,
      timestampEnabled: false,
    },
  },
  flatscreen: {
    label: 'Flat Screen',
    icon: 'fas fa-display',
    aspectRatio: 16 / 9,
    padding: { top: 20, right: 20, bottom: 20, left: 20 },
    mechanicalSfx: 'modules/investigation-board/assets/vcr-tape-insert.mp3',
    defaultEffects: {
      rollingShutter: false,
      mechanicalSound: true,
      trackingGlitch: false,
      filmGrain: false,
      timestampEnabled: false,
    },
  },
  filmProjector: {
    label: 'Film Projector',
    icon: 'fas fa-film',
    aspectRatio: 4 / 3,
    padding: { top: 50, right: 40, bottom: 50, left: 40 },
    mechanicalSfx: 'modules/investigation-board/assets/film-projector-start.mp3',
    defaultEffects: {
      rollingShutter: true,
      mechanicalSound: true,
      trackingGlitch: false,
      filmGrain: true,
      timestampEnabled: false,
    },
  },
  cellphone: {
    label: 'Cellphone',
    icon: 'fas fa-mobile-screen',
    aspectRatio: 9 / 16,
    padding: { top: 60, right: 20, bottom: 80, left: 20 },
    defaultEffects: {
      rollingShutter: false,
      mechanicalSound: false,
      trackingGlitch: false,
      filmGrain: false,
      timestampEnabled: false,
    },
  },
};
