/**
 * The module's own tooltips: `data-ib-tip="…"` (HTML allowed, cleaned) instead of core's
 * `data-tooltip`. Core shows a tooltip after 0.5s, then jumps straight to the next element
 * hovered, and opens it below, over the row being edited. These wait longer every time,
 * open above the element (below only near the top of the screen), and go away on any click,
 * key or wheel. Shown with Foundry's own tooltip element, so they look the same.
 *
 * `data-ib-tip-image="src"` makes it a picture preview: the image (or looping muted video) in
 * a 300px box inside the dark balloon, with the element's `data-ib-tip` as its caption.
 */

const DELAY_MS = 900;
const ROOM_ABOVE_PX = 70;
const ROOM_ABOVE_PICTURE_PX = 360;
const TIPPED = "[data-ib-tip], [data-ib-tip-image]";

let pending = null;
let shown = null;
let timer = null;

function hide() {
  clearTimeout(timer);
  timer = null;
  pending = null;
  if (shown && game.tooltip?.element === shown) game.tooltip.deactivate();
  shown = null;
}

/** The preview's content: a fixed-size box, so the balloon is placed right before the image loads. */
function picture(src, caption) {
  const fig = document.createElement("figure");
  const video = foundry.helpers.media.VideoHelper.hasVideoExtension(src);
  const media = document.createElement(video ? "video" : "img");
  if (video) Object.assign(media, { autoplay: true, muted: true, loop: true, playsInline: true });
  media.src = src;
  fig.append(media);
  if (caption) {
    const cap = document.createElement("figcaption");
    cap.innerHTML = foundry.utils.cleanHTML(caption);
    fig.append(cap);
  }
  return fig;
}

function show(el) {
  timer = null;
  const { ibTip: tip, ibTipImage: src } = el.dataset;
  if (pending !== el || !el.isConnected || !(tip || src)) return;
  const top = el.getBoundingClientRect().top;
  const direction = top < (src ? ROOM_ABOVE_PICTURE_PX : ROOM_ABOVE_PX) ? "DOWN" : "UP";
  if (src) game.tooltip.activate(el, { html: picture(src, tip), cssClass: "ib-tip-picture", direction });
  else game.tooltip.activate(el, { html: tip, direction });
  shown = el;
  pending = null;
}

export function registerTips() {
  document.addEventListener("pointerover", event => {
    const el = event.target.closest?.(TIPPED);
    if (!el || el === pending || el === shown) return;
    hide();
    pending = el;
    timer = setTimeout(() => show(el), DELAY_MS);
  }, { capture: true, passive: true });

  document.addEventListener("pointerout", event => {
    const el = event.target.closest?.(TIPPED);
    if (!el || el.contains(event.relatedTarget)) return;
    if (el === pending || el === shown) hide();
  }, { capture: true, passive: true });

  for (const type of ["pointerdown", "keydown", "wheel"]) {
    document.addEventListener(type, hide, { capture: true, passive: true });
  }
}

