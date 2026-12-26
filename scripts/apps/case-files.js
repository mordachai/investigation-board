import { createNoteFromEntry } from "../utils/creation-utils.js";
import {
  KIND_ICONS, getEntries, getEntry, getGroups, collectNotes,
  addDocuments, updateEntry, removeEntry, moveEntry, setRevealed, markerInfo, cycleDiscovery,
  canShowEntry, showEntryToPlayers, resetDiscovery,
  panToEntry, openEntrySource,
  exportCaseFiles, importCaseFiles,
  createGroup, updateGroup, removeGroup,
} from "../utils/case-files.js";
import {
  MAPS_ACTIONS, prepareMapsContext, onMapsChange, onMapsInput, onMapsDragStart, onMapsDrop, mapsDropTarget, ALT_ICON,
} from "./case-maps.js";
import {
  REALITIES_ACTIONS, prepareRealitiesContext, onRealitiesChange, onRealitiesDrop, realitiesDropTarget,
} from "./case-realities.js";
import { makeClueMacros } from "../utils/clue-macros.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const TextEditor = () => foundry.applications.ux.TextEditor.implementation;

/** Drag payload type for a Case Files row (to the canvas or to another group). */
export const CASE_ENTRY_DRAG = "IBCaseEntry";

const DROPPABLE = ["Actor", "Item", "Scene", "JournalEntry", "JournalEntryPage", "Folder", "PlaylistSound"];

/**
 * Row order inside each group. Groups themselves always stay (in the GM's order);
 * only "manual" lets rows be dragged into place — the others are computed.
 */
const SORT_MODES = [
  { id: "manual", icon: "fa-grip-lines", tooltip: "GM order (drag to reorder)" },
  { id: "kind", icon: "fa-shapes", tooltip: "By type, then A–Z" },
  { id: "alpha", icon: "fa-arrow-down-a-z", tooltip: "Alphabetical" },
];

const KIND_ORDER = ["actor", "item", "scene", "image", "text", "audio", "video"];

const byLabel = (a, b) => (a.label ?? "").localeCompare(b.label ?? "", game.i18n.lang, { sensitivity: "base", numeric: true });
const byKind = (a, b) => (KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)) || byLabel(a, b);
const SORTERS = { kind: byKind, alpha: byLabel };

const TABS = [
  { id: "clues", firstLine: "Clue", secondLine: "Reveals", icon: "fa-box-archive" },
  { id: "maps", firstLine: "Scene", secondLine: "Regions", icon: "fa-map" },   // id stays "maps" (API, macros)
  { id: "realities", firstLine: "Alternate", secondLine: "Scenes", icon: ALT_ICON },
];

/**
 * Case Files — GM-only organizer, in three tabs.
 * Clue Reveals: drop documents in, sort them into groups, keep GM comments, flip "revealed" to
 * show/hide their notes on the board, and drag a row onto the canvas to make a note.
 * Scene Regions (id "maps"): revelation maps — veil a scene and reveal it region by region (apps/case-maps.js).
 * Alternate Scenes: other maps of those scenes that only their seers see
 * (apps/case-realities.js).
 */
