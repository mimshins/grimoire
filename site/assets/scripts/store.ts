/**
 * The reader's progress, kept in this browser only. Every page reads and writes
 * it here; `paint` shows it on any element that names an entry or a section.
 */

import type { ClientData } from "../../lib/types.ts";
import * as model from "./progress-model.ts";

const KEY = "grimoire-progress";
const base = document.body.dataset.root ?? "./";
/** Added to the address of a file the build writes, so a new build is seen. */
export const version = `?v=${document.body.dataset.build}`;

function load(): model.Progress {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)!);
    return { ...model.empty(), ...saved };
  } catch {
    return model.empty();
  }
}

export let state = load();
export const today = () => model.dayOf(new Date());

let failed = false;
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    if (!failed) say("This browser does not keep progress for this site.");
    failed = true;
  }
  paint();
  document.dispatchEvent(new CustomEvent("grimoire:progress"));
}

/** Changes the state and counts today as an active day. */
export function update(
  change: (state: model.Progress) => void,
  { active = true } = {},
) {
  state = load();
  change(state);
  if (active) state.days[today()] = (state.days[today()] ?? 0) + 1;
  save();
}

export function replace(next: model.Progress) {
  state = next;
  save();
}

let book: Promise<ClientData["handbook"]> | undefined;
/** Every page of the handbook, for lookup and search. */
export function pages() {
  book ??= data("handbook");
  return book;
}

export const data = <Name extends keyof ClientData>(
  name: Name,
): Promise<ClientData[Name]> =>
  fetch(`${base}${name}.json${version}`).then(response => response.json());

export const href = (url: string) => base + url;

/** A short message at the bottom of the page, announced politely. */
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function say(text: string) {
  let toast = document.querySelector<HTMLElement>(".toast");
  if (!toast) {
    toast = document.createElement("p");
    toast.className = "toast";
    toast.setAttribute("role", "status");
    document.body.append(toast);
  }
  toast.textContent = text;
  const { dataset } = toast;
  dataset.shown = "";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => delete dataset.shown, 5000);
}

/** Lights sigils of entries that are read, and fills in the counts. */
export async function paint(root: ParentNode = document) {
  for (const element of root.querySelectorAll<HTMLElement>("[data-entry]")) {
    element.toggleAttribute("data-read", element.dataset.entry! in state.read);
  }
  const counters = root.querySelectorAll<HTMLElement>("[data-count]");
  if (counters.length) {
    const read = Object.keys(state.read);
    for (const counter of counters) {
      counter.dataset.total ??= counter.textContent;
      const prefix = counter.dataset.count!;
      const have = read.filter(url => url.startsWith(prefix)).length;
      counter.textContent = have
        ? `${have}/${counter.dataset.total}`
        : counter.dataset.total;
    }
  }
  const chip = document.querySelector<HTMLElement>("[data-ink-count]");
  if (chip) {
    const count = Object.keys(state.read).length;
    const days = model.streak(state.days, today());
    chip.hidden = count === 0 && days === 0;
    chip.textContent = `${count} read${days > 1 ? ` · ${days}-day run` : ""}`;
  }
}

addEventListener("storage", event => {
  if (event.key !== KEY) return;
  state = load();
  paint();
  document.dispatchEvent(new CustomEvent("grimoire:progress"));
});

paint();
