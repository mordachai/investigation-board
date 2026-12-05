import { MODULE_ID } from "../config.js";
import { requestGlobalRedraw } from "./connection-manager.js";
import { boardNotes } from "./board.js";
import {
  isRevelationScene, isVeiledScene, veilOf, regionImage, showsArt, isRevealedToViewer, isVeiledAt,
  invalidateViewer, getGMView, anySightItem, viewerAlternate, transitionOf,
} from "../utils/revelation.js";

/**
 * Canvas side of revelation maps (data and rules: utils/revelation.js).
 *
 * - Veil: a copy of the scene background (blurred, desaturated, tinted, darkened — or plain
 *   black) in the interface group, under every layer there, so it covers the map, tiles,
 *   tokens and notes. A sprite mask cuts out the regions revealed to this client, from a
 *   small render texture of their shapes (feathered by a blur). Tokens this player can see
 *   punch through it on their own (Token#voidMesh), so their own token is never lost.
 * - Alternate map: a seer of an alternate map used on this scene (or everyone, when the GM shows
 *   it to all) sees that image over the scene background (same place and size), and the veil
 *   shows it faint too. When the map this client sees changes on the same scene, the switch
 *   plays a Foundry scene transition (TextureTransitionFilter) instead of a cut.
 * - Illustrations: each region's image, cover-fitted to its bounds and clipped to its shape.
 *   Alternate map and illustrations sit in the primary group just above the scene background
 *   (under tiles, tokens and notes).
 * - Players can't see or touch tokens, map notes or drawings whose centre is veiled
 *   (isVisible patches below; IB notes via isBoardHidden in connection-manager.js).
 *
 * The GM sees the veil at low opacity, unless "view as players" is on (Maps tab).
 */

const MASK_MAX = 2048;          // longest side of the reveal mask texture
const GM_VEIL_ALPHA = 0.45;
const MAX_BLUR = 48;            // screen px

let veil = null;                // {root, maskRT, map, blur, cfg}
let art = null;                 // PIXI.Container in canvas.primary
let staleArt = [];              // previous containers, kept on screen until the new one is ready
let shownAlt = null;            // {sceneId, id, src} — the alternate map this client last saw
let generation = 0;             // drops stale async builds

/* -------------------------------------------- */
/*  Build                                       */
/* -------------------------------------------- */

/** Rebuild veil and illustrations for the viewed scene, and re-test what players can see. */
export function drawRevelation() {
  const gen = ++generation;
  clearVeil();
  if (art) staleArt.push(art);   // swapped out once the new art is up, so the map doesn't flash
  art = null;
  invalidateViewer();
  const scene = canvas?.ready ? canvas.scene : null;
  if (scene && isRevelationScene(scene)) {
    if (isVeiledScene(scene)) {
      try { buildVeil(scene); }
      catch (err) { console.error("Investigation Board: veil failed", err); }
    }
    buildArt(scene, gen).catch(err => {
      console.error("Investigation Board: alternate map / illustrations failed", err);
      if (gen === generation) dropStaleArt();
    });
  } else {
    dropStaleArt();
    shownAlt = null;
  }
  refreshPlaceables();
}

const redrawSoon = foundry.utils.debounce(drawRevelation, 60);

function clearVeil() {
  if (!veil) return;
  if (!veil.root.destroyed) veil.root.destroy({ children: true });
  veil.maskRT.destroy(true);
  veil = null;
}

function dropStaleArt() {
  for (const c of staleArt) if (!c.destroyed) c.destroy({ children: true });
  staleArt = [];
}

function clearRevelation() {
  clearVeil();
  dropStaleArt();
  if (art && !art.destroyed) art.destroy({ children: true });
  art = null;
  shownAlt = null;
}

/** Fill a Graphics with a region's shape (holes left open, islands in holes filled). */
function drawRegionShape(g, region, color) {
  for (const node of region.polygonTree) {
    if (node.isHole) continue;
    g.beginFill(color, 1).drawPolygon(node.polygon.points);
    for (const hole of node.children) {
      g.beginHole().drawPolygon(hole.polygon.points).endHole();
    }
    g.endFill();
  }
}

/** Saturation scaled down by `amount` (0 = unchanged, 1 = greyscale). */
function desaturateFilter(amount) {
  const f = new PIXI.ColorMatrixFilter();
  const k = Math.clamp(amount, 0, 1), keep = 1 - k;
  const [r, g, b] = [0.2126 * k, 0.7152 * k, 0.0722 * k];
  f.matrix = [
    r + keep, g, b, 0, 0,
    r, g + keep, b, 0, 0,
    r, g, b + keep, 0, 0,
    0, 0, 0, 1, 0,
  ];
  return f;
}