export class CaseFiles extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "ib-case-files",
    tag: "div",
    classes: ["ib-app", "ib-case-files-app"],
    window: {
      title: "Case Files",
      icon: "fa-solid fa-box-archive",
      resizable: true,
      minimizable: true,
    },
    position: { width: 460, height: 560 },
    actions: {
      addGroup: CaseFiles.#onAddGroup,
      removeGroup: CaseFiles.#onRemoveGroup,
      toggleCollapse: CaseFiles.#onToggleCollapse,
      toggleComment: CaseFiles.#onToggleComment,
      placeEntry: CaseFiles.#onPlaceEntry,
      openSource: CaseFiles.#onOpenSource,
      removeEntry: CaseFiles.#onRemoveEntry,
      panTo: CaseFiles.#onPanTo,
      cycleDiscovery: CaseFiles.#onCycleDiscovery,
      toggleGroupDiscovery: CaseFiles.#onToggleGroupDiscovery,
      resetGroup: CaseFiles.#onResetGroup,
      resetAll: () => resetDiscovery(),
      showToPlayers: CaseFiles.#onShowToPlayers,
      exportFiles: () => exportCaseFiles(),
      makeMacros: () => makeClueMacros(),
      makeGroupMacros: CaseFiles.#onMakeGroupMacros,
      importFiles: CaseFiles.#onImport,
      setSort: CaseFiles.#onSetSort,
      toggleUndiscovered: CaseFiles.#onToggleUndiscovered,
      setTab: CaseFiles.#onSetTab,
      ...MAPS_ACTIONS,
      ...REALITIES_ACTIONS,
    },
  };

  static PARTS = {
    content: {
      template: "modules/investigation-board/templates/case-files.html",
      templates: [   // tab partials
        "modules/investigation-board/templates/case-maps.html",
        "modules/investigation-board/templates/case-realities.html",
      ],
      scrollable: [".ib-case-body"],
    },
  };

  /**
   * Open (or focus) the singleton window. GM / Assistant GM only.
   * @param {{tab?: "clues"|"scenes"|"maps"|"realities"}} [options] - the tab to show (default: the
   *   last one used); "scenes" and "maps" are the same tab
   */
  static open({ tab } = {}) {
    if (!game.user.isGM) return;
    if (tab === "scenes") tab = "maps";
    if (tab && TABS.some(t => t.id === tab)) CaseFiles.#lastTab = tab;
    const existing = foundry.applications.instances.get(CaseFiles.DEFAULT_OPTIONS.id);
    if (existing) {
      existing.#tab = CaseFiles.#lastTab;
      return existing.render({ force: true });
    }
    return new CaseFiles().render({ force: true });
  }

  /** Comment boxes opened by the GM that are still empty. */
  #openComments = new Set();
  /** Whether "Ungrouped" is collapsed — not a real group, so local to this window. */
  #ungroupedCollapsed = false;
  #filter = "";
  /** Clues tab: only list what players haven't fully discovered. */
  #undiscoveredOnly = false;
  #focusAfterRender = null;

  /** The open tab ("clues" | "maps" | "realities"); the last one used is reopened. */
  static #lastTab = "clues";
  #tab = CaseFiles.#lastTab;
  get tab() { return this.#tab; }

  /** Switch to a tab (and render, even if it's already open). */
  showTab(tab) {
    if (TABS.some(t => t.id === tab)) this.#tab = CaseFiles.#lastTab = tab;
    return this.render();
  }

  /** Scene Regions tab UI state, local to this window: collapsed scenes, open veil panels and region lists. */
  _mapsState = { collapsed: new Set(), veilOpen: new Set(), listOpen: new Set() };
  /** Alternate Scenes tab UI state, local to this window: folded reality cards. */
  _realitiesState = { collapsed: new Set() };

  /** Focus a field (by data-focus-key) after the next render, and render. */
  _focusAfterRender(focus) {
    this.#focusAfterRender = focus;
    this.render();
  }

  /* -------------------------------------------- */

  async _prepareContext() {
    const tabs = TABS.map(t => ({ ...t, active: t.id === this.#tab }));
    if (this.#tab === "maps") {
      return { tabs, mapsTab: true, maps: { ...prepareMapsContext(this._mapsState), filter: this.#filter } };
    }
    if (this.#tab === "realities") {
      return { tabs, realitiesTab: true, realities: { ...prepareRealitiesContext(this._realitiesState), filter: this.#filter } };
    }
    const entries = getEntries();
    const notes = collectNotes(entries);
    const mode = CaseFiles.#sortMode();
    const order = list => (SORTERS[mode] ? [...list].sort(SORTERS[mode]) : list);
    const view = e => {
      // Bare media files have no source document, so they can't go missing this way.
      const missing = !!e.sourceUuid && !fromUuidSync(e.sourceUuid, { strict: false });
      return {
        ...e,
        icon: KIND_ICONS[e.kind] ?? "fa-file",
        noteCount: notes.get(e.id)?.length ?? 0,
        partial: e.kind === "actor" && e.revealed && !!e.unnamed,
        marker: markerInfo(e),
        canShow: canShowEntry(e) && !missing,
        missing,
        showComment: !!e.comment || this.#openComments.has(e.id),
        search: `${e.label} ${e.comment ?? ""}`.toLowerCase(),
      };
    };
    const section = (group, list) => ({
      ...group,
      entries: order(list).map(view),
      count: list.length,
      revealedCount: list.filter(e => e.revealed).length,
      allRevealed: list.length > 0 && list.every(e => e.revealed),
      showComment: !!group.comment || this.#openComments.has(`group:${group.id}`),
    });

    const groups = getGroups().map(g => section(g, entries.filter(e => e.groupId === g.id)));
    const loose = entries.filter(e => !e.groupId || !groups.some(g => g.id === e.groupId));
    const sections = [];
    if (loose.length) {
      sections.push({
        ...section({ id: "", name: "Ungrouped", comment: "" }, loose),
        ungrouped: true,
        collapsed: this.#ungroupedCollapsed,
      });
    }
    sections.push(...groups);

    return {
      tabs,
      sections,
      sorts: SORT_MODES.map(m => ({ ...m, active: m.id === mode })),
      empty: entries.length === 0 && groups.length === 0,
      anyRevealed: entries.some(e => e.revealed),
      filter: this.#filter,
      undiscoveredOnly: this.#undiscoveredOnly,
    };
  }

  static #sortMode() {
    const m = game.settings.get("investigation-board", "caseFilesView");
    return SORT_MODES.some(v => v.id === m) ? m : "manual";
  }

  /* -------------------------------------------- */

  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    const el = this.element;
    el.addEventListener("change", this.#onChange.bind(this));
    el.addEventListener("input", this.#onInput.bind(this));
    el.addEventListener("keydown", this.#onKeyDown.bind(this));
    el.addEventListener("focusout", this.#onFocusOut.bind(this));
    el.addEventListener("dragstart", this.#onDragStart.bind(this));
    el.addEventListener("dragover", this.#onDragOver.bind(this));
    el.addEventListener("dragleave", this.#onDragLeave.bind(this));
    el.addEventListener("drop", this.#onDrop.bind(this));
  }

  /** Remember what the GM was typing in, so a re-render (from any GM's edit) doesn't eat it. */
  async _preRender(context, options) {
    await super._preRender(context, options);
    const active = document.activeElement;
    if (!this.#focusAfterRender && active?.dataset?.focusKey && this.element?.contains(active)) {
      this.#focusAfterRender = {
        key: active.dataset.focusKey,
        value: active.value,
        start: active.selectionStart,
        end: active.selectionEnd,
      };
    }
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.#applyFilter();
    const f = this.#focusAfterRender;
    this.#focusAfterRender = null;
    if (!f) return;
    const field = this.element.querySelector(`[data-focus-key="${CSS.escape(f.key)}"]`);
    if (!field) return;
    if (f.value !== undefined) field.value = f.value;
    field.focus();
    if (f.select) field.select();
    else if (f.start != null) field.setSelectionRange?.(f.start, f.end);
  }

  /* -------------------------------------------- */
  /*  Fields                                      */
  /* -------------------------------------------- */

  #onInput(event) {
    const t = event.target;
    if (this.#tab === "maps" && onMapsInput(t)) return;
    if (t.matches(".ib-case-filter")) {
      this.#filter = t.value;
      this.#applyFilter();
    } else if (t.tagName === "TEXTAREA") {
      this.#autosize(t);
    }
  }

  #onKeyDown(event) {
    // Enter commits a name field; Escape reverts it.
    const t = event.target;
    if (t.tagName !== "INPUT" || (t.type !== "text" && t.type !== "number")) return;
    if (event.key === "Enter") { event.preventDefault(); t.blur(); }
    else if (event.key === "Escape") { event.preventDefault(); t.value = t.defaultValue; t.blur(); }
  }

  /** An opened comment box left empty closes again (after any click in flight lands). */
  #onFocusOut(event) {
    const t = event.target;
    if (t.tagName !== "TEXTAREA" || t.value.trim()) return;
    const entryId = t.closest("[data-entry-id]")?.dataset.entryId;
    const key = entryId ?? `group:${t.closest("[data-group-id]")?.dataset.groupId}`;
    if (!this.#openComments.has(key)) return;
    setTimeout(() => {
      if (document.activeElement === t || !this.#openComments.delete(key)) return;
      this.render();
    }, 200);
  }

  async #onChange(event) {
    const t = event.target;
    if (this.#tab === "maps" && onMapsChange(t)) return;
    if (this.#tab === "realities" && onRealitiesChange(t)) return;
    const entryId = t.closest("[data-entry-id]")?.dataset.entryId;
    const groupId = t.closest("[data-group-id]")?.dataset.groupId;
    switch (t.name) {
      case "label": return updateEntry(entryId, { label: t.value });
      case "comment":
        if (!t.value.trim()) this.#openComments.delete(entryId);
        return updateEntry(entryId, { comment: t.value.trim() ? t.value : "" });
      case "groupName": return updateGroup(groupId, { name: t.value });
      case "groupComment":
        if (!t.value.trim()) this.#openComments.delete(`group:${groupId}`);
        return updateGroup(groupId, { comment: t.value.trim() ? t.value : "" });
    }
  }

  #isKnownGroup(id) {
    return !!id && getGroups().some(g => g.id === id);
  }

  #applyFilter() {
    const q = this.#filter.trim().toLowerCase();
    const only = this.#undiscoveredOnly && this.#tab === "clues";
    for (const row of this.element.querySelectorAll(".ib-case-entry")) {
      const discovered = row.classList.contains("is-revealed") && !row.classList.contains("is-partial");
      row.hidden = (!!q && !row.dataset.search.includes(q)) || (only && discovered);
    }
    // Alternate Scenes cards: a card whose name matches shows every scene, else only matching scenes.
    for (const card of this.element.querySelectorAll(".ib-sight[data-search]")) {
      const own = !q || card.dataset.search.includes(q);
      let any = false;
      for (const row of card.querySelectorAll(".ib-reality-scene")) {
        row.hidden = !own && !row.dataset.search.includes(q);
        any ||= !row.hidden;
      }
      card.hidden = !own && !any;
    }
    // Scene Regions tab level headings: hidden while the filter hides every region row under them.
    for (const head of this.element.querySelectorAll(".ib-case-entries > .ib-map-level-head")) {
      let row = head.nextElementSibling, any = false;
      for (; row && !row.classList.contains("ib-map-level-head"); row = row.nextElementSibling) any ||= !row.hidden;
      head.hidden = !any;
    }
    for (const sec of this.element.querySelectorAll(".ib-case-group")) {
      const name = sec.querySelector(".ib-case-group-name")?.value ?? sec.dataset.search ?? "";
      const anyRow = sec.querySelector(".ib-case-entry:not([hidden])");
      // An empty group stays in the "not discovered" list: it's where new clues get dropped
      const keep = q ? name.toLowerCase().includes(q) : !only || !sec.querySelector(".ib-case-entry");
      sec.classList.toggle("is-filtered-out", !anyRow && !keep);
    }
    const allDone = this.element.querySelector(".ib-case-all-done");
    if (allDone) allDone.hidden = !only || !!q || !this.element.querySelector(".ib-case-entry")
      || !!this.element.querySelector(".ib-case-entry:not([hidden])");
    this.element.querySelectorAll("textarea").forEach(t => this.#autosize(t));
  }

  #autosize(t) {
    t.style.height = "auto";
    t.style.height = `${t.scrollHeight + 2}px`;
  }

  /* -------------------------------------------- */
  /*  Drag & drop                                 */
  /* -------------------------------------------- */

  #onDragStart(event) {
    if (this.#tab === "maps") return void onMapsDragStart(event);
    if (this.#tab === "realities") return;
    const handle = event.target.closest?.(".ib-case-thumb");
    const entryId = handle?.closest("[data-entry-id]")?.dataset.entryId;
    if (!entryId) return;
    event.dataTransfer.setData("text/plain", JSON.stringify({ type: CASE_ENTRY_DRAG, entryId }));
    event.dataTransfer.effectAllowed = "copyMove";
  }

  #dropTarget(event) {
    if (this.#tab === "maps") return mapsDropTarget(event);
    if (this.#tab === "realities") return realitiesDropTarget(event);
    return event.target.closest?.(".ib-case-entry, .ib-case-group, .ib-case-body");
  }

  #onDragOver(event) {
    const target = this.#dropTarget(event);
    if (!target) return;
    event.preventDefault();
    this.element.querySelectorAll(".is-drop-target").forEach(el => el !== target && el.classList.remove("is-drop-target"));
    target.classList.add("is-drop-target");
  }

  #onDragLeave(event) {
    const target = this.#dropTarget(event);
    if (target && !target.contains(event.relatedTarget)) target.classList.remove("is-drop-target");
  }

  async #onDrop(event) {
    const target = this.#dropTarget(event);
    this.element.querySelectorAll(".is-drop-target").forEach(el => el.classList.remove("is-drop-target"));
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();

    if (this.#tab === "maps") return onMapsDrop(event, TextEditor().getDragEventData(event));
    if (this.#tab === "realities") return onRealitiesDrop(event, TextEditor().getDragEventData(event));
    const groupId = target.closest("[data-group-id]")?.dataset.groupId || null;
    const beforeId = target.matches(".ib-case-entry") ? target.dataset.entryId : null;
    const data = TextEditor().getDragEventData(event);

    if (data?.type === CASE_ENTRY_DRAG) {
      // Moving between groups works in every sort; the position inside a group only
      // matters in GM order (type/A–Z order is computed), so there it lands at the end.
      const manual = CaseFiles.#sortMode() === "manual";
      if (!manual && (getEntry(data.entryId)?.groupId ?? null) === groupId) return; // keep GM order
      return moveEntry(data.entryId, groupId, manual ? beforeId : null);
    }
    if (!data?.uuid || !DROPPABLE.includes(data.type)) {
      return ui.notifications.warn("Investigation Board: drop Actors, Items, Scenes, Journals, pages, sounds or Folders.");
    }
    const doc = await fromUuid(data.uuid);
    if (doc) await addDocuments([doc], groupId);
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  static async #onAddGroup() {
    const id = await createGroup();
    // Land in the new name field, text selected, ready to type — no prompt.
    this.#focusAfterRender = { key: `gname:${id}`, select: true };
    this.render();
  }

  static async #onRemoveGroup(event, target) {
    await removeGroup(target.closest("[data-group-id]")?.dataset.groupId);
  }

  static async #onToggleCollapse(event, target) {
    const sec = target.closest(".ib-case-group");
    const id = sec?.dataset.groupId;
    if (id) return updateGroup(id, { collapsed: !sec.classList.contains("collapsed") });
    // Ungrouped isn't a real group: remember locally so a re-render keeps it.
    if (!sec) return;
    this.#ungroupedCollapsed = !this.#ungroupedCollapsed;
    sec.classList.toggle("collapsed", this.#ungroupedCollapsed);
  }

  static #onSetTab(event, target) {
    const tab = target.dataset.tab;
    if (!TABS.some(t => t.id === tab) || tab === this.#tab) return;
    this.#tab = CaseFiles.#lastTab = tab;
    this.render();
  }

  static #onToggleUndiscovered() {
    this.#undiscoveredOnly = !this.#undiscoveredOnly;
    this.render();
  }

  static #onSetSort(event, target) {
    const mode = target.dataset.mode;
    if (mode) game.settings.set("investigation-board", "caseFilesView", mode);
  }

  static #onToggleComment(event, target) {
    const entryId = target.closest("[data-entry-id]")?.dataset.entryId;
    const key = entryId ?? `group:${target.closest("[data-group-id]")?.dataset.groupId}`;
    const box = target.closest(entryId ? ".ib-case-entry" : ".ib-case-group")
      .querySelector(entryId ? "textarea[name=comment]" : ":scope > textarea[name=groupComment]");
    if (box) return box.focus();
    this.#openComments.add(key);
    this.#focusAfterRender = { key: entryId ? `comment:${entryId}` : `gcomment:${key.slice(6)}` };
    this.render();
  }

  static async #onPlaceEntry(event, target) {
    const entry = getEntry(target.closest("[data-entry-id]")?.dataset.entryId);
    if (entry) await createNoteFromEntry(entry, { frame: event.altKey ? "other" : null }); // Alt: other frame
  }

  static async #onOpenSource(event, target) {
    await openEntrySource(getEntry(target.closest("[data-entry-id]")?.dataset.entryId));
  }

  /**
   * Pick an exported JSON file with Foundry's FilePicker (any source the GM can browse:
   * user data, S3, Forge…) and merge it in — no dialog beyond the picker.
   */
  static #onImport() {
    const FilePicker = foundry.applications.apps.FilePicker.implementation;
    new FilePicker({
      type: "text",   // includes .json
      callback: async path => {
        try {
          const res = await fetch(path, { cache: "no-store" });
          if (!res.ok) throw new Error(`could not read ${path} (${res.status}).`);
          const { added, skipped, groups } = await importCaseFiles(await res.text());
          const parts = [`${added} entr${added === 1 ? "y" : "ies"} added`];
          if (groups) parts.push(`${groups} group${groups === 1 ? "" : "s"}`);
          if (skipped) parts.push(`${skipped} already present`);
          ui.notifications.info(`Investigation Board: Case Files import — ${parts.join(", ")}.`);
        } catch (err) {
          console.error("Investigation Board: Case Files import failed", err);
          ui.notifications.error(`Investigation Board: ${err.message || "import failed."}`);
        }
      },
    }).render({ force: true });
  }

  /** Same cycle as the directory markers: actors hidden → partial → full, others hidden ↔ full. */
  static async #onCycleDiscovery(event, target) {
    await cycleDiscovery(target.closest("[data-entry-id]")?.dataset.entryId);
  }

  /**
   * Group badge: reveal every entry, or hide them all once all are revealed. Uses plain
   * reveal (not full discovery), so a partially discovered actor keeps its name withheld.
   */
  static async #onToggleGroupDiscovery(event, target) {
    const list = this.#groupEntries(target);
    if (!list.length) return;
    await setRevealed(list.map(e => e.id), !list.every(e => e.revealed));
  }

  /** Reset a group: every entry back to not discovered (actors included, whatever their level). */
  static async #onResetGroup(event, target) {
    const list = this.#groupEntries(target);
    if (list.length) await resetDiscovery(list.map(e => e.id));
  }

  /** Macros for one group's clues (Case Files Macros / Clues / <group>). */
  static async #onMakeGroupMacros(event, target) {
    const list = this.#groupEntries(target);
    if (list.length) await makeClueMacros(list);
  }

  /** Foundry's "Show to Players" for the row's picture; discovers a hidden entry first. */
  static async #onShowToPlayers(event, target) {
    await showEntryToPlayers(target.closest("[data-entry-id]")?.dataset.entryId);
  }

  /** Entries of the group (or "Ungrouped") section containing `target`. */
  #groupEntries(target) {
    const groupId = target.closest("[data-group-id]")?.dataset.groupId || "";
    return getEntries().filter(e => groupId ? e.groupId === groupId : !this.#isKnownGroup(e.groupId));
  }

  static async #onRemoveEntry(event, target) {
    await removeEntry(target.closest("[data-entry-id]")?.dataset.entryId);
  }

  /** Pan to the entry's notes, cycling through them on repeated clicks (current scene first). */
  static async #onPanTo(event, target) {
    await panToEntry(getEntry(target.closest("[data-entry-id]")?.dataset.entryId));
  }
}
