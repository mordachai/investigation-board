/**
 * The module's own tooltips: `data-ib-tip="…"` (HTML allowed, cleaned) instead of core's
 * `data-tooltip`. Core shows a tooltip after 0.5s, then jumps straight to the next element
 * hovered, and opens it below, over the row being edited. These wait longer every time,
 * open above the element (below only near the top of the screen), and go away on any click,
 * key or wheel. Shown with Foundry's own tooltip element, so they look the same.
 */

const DELAY_MS = 900;
const ROOM_ABOVE_PX = 70;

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

function show(el) {
  timer = null;
  if (pending !== el || !el.isConnected || !el.dataset.ibTip) return;
  const top = el.getBoundingClientRect().top;
  game.tooltip.activate(el, { html: el.dataset.ibTip, direction: top < ROOM_ABOVE_PX ? "DOWN" : "UP" });
  shown = el;
  pending = null;
}

export function registerTips() {
  document.addEventListener("pointerover", event => {
    const el = event.target.closest?.("[data-ib-tip]");
    if (!el || el === pending || el === shown) return;
    hide();
    pending = el;
    timer = setTimeout(() => show(el), DELAY_MS);
  }, { capture: true, passive: true });

  document.addEventListener("pointerout", event => {
    const el = event.target.closest?.("[data-ib-tip]");
    if (!el || el.contains(event.relatedTarget)) return;
    if (el === pending || el === shown) hide();
  }, { capture: true, passive: true });

  for (const type of ["pointerdown", "keydown", "wheel"]) {
    document.addEventListener(type, hide, { capture: true, passive: true });
  }
}

