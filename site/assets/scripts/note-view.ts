/** One note in a list, and the dialog that edits it. */

import { el } from "./dom.ts";
import type { Note } from "./notes-model.ts";
import * as db from "./notes-store.ts";

/** Opens the editor. A `fresh` note is saved only once it holds some text. */
export function edit(note: Note, { fresh = false } = {}) {
  const text = el("textarea", { rows: 6, "aria-label": "Your note" });
  text.value = note.note;
  const problem = el("p", { class: "editor__problem", role: "alert" });
  const attempt = async (work?: () => Promise<void>) => {
    try {
      await work?.();
      dialog.close();
    } catch {
      problem.textContent =
        "This browser did not save the note. Copy your text before you close it.";
    }
  };
  const done = () => {
    const value = text.value.trim();
    if (!value && fresh) return attempt();
    if (!value && !note.quote) return attempt(() => db.remove(note.id));
    if (value === note.note) return attempt();
    return attempt(() =>
      db.save([{ ...note, note: value, edited: Date.now() }]),
    );
  };
  const remove = () => {
    if (note.note && !confirm("Delete this note?")) return;
    attempt(() => db.remove(note.id));
  };
  const button = (label: string, onclick: () => void, main = false) =>
    el(
      "button",
      {
        type: "button",
        class: `button${main ? " button--main" : ""}`,
        onclick,
      },
      label,
    );
  const dialog = el(
    "dialog",
    { class: "editor", "aria-label": "Note" },
    note.quote ? el("blockquote", {}, note.quote) : null,
    text,
    problem,
    el(
      "p",
      { class: "actions" },
      button("Done", done, true),
      fresh
        ? button("Cancel", () => dialog.close())
        : button(note.quote ? "Remove highlight" : "Delete", remove),
    ),
  );
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    if (problem.textContent) dialog.close();
    else done();
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  text.focus();
}

/** A list item. `href` leads to the passage; without one the quote is text. */
export function item(
  note: Note,
  { href, onclick }: { href?: string | false; onclick?: () => void } = {},
) {
  const { quote } = note;
  const day = new Date(note.created);
  return el(
    "li",
    { class: "annot" },
    quote
      ? el(
          "blockquote",
          {},
          href && !note.lost ? el("a", { href, onclick }, quote) : quote,
        )
      : null,
    note.note ? el("p", { class: "annot__text" }, note.note) : null,
    el(
      "p",
      { class: "annot__meta" },
      el(
        "time",
        { datetime: day.toISOString() },
        day.toLocaleDateString("en", { dateStyle: "medium" }),
      ),
      note.lost ? el("span", {}, "This passage has changed") : null,
      el(
        "button",
        {
          type: "button",
          onclick: () => edit(note),
          "aria-label": `Edit: ${(note.note || quote).slice(0, 60)}`,
        },
        "Edit",
      ),
    ),
  );
}
