/** The notes page: every note by entry, a filter, and the ways to keep them. */

import { dataSection, download } from "./backup.ts";
import { el } from "./dom.ts";
import { item } from "./note-view.ts";
import { type Group, groupNotes, toMarkdown } from "./notes-model.ts";
import * as db from "./notes-store.ts";
import * as store from "./store.ts";

const host = document.querySelector<HTMLElement>("[data-notes]")!;
const form = document.querySelector<HTMLFormElement>("[data-note-filter]")!;
const total = form.querySelector("output")!;
const pages = await store.pages();
let groups: Group[] = [];

function show() {
  const terms = (form.elements.namedItem("text") as HTMLInputElement).value
    .toLowerCase()
    .split(/\s+/);
  const shown = groups
    .map(group => ({
      ...group,
      notes: group.notes.filter(note => {
        const words = `${group.title} ${note.quote} ${note.note}`.toLowerCase();
        return terms.every(term => words.includes(term));
      }),
    }))
    .filter(group => group.notes.length);
  const count = shown.reduce((sum, group) => sum + group.notes.length, 0);
  total.textContent = count
    ? `${count} ${count === 1 ? "note" : "notes"}`
    : "Nothing fits.";
  form.hidden = groups.length === 0;
  host.replaceChildren(
    ...(groups.length
      ? shown.map(group =>
          el(
            "section",
            { style: `--hue:${group.hue ?? 150}` },
            el(
              "h2",
              {},
              group.known
                ? el("a", { href: store.href(group.url) }, group.title)
                : group.title,
            ),
            group.known
              ? null
              : el("p", { class: "quiet" }, "This entry has moved or is gone."),
            el(
              "ul",
              { class: "annots" },
              ...group.notes.map(note =>
                item(note, {
                  href:
                    group.known && `${store.href(group.url)}#note-${note.id}`,
                }),
              ),
            ),
          ),
        )
      : [
          el(
            "p",
            { class: "quiet" },
            "No notes yet. Open an entry or a chapter and select some text to highlight it or to add a note.",
          ),
        ]),
  );
}

async function refresh() {
  try {
    groups = groupNotes(await db.all(), pages);
    show();
  } catch {
    host.textContent = "This browser does not keep notes for this site.";
  }
  host.parentElement!.removeAttribute("aria-busy");
}

form.addEventListener("input", show);
form.addEventListener("submit", event => event.preventDefault());
form.querySelector("[data-markdown]")!.addEventListener("click", () =>
  download(
    `grimoire-notes-${store.today()}.md`,
    "text/markdown",
    toMarkdown(groups, url => new URL(store.href(url), location.href).href),
  ),
);
document.querySelector("[data-yours]")!.replaceChildren(
  dataSection("Delete all notes", async () => {
    if (
      confirm(
        "Delete every note and highlight in this browser? Save a file first if you may want them back.",
      )
    ) {
      await db
        .clear()
        .catch(() => store.say("This browser did not delete the notes."));
    }
  }),
);
db.subscribe(refresh);
await refresh();
