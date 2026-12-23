import { MODULE_ID, LIST_STYLES } from "../config.js";
import { collaborativeUpdate } from "./socket-handler.js";
import { plainText } from "./circled-words.js";

/**
 * List notes (type "list"): a centred title, then one item per line of `flags.text`,
 * each ticked off by clicking it on the board.
 *
 * Done state lives in `flags.done = {[key]: true|false}`, keyed by a hash of the item's
 * text (itemKey()), not by its position: adding, removing or reordering lines keeps
 * every item's state, and two users ticking two items at the same time each write
 * their own key (`flags.<id>.done.<key>`), so neither overwrites the other.
 *
 * Hidden items: a line starting with `[hidden]` is hidden from players; `[date]` (timeline
 * style) shows players only the event's date, its text blacked out. The marker is part of
 * the line, so rewording a hidden line keeps it hidden; the item key is computed without
 * it, so hiding or revealing an item keeps its tick. Players never get hidden lines in the
 * edit dialog (playerListText()), and their save puts them back (mergeHiddenLines()).
 * Like every flag, the text is readable from the console: hidden on screen, not secret.
 *
 * Timeline style: each line is `date | event`. The board and the previewer sort the events
 * by date (dateSortKey()); the text stays as written.
 */

export const DEFAULT_LIST_STYLE = "numbered";

/** Visibility markers at the start of a line. */
const MARKER_RE = /^\[(hidden|date)\]\s*/i;
const MARKERS = { hidden: "[hidden] ", date: "[date] ", shown: "" };

/** The note's list style, falling back to numbered for unknown values. */
export function listStyleOf(flags) {
  return LIST_STYLES[flags?.listStyle] ? flags.listStyle : DEFAULT_LIST_STYLE;
}

/** A short, dot-free key for an item's text (djb2, base 36). Circling a word keeps it. */
export function itemKey(text) {
  let h = 5381;
  const s = plainText(text).trim().toLowerCase();
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `i${h.toString(36)}`;
}

/**
 * One line of a list: its visibility marker, the line without it (`body`, what the key
 * is made from) and, split at the first `|`, its date and text (timeline style).
 * @returns {{vis: "shown"|"hidden"|"date", body: string, key: string, date: string, text: string, dated: boolean}}
 */
export function parseListLine(line) {
  const raw = String(line ?? "").trim();
  const m = raw.match(MARKER_RE);
  const vis = m ? m[1].toLowerCase() : "shown";
  const body = m ? raw.slice(m[0].length).trim() : raw;
  const bar = body.indexOf("|");
  const dated = bar >= 0;
  return {
    vis, body, key: itemKey(body), dated,
    date: dated ? body.slice(0, bar).trim() : "",
    text: dated ? body.slice(bar + 1).trim() : body,
  };
}

