import { MODULE_ID, LIST_STYLES } from "../config.js";
import { collaborativeUpdate } from "./socket-handler.js";

/**
 * List notes (type "list"): a centred title, then one item per line of `flags.text`,
 * each ticked off by clicking it on the board.
 *
 * Done state lives in `flags.done = {[key]: true|false}`, keyed by a hash of the item's
 * text (itemKey()), not by its position: adding, removing or reordering lines keeps
 * every item's state, and two users ticking two items at the same time each write
 * their own key (`flags.<id>.done.<key>`), so neither overwrites the other.
 */

export const DEFAULT_LIST_STYLE = "numbered";

/** The note's list style, falling back to numbered for unknown values. */
export function listStyleOf(flags) {
  return LIST_STYLES[flags?.listStyle] ? flags.listStyle : DEFAULT_LIST_STYLE;
}

/** A short, dot-free key for an item's text (djb2, base 36). */
export function itemKey(text) {
  let h = 5381;
  const s = String(text).trim().toLowerCase();
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `i${h.toString(36)}`;
}

/**
 * The note's items, in order: blank lines are skipped and don't take a number.
 * @returns {{text: string, key: string, number: number, done: boolean}[]}
 */
export function listItems(flags) {
  const done = flags?.done ?? {};
  return String(flags?.text ?? "")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map((text, i) => {
      const key = itemKey(text);
      return { text, key, number: i + 1, done: done[key] === true };
    });
}

/**
 * Done-state changes for a new list text: items no longer in the list are cleared,
 * so a line deleted and typed again later starts unticked.
 * @returns {object} update keys (`flags.<id>.done.<key>: false`)
 */
export function pruneDone(flags, newText) {
  const keep = new Set(listItems({ text: newText }).map(i => i.key));
  const update = {};
  for (const [key, value] of Object.entries(flags?.done ?? {})) {
    if (value && !keep.has(key)) update[`flags.${MODULE_ID}.done.${key}`] = false;
  }
  return update;
}

/** Ticks an item off, or back on, for everyone. */
export function toggleListItem(drawingDoc, key) {
  const done = drawingDoc.flags[MODULE_ID]?.done?.[key] === true;
  return collaborativeUpdate(drawingDoc.id, { [`flags.${MODULE_ID}.done.${key}`]: !done }, drawingDoc.parent?.id);
}