function buildVeil(scene) {
  const rect = canvas.dimensions.sceneRect;
  const cfg = veilOf(scene);
  const root = new PIXI.Container();
  root.eventMode = "none";
  root.interactiveChildren = false;
  root.zIndex = -1000;   // first in the interface group: under grid, regions, tokens, drawings

  // Content: black, the map made faint over it (unless the look is plain black), then tint
  // and darken. The map is the scene background, swapped for an alternate map once loaded.
  const content = root.addChild(new PIXI.Container());
  const black = cfg.darken >= 1;
  content.addChild(new PIXI.Graphics()).beginFill(0x000000, 1).drawShape(rect).endFill();
  const map = black ? null : content.addChild(new PIXI.Container());
  let blur = null;
  if (map) {
    const filters = [];
    if (cfg.desaturate > 0) filters.push(desaturateFilter(cfg.desaturate));
    if (cfg.blur > 0) filters.push(blur = new PIXI.BlurFilter(0, 3));
    map.filters = filters.length ? filters : null;
    const bgMesh = canvas.primary.background;
    if (bgMesh?.visible && bgMesh.texture && bgMesh.texture !== PIXI.Texture.EMPTY) {
      placeAsBackground(map.addChild(new PIXI.Sprite(bgMesh.texture)));
    }
    const overlay = content.addChild(new PIXI.Graphics());
    const tint = Number(foundry.utils.Color.from(cfg.tint || "#000000"));   // plain number for PIXI
    if (cfg.tintAmount > 0) overlay.beginFill(tint, Math.clamp(cfg.tintAmount, 0, 1)).drawShape(rect).endFill();
    if (cfg.darken > 0) overlay.beginFill(0x000000, Math.clamp(cfg.darken, 0, 1)).drawShape(rect).endFill();
  }

  // Mask: white = veiled, black = revealed. Rendered small and stretched; the feather
  // (a blur) softens the edges of the revealed areas.
  const s = Math.min(1, MASK_MAX / Math.max(rect.width, rect.height));
  const maskRT = PIXI.RenderTexture.create({ width: Math.ceil(rect.width * s), height: Math.ceil(rect.height * s) });
  const holder = new PIXI.Container();
  const g = holder.addChild(new PIXI.Graphics());
  const feather = Math.max(0, cfg.feather ?? 0);
  const pad = feather * 3 + 16;
  g.beginFill(0xffffff, 1).drawRect(rect.x - pad, rect.y - pad, rect.width + 2 * pad, rect.height + 2 * pad).endFill();
  for (const region of scene.regions) {
    if (isRevealedToViewer(region)) drawRegionShape(g, region, 0x000000);
  }
  if (feather > 0) g.filters = [new PIXI.BlurFilter(feather * s, 4)];
  holder.scale.set(s);
  holder.position.set(-rect.x * s, -rect.y * s);
  canvas.app.renderer.render(holder, { renderTexture: maskRT, clear: true });
  holder.destroy({ children: true });

  const maskSprite = root.addChild(new PIXI.Sprite(maskRT));
  maskSprite.position.set(rect.x, rect.y);
  maskSprite.scale.set(1 / s);
  content.mask = maskSprite;

  const gm = game.user.isGM && !getGMView().asPlayer;
  root.alpha = gm ? GM_VEIL_ALPHA : 1;
  canvas.interface.addChild(root);
  veil = { root, maskRT, map, blur, cfg };
  updateBlur();
}

/**
 * Size and place a sprite exactly over the scene background (the scene rectangle when the
 * scene has no background image), whatever the sprite's own resolution.
 */
function placeAsBackground(sprite) {
  const bg = canvas.primary.background;
  const hasBg = bg?.texture && bg.texture !== PIXI.Texture.EMPTY && bg.width > 0 && bg.height > 0;
  if (hasBg) {
    sprite.anchor.copyFrom(bg.anchor);
    sprite.position.copyFrom(bg.position);
    sprite.angle = bg.angle;
    sprite.width = bg.width;
    sprite.height = bg.height;
  } else {
    const r = canvas.dimensions.sceneRect;
    sprite.anchor.set(0);
    sprite.position.set(r.x, r.y);
    sprite.width = r.width;
    sprite.height = r.height;
  }
  return sprite;
}