/** Every non-blank line of a list text, parsed, in written order. */
function parseLines(text) {
  return String(text ?? "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(parseListLine);
}

/* -------------------------------------------- */
/*  Timeline dates                               */
/* -------------------------------------------- */

const EN_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const TIME_WORDS = {
  dawn: 360, sunrise: 360, morning: 540, noon: 720, midday: 720, afternoon: 900,
  dusk: 1110, sunset: 1110, evening: 1140, night: 1320, midnight: 1439,
};

let monthNames = null;
/**
 * Month name → ordinal: English names and abbreviations, plus the world calendar's own
 * months (localized), so fantasy calendars sort too. Built once, on first use.
 */
function monthLookup() {
  if (monthNames) return monthNames;
  const map = new Map();
  EN_MONTHS.forEach((abbr, i) => map.set(abbr, i + 1));
  const full = ["january", "february", "march", "april", "may", "june", "july", "august",
    "september", "october", "november", "december"];
  full.forEach((name, i) => map.set(name, i + 1));
  map.set("sept", 9);
  try {
    const months = game.time?.calendar?.months?.values ?? [];
    months.forEach((month, i) => {
      const ordinal = month.ordinal ?? i + 1;
      for (const label of [month.name, month.abbreviation]) {
        if (label) map.set(game.i18n.localize(label).toLowerCase().replace(/\.$/, ""), ordinal);
      }
    });
    if (months.length) monthNames = map;   // calendar not ready yet: try again next time
  } catch (err) { /* no calendar: English only */ }
  return map;
}

/**
 * Whether this computer's system date format puts the day first (22/11/2000) rather than
 * the month (11/22/2000). Used once, to pick the world's timeline date order for the GM.
 */
export function systemDayFirst() {
  try {
    const parts = new Intl.DateTimeFormat().formatToParts(new Date(2000, 10, 22));
    return parts.findIndex(p => p.type === "day") < parts.findIndex(p => p.type === "month");
  } catch (err) { return false; }
}

/**
 * Whether timelines read 05/10/1925 as 5 October: the world setting `timelineDateOrder`
 * (the same on every client), or this computer's format until a GM has loaded the world.
 */
function dateDayFirst() {
  try {
    if (game.settings.get(MODULE_ID, "timelineDateOrderSet")) {
      return game.settings.get(MODULE_ID, "timelineDateOrder") === "dmy";
    }
  } catch (err) { /* settings not registered yet */ }
  return systemDayFirst();
}

/**
 * A sortable key for a timeline date, or null when there is nothing to sort by.
 * Real dates (`1925-10-14`, `14 Oct 1925`, `10/14/1925`) give [year, month, day, minutes];
 * an all-number date is read day or month first by the world setting (unless a part is
 * over 12, which settles it);
 * anything else gives its numbers in order, then the time (`Day 3, 22:00` → [3, 1320]).
 * Times: `23:40`, `11:40 pm`, `11pm`, or words like night, noon, dawn.
 * @param {string} date
 * @returns {number[]|null}
 */
export function dateSortKey(date) {
  let s = ` ${String(date ?? "").toLowerCase()} `;
  if (!s.trim()) return null;

  // Time of day (removed from the string so its numbers don't count as a date)
  let time = null;
  s = s.replace(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(a\.?m\.?|p\.?m\.?)?/, (_, h, m, ap) => {
    time = to24(Number(h), ap) * 60 + Number(m);
    return " ";
  });
  if (time === null) {
    s = s.replace(/(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/, (_, h, ap) => {
      time = to24(Number(h), ap) * 60;
      return " ";
    });
  }
  if (time === null) {
    for (const [word, minutes] of Object.entries(TIME_WORDS)) {
      if (new RegExp(`\\b${word}\\b`).test(s)) { time = minutes; break; }
    }
  }
  const t = time ?? -1;

  // Numeric dates: 1925-10-14, 14/10/1925, 10.14.25
  const num = s.match(/(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})/);
  if (num) {
    const [a, b, c] = num.slice(1).map(Number);
    if (num[1].length >= 3) return [a, b, c, t];
    const df = a > 12 ? true : b > 12 ? false : dateDayFirst();
    return df ? [c, b, a, t] : [c, a, b, t];
  }

  // A month name: the long number (or one over 31) is the year, the other the day
  const words = s.match(/[\p{L}]+/gu) ?? [];
  const months = monthLookup();
  const month = words.map(w => months.get(w)).find(Boolean);
  const numbers = (s.match(/\d+/g) ?? []).map(n => ({ n: Number(n), long: n.length >= 3 }));
  if (month) {
    const year = numbers.find(x => x.long || x.n > 31);
    const day = numbers.find(x => x !== year);
    return [year?.n ?? 0, month, day?.n ?? 0, t];
  }

  // Anything else: its numbers in order, then the time
  if (!numbers.length && time === null) return null;
  return [...numbers.map(x => x.n), t];
}

function to24(h, ampm) {
  if (!ampm) return h;
  const pm = ampm.startsWith("p");
  if (h === 12) return pm ? 12 : 0;
  return pm ? h + 12 : h;
}

function compareKeys(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? -Infinity) - (b[i] ?? -Infinity);
    if (d) return d;
  }
  return 0;
}

/**
 * Timeline order: events with a readable date sorted by it (ties in written order); an
 * event whose date can't be read stays right after the event written before it; lines
 * without a `|` go at the end, in written order.
 */
