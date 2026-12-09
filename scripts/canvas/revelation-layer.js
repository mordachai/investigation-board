import { MODULE_ID } from "../config.js";
import { requestGlobalRedraw } from "./connection-manager.js";
import { boardNotes } from "./board.js";
import {
  isRevelationScene, isVeiledScene, veilOf, regionImage, showsArt, isVeiledAt, isVeiledForViewer, viewerRegions, onViewedLevel,
  invalidateViewer, getGMView, anySightItem, viewerAlternate, transitionOf, clampHatchSize,
} from "../utils/revelation.js";

/**
 * Canvas side of revelation maps (data and rules: utils/revelation.js).
 *
 * - Veil: a copy of the scene background (blurred, desaturated, tinted, darkened — or plain
 *   black) in the interface group, under every layer there, so it covers the map, tiles and
 *   tokens. Only map regions not revealed to this client are veiled (a revealed region wins
 *   where they overlap): a sprite mask from a small render texture of their shapes (feathered
 *   by a blur), with the IB notes this client sees cut out sharp, so notes stay on top. Tokens this player can see punch through it on their own
 *   (Token#voidMesh), so their own token is never lost.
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
 * The GM sees the veil at low opacity, unless "view as players" is on (Scenes tab).
 */

const MASK_MAX = 2048;          // longest side of the reveal mask texture
const GM_VEIL_ALPHA = 0.45;
const REGION_TINT_ALPHA = 0.6;  // region colour over the GM's veil stripes
const OUTLINE_PX = 2;           // GM region outline width, screen px
const OUTLINE_ALPHA = 0.9;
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
  if (veil.outline && !veil.outline.destroyed) veil.outline.destroy();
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
function drawRegionShape(g, region, color, alpha = 1) {
  for (const node of region.polygonTree) {
    if (node.isHole) continue;
    g.beginFill(color, alpha).drawPolygon(node.polygon.points);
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
  // The GM (unless viewing as players) sees the same look: with the scene's veil.gmHatch on,
  // only in diagonal stripes (cut into the mask, renderMask) at veil.gmHatchOpacity, the map
  // clear between them; otherwise whole, at low opacity.
  const gm = game.user.isGM && !getGMView().asPlayer;
  const hatched = gm && !!cfg.gmHatch;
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
  // GM stripes carry each veiled region's own colour, so the GM can tell regions apart. Under
  // the same mask as the rest, so the gaps stay clear. Redrawn with the veil on region changes.
  if (hatched) {
    const tints = content.addChild(new PIXI.Graphics());
    for (const region of viewerRegions(scene).veiled) {
      drawRegionShape(tints, region, Number(region.color ?? 0x888888), REGION_TINT_ALPHA);
    }
  }

  // Mask: white = veiled, black = revealed. Rendered small and stretched (renderMask).
  const s = Math.min(1, MASK_MAX / Math.max(rect.width, rect.height));
  const maskRT = PIXI.RenderTexture.create({ width: Math.ceil(rect.width * s), height: Math.ceil(rect.height * s) });
  const maskSprite = root.addChild(new PIXI.Sprite(maskRT));
  maskSprite.position.set(rect.x, rect.y);
  maskSprite.scale.set(1 / s);
  content.mask = maskSprite;

  root.alpha = hatched ? Math.clamp(Number(cfg.gmHatchOpacity) || 0, 0, 1) : gm ? GM_VEIL_ALPHA : 1;
  canvas.interface.addChild(root);
  let outline = null;
  if (gm && cfg.gmOutline !== false) {
    outline = canvas.interface.addChild(new PIXI.Graphics());
    outline.eventMode = "none";
    outline.zIndex = -999;   // just above the veil, still under the other interface layers
  }
  veil = { root, maskRT, map, blur, hatched, cfg, scene, rect, s, outline, outlineZoom: null };
  renderMask();
  updateBlur();
}

/**
 * Cut the GM's hatching into the mask: black (clear) diagonal bands, as wide as the veiled
 * stripes between them, over the whole scene. World-sized, so they don't change with zoom.
 */
function drawHatchGaps(g, rect, pad, period) {
  const top = rect.y - pad, bottom = rect.bottom + pad;
  const left = rect.x - pad, right = rect.right + pad;
  const half = period / 2;
  // Bands between the lines x + y = c and x + y = c + half, every period.
  const first = Math.floor((left + top) / period) * period;
  g.beginFill(0x000000, 1);
  for (let c = first; c < right + bottom; c += period) {
    g.drawPolygon([c - top, top, c + half - top, top, c + half - bottom, bottom, c - bottom, bottom]);
  }
  g.endFill();
}

/**
 * Draw the veil's mask: the map regions not revealed to this client, minus the revealed ones
 * (they win where they overlap), feathered by a blur; then the IB notes this client sees, cut
 * out sharp. Outside map regions nothing is veiled. The veil is in the interface group, above
 * the primary group where notes are drawn, so without the cut-outs it would cover them.
 */
function renderMask() {
  if (!veil || veil.root.destroyed) return;
  const { scene, rect, s, cfg, maskRT } = veil;
  const holder = new PIXI.Container();
  const g = holder.addChild(new PIXI.Graphics());
  const feather = Math.max(0, cfg.feather ?? 0);
  const pad = feather * 3 + 16;
  g.beginFill(0x000000, 1).drawRect(rect.x - pad, rect.y - pad, rect.width + 2 * pad, rect.height + 2 * pad).endFill();
  const { revealed, veiled } = viewerRegions(scene);
  for (const region of veiled) drawRegionShape(g, region, 0xffffff);
  for (const region of revealed) drawRegionShape(g, region, 0x000000);
  if (feather > 0) g.filters = [new PIXI.BlurFilter(feather * s, 4), outwardFeather()];
  if (veil.hatched) drawHatchGaps(holder.addChild(new PIXI.Graphics()), rect, pad, clampHatchSize(cfg.gmHatchSize));
  const notes = holder.addChild(new PIXI.Graphics());
  for (const note of boardNotes()) {
    if (noteAboveVeil(note)) drawNoteShape(notes, note.document);
  }
  holder.scale.set(s);
  holder.position.set(-rect.x * s, -rect.y * s);
  canvas.app.renderer.render(holder, { renderTexture: maskRT, clear: true });
  holder.destroy({ children: true });
}

const renderMaskSoon = foundry.utils.debounce(renderMask, 60);

/**
 * Applied after the feather blur: a blur alone fades both ways from the border, so a veiled
 * region's rim would turn half see-through and show what's at its edge. Scaling the blurred
 * mask by 4 (clamped) keeps the veil solid wherever the blur left at least a quarter: inside
 * the region, its border, even its corners (a straight edge blurs to 1/2, a corner to 1/4),
 * so the fade happens only outside the veiled area.
 */
function outwardFeather() {
  const f = new PIXI.ColorMatrixFilter();
  f.matrix = [
    4, 0, 0, 0, 0,
    0, 4, 0, 0, 0,
    0, 0, 4, 0, 0,
    0, 0, 0, 1, 0,
  ];
  return f;
}

/**
 * Whether a note is cut out of the veil on this client: every note for the GM (hidden ones
 * are dimmed by their own alpha); for a player, and the GM viewing as players, only the notes
 * players see (not hidden, centre not veiled). Pin notes have no body (their pin is drawn
 * above the veil anyway).
 */
function noteAboveVeil(note) {
  const doc = note.document;
  if (doc.flags?.[MODULE_ID]?.type === "pin") return false;
  if (!game.user.isGM) return note.isVisible;
  if (!getGMView().asPlayer) return true;
  if (doc.hidden) return false;
  const { width = 0, height = 0 } = doc.shape ?? {};
  return !isVeiledForViewer({ x: doc.x + width / 2, y: doc.y + height / 2 });
}

/** Fill a note's rectangle, rotated about its centre, in black. */
function drawNoteShape(g, doc) {
  const { width = 0, height = 0 } = doc.shape ?? {};
  if (!(width > 0 && height > 0)) return;
  const cx = doc.x + width / 2, cy = doc.y + height / 2;
  const a = Math.toRadians(doc.rotation ?? 0), cos = Math.cos(a), sin = Math.sin(a);
  const points = [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([dx, dy]) => {
    const px = dx * width / 2, py = dy * height / 2;
    return [cx + px * cos - py * sin, cy + px * sin + py * cos];
  });
  g.beginFill(0x000000, 1).drawPolygon(points).endFill();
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
  if (!veil || veil.root.destroyed) return;
  if (veil.blur) veil.blur.blur = Math.min(MAX_BLUR, veil.cfg.blur * (canvas.stage?.scale.x ?? 1));
  drawOutline();
}

/**
 * The GM's region outlines (not "view as players"): every map region, veiled or revealed, in
 * its own colour at full strength, above the veil (outside its opacity). A constant width on
 * screen, so redrawn when the zoom changes.
 */
function drawOutline() {
  const g = veil?.outline;
  if (!g || g.destroyed) return;
  const zoom = canvas.stage?.scale.x || 1;
  if (veil.outlineZoom === zoom) return;
  veil.outlineZoom = zoom;
  const { revealed, veiled } = viewerRegions(veil.scene);
  g.clear();
  for (const region of [...revealed, ...veiled]) {
    g.lineStyle({ width: OUTLINE_PX / zoom, color: Number(region.color ?? 0x888888), alpha: OUTLINE_ALPHA, join: PIXI.LINE_JOIN.ROUND });
    for (const node of region.polygonTree) g.drawPolygon(node.polygon.points);
  }
  g.lineStyle(0);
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
  const regions = scene.regions.filter(r => onViewedLevel(r) && showsArt(r));   // this level's only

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

  const onSetting = setting => {
    if (setting.key === `${MODULE_ID}.sights`) redrawSoon();
  };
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

  // Notes are cut out of the veil: redraw its mask when one is added, moved, resized,
  // rotated, hidden/revealed or removed.
  const onNote = (doc, changes) => {
    if (!veil || doc.parent !== canvas.scene || !doc.flags?.[MODULE_ID]?.type) return;
    if (changes && !["x", "y", "shape", "rotation", "hidden"].some(k => k in changes)
      && !foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.type`)) return;
    renderMaskSoon();
  };
  Hooks.on("createDrawing", doc => onNote(doc));
  Hooks.on("updateDrawing", (doc, changes) => onNote(doc, changes));
  Hooks.on("deleteDrawing", doc => onNote(doc));
}