/** Show the veil's faint map from another texture (a seer's alternate map). */
function setVeilMap(tex) {
  if (!veil?.map || veil.map.destroyed) return;
  for (const child of veil.map.removeChildren()) child.destroy();
  placeAsBackground(veil.map.addChild(new PIXI.Sprite(tex)));
}

/** Loop a video texture, muted. */
function playLooped(tex) {
  const video = tex?.baseTexture?.resource?.source;
  if (!(video instanceof HTMLVideoElement)) return;
  video.loop = true;
  video.muted = true;
  Promise.resolve(game.video.play(video)).catch(() => {});
}

/** Blur is in screen pixels: keep it the same on the map whatever the zoom. */
function updateBlur() {
  if (!veil?.blur || veil.root.destroyed) return;
  veil.blur.blur = Math.min(MAX_BLUR, veil.cfg.blur * (canvas.stage?.scale.x ?? 1));
}

const loadTex = async src => {
  try { return await foundry.canvas.loadTexture(src); }
  catch { return null; }
};

/** The scene's own map texture, or null without a background image. */
function backgroundTexture() {
  const tex = canvas.primary.background?.texture;
  return tex && tex !== PIXI.Texture.EMPTY ? tex : null;
}

async function buildArt(scene, gen) {
  const alt = viewerAlternate(scene);
  const prev = shownAlt?.sceneId === scene.id ? shownAlt : null;
  const changed = !!prev && prev.src !== (alt?.src ?? null);
  const regions = scene.regions.filter(showsArt);

  const [altTex, fromTex, ...textures] = await Promise.all([
    alt ? loadTex(alt.src) : null,
    changed && prev.src ? loadTex(prev.src) : null,
    ...regions.map(r => loadTex(regionImage(r))),
  ]);
  if (gen !== generation || canvas.scene !== scene || !canvas.primary) return;
  shownAlt = { sceneId: scene.id, id: alt?.id ?? null, src: alt && altTex ? alt.src : null };

  if (!altTex && !regions.length && !changed) {
    dropStaleArt();
    return;
  }

  const container = new PIXI.Container();
  container.eventMode = "none";
  container.interactiveChildren = false;
  // Primary-group ordering: the background's elevation, scene layer, after its textures.
  container.elevation = canvas.primary.background?.elevation ?? 0;
  container.sortLayer = foundry.canvas.groups.PrimaryCanvasGroup.SORT_LAYERS.SCENE;
  container.sort = 1e6;

  // The map layer first, so region illustrations sit on top of it.
  const bgTex = backgroundTexture();
  const target = altTex ?? bgTex;
  const from = changed ? (prev.src ? fromTex : bgTex) : null;
  const transition = changed ? transitionOf(alt?.id ?? prev.id) : null;
  if (from && target && transition && from !== target) {
    // Start on the map seen until now and morph into the new one (back to the normal map:
    // the layer is dropped once there).
    const sprite = placeAsBackground(container.addChild(new PIXI.Sprite(from)));
    playLooped(from);
    if (altTex) playLooped(altTex);
    const TTF = foundry.canvas.rendering.filters.TextureTransitionFilter;
    TTF.animate(sprite, target, { type: transition.type, duration: transition.duration })
      .then(done => {
        if (sprite.destroyed) return;
        if (done && altTex) placeAsBackground(sprite);   // same place and size with the new texture
        else sprite.destroy();
      })
      .catch(() => { if (!sprite.destroyed) sprite.destroy(); });
  } else if (altTex) {
    placeAsBackground(container.addChild(new PIXI.Sprite(altTex)));
    playLooped(altTex);
  }
  if (altTex) setVeilMap(altTex);

  regions.forEach((region, i) => {
    const tex = textures[i];
    const b = region.bounds;
    if (!tex || !b?.width || !b?.height) return;
    const sprite = new PIXI.Sprite(tex);
    sprite.anchor.set(0.5);
    sprite.scale.set(Math.max(b.width / tex.width, b.height / tex.height));
    sprite.position.set(b.x + b.width / 2, b.y + b.height / 2);
    const mask = new PIXI.Graphics();
    drawRegionShape(mask, region, 0xffffff);
    sprite.mask = mask;
    const holder = container.addChild(new PIXI.Container());
    holder.addChild(sprite, mask);
    playLooped(tex);
  });
  canvas.primary.addChild(container);
  art = container;
  dropStaleArt();
}

/* -------------------------------------------- */
/*  What players can see                        */
/* -------------------------------------------- */