function timelineOrder(lines) {
  const dated = lines.filter(l => l.dated);
  const undated = lines.filter(l => !l.dated);
  const keyed = [];
  const followers = new Map();   // dated line → unreadable lines written right after it
  let prev = null;
  for (const line of dated) {
    const key = dateSortKey(line.date);
    if (key) keyed.push({ line, key });
    else {
      if (!followers.has(prev)) followers.set(prev, []);
      followers.get(prev).push(line);
    }
    prev = line;
  }
  keyed.sort((a, b) => compareKeys(a.key, b.key));
  const out = [];
  const emit = (line) => {
    if (line) out.push(line);
    for (const f of followers.get(line) ?? []) emit(f);
  };
  emit(null);
  for (const { line } of keyed) emit(line);
  return [...out, ...undated];
}

/* -------------------------------------------- */
/*  Items as a viewer sees them                  */
/* -------------------------------------------- */

/**
 * The note's items, in display order, as this client sees them. Blank lines are skipped.
 * Players don't get hidden items (nor `[date]` items outside the timeline style); a
 * `[date]` timeline item reaches them with its text emptied (`redacted`, `redactLen` =
 * the hidden text's length, to size the black bar). The GM gets every item with its
 * `vis`. Numbers count only what players see; the GM's hidden items have none.
 * @param {object} flags
 * @param {{gm?: boolean}} [options]
 * @returns {{text: string, date: string, dated: boolean, key: string, vis: string, number: number|null, done: boolean, redacted: boolean, redactLen: number}[]}
 */
export function listItems(flags, { gm = !!game.user?.isGM } = {}) {
  const done = flags?.done ?? {};
  const timeline = listStyleOf(flags) === "timeline";
  let lines = parseLines(flags?.text);
  if (timeline) lines = timelineOrder(lines);
  const items = [];
  let number = 0;
  for (const line of lines) {
    // What players get: shown, a date-only timeline event, or nothing
    const playerSees = line.vis === "shown" || (timeline && line.vis === "date");
    if (!gm && !playerSees) continue;
    const redacted = !gm && line.vis === "date";
    items.push({
      text: redacted ? "" : (timeline ? line.text : line.body),
      date: timeline ? line.date : "",
      dated: timeline && line.dated,
      key: line.key,
      vis: line.vis,
      number: playerSees ? ++number : null,
      done: done[line.key] === true,
      redacted,
      redactLen: redacted ? line.text.length : 0,
    });
  }
  return items;
}

/**
 * Done-state changes for a new list text: items no longer in the list are cleared,
 * so a line deleted and typed again later starts unticked.
 * @returns {object} update keys (`flags.<id>.done.<key>: false`)
 */
export function pruneDone(flags, newText) {
  const keep = new Set(parseLines(newText).map(l => l.key));
  const update = {};
  for (const [key, value] of Object.entries(flags?.done ?? {})) {
    if (value && !keep.has(key)) update[`flags.${MODULE_ID}.done.${key}`] = false;
  }
  return update;
}

/* -------------------------------------------- */
/*  Players' edit dialog                         */
/* -------------------------------------------- */

/** The list text a player may edit: the shown lines only (blank lines kept). */
export function playerListText(text) {
  return String(text ?? "").split(/\r?\n/)
    .filter(line => !line.trim() || parseListLine(line).vis === "shown")
    .join("\n");
}

/**
 * A player's edited text with the lines they couldn't see put back: each hidden or
 * date-only line goes back right after the shown line it followed (or at the top). If
 * that line was reworded or deleted, after the line now in its place (same count of
 * shown lines before it), else at the end. Markers a player types are dropped.
 * @param {string} liveText   The note's current text (read at save time)
 * @param {string} playerText The text from the player's dialog
 */
