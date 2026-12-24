/**
 * The reader's progress, kept in this browser only. Every page reads and writes
 * it here; `paint` shows it on any element that names an entry or a section.
 */

import * as model from "./progress-model.js";
const KEY = "grimoire-progress";
const base = document.body.dataset.root ?? "./";
/** Added to the address of a file the build writes, so a new build is seen. */
export const version = `?v=${document.body.dataset.build}`;

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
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
export function update(change, { active = true } = {}) {
  state = load();
  change(state);
  if (active) state.days[today()] = (state.days[today()] ?? 0) + 1;
  save();
}

export function replace(next) {
  state = next;
  save();
}

let book;
/** Every page of the handbook, for lookup and search. */
export function pages() {
  book ??= fetch(`${base}handbook.json${version}`).then(response =>
    response.json(),
  );
  return book;
}

export const data = name =>
  fetch(`${base}${name}.json${version}`).then(response => response.json());

export const href = url => base + url;

/** A short message at the bottom of the page, announced politely. */
export function say(text) {
  let toast = document.querySelector(".toast");
  if (!toast) {
    toast = document.createElement("p");
    toast.className = "toast";
    toast.setAttribute("role", "status");
    document.body.append(toast);
  }
  toast.textContent = text;
  toast.dataset.shown = "";
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => delete toast.dataset.shown, 5000);
}

/** Lights sigils of entries that are read, and fills in the counts. */
export async function paint(root = document) {
  for (const element of root.querySelectorAll("[data-entry]")) {
    element.toggleAttribute("data-read", element.dataset.entry in state.read);
  }
  const counters = root.querySelectorAll("[data-count]");
  if (counters.length) {
    const read = Object.keys(state.read);
    for (const counter of counters) {
      counter.dataset.total ??= counter.textContent;
      const prefix = counter.dataset.count;
      const have = read.filter(url => url.startsWith(prefix)).length;
      counter.textContent = have
        ? `${have}/${counter.dataset.total}`
        : counter.dataset.total;
    }
  }
  const chip = document.querySelector("[data-ink-count]");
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
