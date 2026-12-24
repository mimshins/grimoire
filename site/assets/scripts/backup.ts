/**
 * "Your data": one file that holds progress and notes. Loading it replaces the
 * progress and adds the notes, so no note is ever lost to a file.
 */

import { el } from "./dom.ts";
import { newer, parseNotes } from "./notes-model.ts";
import * as db from "./notes-store.ts";
import { parseBackup } from "./progress-model.ts";
import * as store from "./store.ts";

export function download(name: string, type: string, text: string) {
  const link = el("a", {
    href: URL.createObjectURL(new Blob([text], { type })),
    download: name,
  });
  link.click();
  URL.revokeObjectURL(link.href);
}

async function save() {
  try {
    const text = JSON.stringify({
      app: "grimoire",
      saved: store.today(),
      state: store.state,
      notes: await db.all(),
    });
    download(`grimoire-${store.today()}.json`, "application/json", text);
  } catch {
    store.say("Your notes could not be read, so no file was saved.");
  }
}

async function load(event: Event) {
  const input = event.target as HTMLInputElement;
  const [file] = input.files!;
  if (!file) return;
  try {
    const text = await file.text();
    const progress = parseBackup(text);
    const theirs = parseNotes(JSON.parse(text).notes);
    const have = Object.keys(store.state.read).length;
    if (
      have &&
      !confirm(
        `Replace your current progress (${have} entries read) with this file? Your notes stay, and the file's notes are added.`,
      )
    )
      return;
    const fresh = newer(await db.all(), theirs);
    if (fresh.length) await db.save(fresh);
    store.replace(progress);
    store.say(
      `File loaded. ${fresh.length} ${fresh.length === 1 ? "note" : "notes"} added or updated.`,
    );
  } catch (error) {
    store.say(
      error instanceof SyntaxError
        ? "This is not a Grimoire file."
        : (error as Error).message,
    );
  } finally {
    input.value = "";
  }
}

/** The controls, with the page's own button for deleting what it shows. */
export const dataSection = (label: string, onclick: () => void) =>
  el(
    "section",
    {},
    el("h2", {}, "Your data"),
    el(
      "p",
      { class: "quiet" },
      "Progress and ",
      el("a", { href: store.href("notes/") }, "notes"),
      " stay in this browser. Nothing is sent anywhere. A browser can delete them: Safari does after seven days of use without a visit here. Save a file now and then to keep them safe, or to move them.",
    ),
    el(
      "p",
      { class: "actions" },
      el(
        "button",
        { type: "button", class: "button", onclick: save },
        "Save to a file",
      ),
      el(
        "label",
        { class: "button" },
        "Load a file",
        el("input", {
          type: "file",
          accept: "application/json,.json",
          onchange: load,
        }),
      ),
      el("button", { type: "button", class: "button", onclick }, label),
    ),
  );