export function mergeHiddenLines(liveText, playerText) {
  // Hidden lines grouped by the shown line before them: its key and its position
  const groups = [];
  let anchor = { key: null, index: 0 };
  let shownCount = 0;
  for (const raw of String(liveText ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const p = parseListLine(line);
    if (p.vis === "shown") { anchor = { key: p.key, index: ++shownCount }; continue; }
    let group = groups.at(-1);
    if (group?.anchor !== anchor) groups.push(group = { anchor, lines: [] });
    group.lines.push(line);
  }

  const playerLines = String(playerText ?? "").split(/\r?\n/).map(raw => raw.replace(MARKER_RE, ""));
  const playerKeys = new Set(playerLines.filter(l => l.trim()).map(l => itemKey(l.trim())));
  // Anchored by key when that line is still there, else by position
  const byKey = new Map(), byIndex = new Map();
  for (const g of groups) {
    const map = (g.anchor.key && playerKeys.has(g.anchor.key)) ? byKey : byIndex;
    const id = map === byKey ? g.anchor.key : g.anchor.index;
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(...g.lines);
  }
  const take = (map, id) => {
    const lines = map.get(id) ?? [];
    map.delete(id);
    return lines;
  };

  const out = [...take(byIndex, 0)];
  let index = 0;
  for (const line of playerLines) {
    out.push(line);
    if (!line.trim()) continue;
    index++;
    out.push(...take(byKey, itemKey(line.trim())), ...take(byIndex, index));
  }
  for (const rest of [...byKey.values(), ...byIndex.values()]) out.push(...rest);
  return out.join("\n");
}

/* -------------------------------------------- */
/*  Writes                                       */
/* -------------------------------------------- */

/** Ticks an item off, or back on, for everyone. */
export function toggleListItem(drawingDoc, key) {
  const done = drawingDoc.flags[MODULE_ID]?.done?.[key] === true;
  return collaborativeUpdate(drawingDoc.id, { [`flags.${MODULE_ID}.done.${key}`]: !done }, drawingDoc.parent?.id);
}

/**
 * Sets an item's visibility (GM): rewrites the marker of every line with that key.
 * @param {"shown"|"hidden"|"date"} vis
 */
export function setListItemVisibility(drawingDoc, key, vis) {
  if (!game.user.isGM || !MARKERS.hasOwnProperty(vis)) return;
  const text = String(drawingDoc.flags[MODULE_ID]?.text ?? "");
  let changed = false;
  const next = text.split(/\r?\n/).map(raw => {
    if (!raw.trim()) return raw;
    const p = parseListLine(raw);
    if (p.key !== key || p.vis === vis) return raw;
    changed = true;
    return `${MARKERS[vis]}${p.body}`;
  }).join("\n");
  if (!changed) return;
  return collaborativeUpdate(drawingDoc.id, { [`flags.${MODULE_ID}.text`]: next }, drawingDoc.parent?.id);
}

/**
 * The visibility a click on the GM's eye button moves an item to:
 * shown → hidden → date only (timeline) → shown.
 */
export function nextListVisibility(vis, style) {
  if (vis === "shown") return "hidden";
  if (vis === "hidden" && style === "timeline") return "date";
  return "shown";
}

/**
 * Adds an item at the end of the note's current text (re-read now, so an item someone
 * else just added isn't lost). Timeline items are `date | text`. Only the GM can add one
 * hidden or date-only.
 * @param {{text: string, date?: string, vis?: "shown"|"hidden"|"date"}} item
 */
export function addListItem(drawingDoc, { text, date = "", vis = "shown" }) {
  const flags = drawingDoc.flags[MODULE_ID] ?? {};
  const clean = s => String(s ?? "").replace(/[\r\n]+/g, " ").trim();
  const body = listStyleOf(flags) === "timeline" ? `${clean(date)} | ${clean(text)}` : clean(text);
  if (!clean(text)) return;
  const marker = game.user.isGM ? (MARKERS[vis] ?? "") : "";
  const current = String(flags.text ?? "").replace(/\s+$/, "");
  const next = `${current ? `${current}\n` : ""}${marker}${body}`;
  return collaborativeUpdate(drawingDoc.id, { [`flags.${MODULE_ID}.text`]: next }, drawingDoc.parent?.id);
}

/**
 * The current world date and time from the game calendar, written so the timeline can
 * sort it: `14 Oct 1925, 23:40` (the calendar's own month names), or `Year 3, day 12,
 * 23:40` for a calendar without months.
 */
export function gameTimeLabel() {
  try {
    const c = game.time.components;
    const pad = n => String(n).padStart(2, "0");
    const clock = `${pad(c.hour)}:${pad(c.minute)}`;
    const month = game.time.calendar?.months?.values?.[c.month];
    if (month) {
      const name = game.i18n.localize(month.abbreviation || month.name);
      return `${c.dayOfMonth + 1} ${name} ${c.year}, ${clock}`;
    }
    return `Year ${c.year}, day ${c.day + 1}, ${clock}`;
  } catch (err) {
    return "";
  }
}