/** Re-test token, map note and drawing visibility, and redraw pins/yarn. */
function refreshPlaceables() {
  if (!canvas?.ready) return;
  for (const t of canvas.tokens?.placeables ?? []) t.renderFlags.set({ refreshVisibility: true });
  for (const n of canvas.notes?.placeables ?? []) n.renderFlags.set({ refreshVisibility: true });
  // Notes (board layer) and ordinary drawings: the veil hides both.
  for (const d of [...(canvas.drawings?.placeables ?? []), ...boardNotes()]) d.renderFlags.set({ refreshState: true });
  requestGlobalRedraw();
}

/**
 * Players don't see placeables whose centre is veiled. Wraps the class's own `isVisible`
 * (whatever system or module subclass is configured), once.
 * @param {Function} cls
 * @param {(obj: PlaceableObject) => {x: number, y: number}} centreOf
 * @param {{keepOwned?: boolean}} [options] - keepOwned: a player's own tokens stay visible
 */
function hideUnderVeil(cls, centreOf, { keepOwned = false } = {}) {
  if (!cls?.prototype || Object.hasOwn(cls.prototype, "_ibVeilPatched")) return;
  let proto = cls.prototype, desc;
  while (proto && !(desc = Object.getOwnPropertyDescriptor(proto, "isVisible"))) proto = Object.getPrototypeOf(proto);
  if (!desc?.get) return;
  const original = desc.get;
  Object.defineProperty(cls.prototype, "isVisible", {
    configurable: true,
    get() {
      const visible = original.call(this);
      if (!visible || game.user.isGM || this.controlled || this.isPreview) return visible;
      if (keepOwned && this.isOwner) return visible;
      const veiled = isVeiledAt(centreOf(this));
      this._ibVeiled = veiled;
      return !veiled;
    },
  });
  cls.prototype._ibVeilPatched = true;
}

/** A placeable moved: re-test visibility only when it crossed the veil's edge. */
function onMoved(obj, centre, flag) {
  if (game.user.isGM || !isVeiledScene(canvas.scene)) return;
  if (!!obj._ibVeiled !== isVeiledAt(centre)) obj.renderFlags.set({ [flag]: true });
}
const drawingCentre = d => {
  const { x, y, shape: { width = 0, height = 0 } = {} } = d.document;
  return { x: x + width / 2, y: y + height / 2 };
};

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

export function registerRevelation() {
  // After systems have set their placeable classes.
  Hooks.once("setup", () => {
    hideUnderVeil(CONFIG.Token.objectClass, t => t.center, { keepOwned: true });
    hideUnderVeil(CONFIG.Note.objectClass, n => ({ x: n.document.x, y: n.document.y }));
  });

  Hooks.on("canvasReady", () => drawRevelation());
  Hooks.on("canvasTearDown", () => { generation++; clearRevelation(); });
  Hooks.on("canvasPan", () => updateBlur());

  Hooks.on("updateScene", (scene, changes) => {
    if (scene === canvas.scene && foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.revelation`)) redrawSoon();
  });
  const onRegion = region => {
    if (region.parent === canvas.scene && isRevelationScene(region.parent)) redrawSoon();
  };
  Hooks.on("createRegion", onRegion);
  Hooks.on("updateRegion", onRegion);
  Hooks.on("deleteRegion", onRegion);

  const onSetting = setting => { if (setting.key === `${MODULE_ID}.sights`) redrawSoon(); };
  Hooks.on("createSetting", onSetting);
  Hooks.on("updateSetting", onSetting);

  // Who carries a sight's item can change with items, actor ownership and user characters.
  const onCarry = () => { if (anySightItem() && isRevelationScene(canvas?.scene)) redrawSoon(); };
  Hooks.on("createItem", onCarry);
  Hooks.on("deleteItem", onCarry);
  Hooks.on("updateItem", (item, changes) => { if ("name" in changes) onCarry(); });
  Hooks.on("updateActor", (actor, changes) => { if ("ownership" in changes) onCarry(); });
  Hooks.on("updateUser", (user, changes) => { if ("character" in changes) onCarry(); });

  // `_ibVeiled` is recorded by the isVisible checks (tokens above, drawings in CustomDrawing).
  Hooks.on("refreshToken", (token, flags) => { if (flags.refreshPosition) onMoved(token, token.center, "refreshVisibility"); });
  Hooks.on("refreshDrawing", (drawing, flags) => { if (flags.refreshPosition) onMoved(drawing, drawingCentre(drawing), "refreshState"); });
}
