import { MODULE_ID } from "../config.js";
import { addListItem, gameTimeLabel, listStyleOf } from "../utils/list-note.js";

/**
 * "Add Event" / "Add Item" (list note right-click menu): a small form, then the item is
 * added at the end of the note's current text (addListItem() re-reads it). Timeline lists
 * ask for a date too, with a button that fills in the game calendar's current time. The
 * GM can add the item already hidden (or date only, on a timeline).
 */
export async function promptListItem(drawingDoc) {
  const flags = drawingDoc.flags[MODULE_ID] ?? {};
  const timeline = listStyleOf(flags) === "timeline";
  const title = String(flags.title ?? "").trim();

  const visField = game.user.isGM ? `
    <div class="form-group">
      <label>Players see:</label>
      <select name="vis">
        <option value="shown">Everything</option>
        ${timeline ? `<option value="date">Date only</option>` : ""}
        <option value="hidden">Nothing (hidden)</option>
      </select>
    </div>` : "";

  const dateField = timeline ? `
    <div class="form-group">
      <label>Date:</label>
      <div class="ib-list-item-date">
        <input type="text" name="date" placeholder="14 Oct 1925, 23:40" />
        <button type="button" class="ib-list-gametime" data-ib-tip="Current game time">
          <i class="fas fa-clock"></i>
        </button>
      </div>
    </div>` : "";

  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `${timeline ? "Add Event" : "Add Item"}${title ? `: ${title}` : ""}`, icon: "fa-solid fa-list-check" },
    classes: ["investigation-board-dialog", "ib-app", "ib-list-item-dialog"],
    content: `
      ${dateField}
      <div class="form-group">
        <label>${timeline ? "Event:" : "Item:"}</label>
        <input type="text" name="text" autofocus />
      </div>
      ${visField}
    `,
    render: (event, dialog) => {
      const root = dialog.element;
      root.querySelector(".ib-list-gametime")?.addEventListener("click", () => {
        const input = root.querySelector('input[name="date"]');
        const label = gameTimeLabel();
        if (input && label) input.value = label;
      });
      root.querySelector(timeline ? 'input[name="date"]' : 'input[name="text"]')?.focus();
    },
    buttons: [{
      action: "add",
      label: "Add",
      icon: "fas fa-plus",
      default: true,
      callback: (event, button) => {
        const form = button.form;
        return {
          date: form.elements.date?.value ?? "",
          text: form.elements.text?.value ?? "",
          vis: form.elements.vis?.value ?? "shown",
        };
      },
    }, {
      action: "cancel",
      label: "Cancel",
    }],
    rejectClose: false,
  });

  if (!result || typeof result !== "object" || !result.text?.trim()) return;
  await addListItem(drawingDoc, result);
}
