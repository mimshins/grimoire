/**
 * The library's filters. The state of the filters is in the address, so a
 * filtered library can be linked to and survives the back button.
 */

import * as store from "./store.ts";

const form = document.querySelector<HTMLFormElement>("[data-filters]")!;
const shelves = [...document.querySelectorAll<HTMLElement>(".shelf")];
const rows = [...document.querySelectorAll<HTMLElement>("[data-library] .row")];
const lists = shelves.map(shelf => shelf.querySelector("ul")!);
const flat = document.createElement("ul");
flat.className = "rows";
flat.hidden = true;
document.querySelector("[data-library]")!.append(flat);
const home = new Map(rows.map(row => [row, row.parentElement!]));
const byUrl = new Map((await store.pages()).map(page => [page.url, page]));
const words = new Map(
  rows.map(row => {
    const page = byUrl.get(row.dataset.entry!)!;
    return [
      row,
      [
        page.title,
        page.summary,
        ...page.tags,
        ...page.names.map(name => name.name),
      ]
        .join(" ")
        .toLowerCase(),
    ];
  }),
);
const names = ["text", "realm", "type", "state", "order"];
const params = new URLSearchParams(location.search);
const field = (name: string) =>
  form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
for (const name of names) {
  field(name).value = params.get(name) ?? "";
}

const titleOf = (row: HTMLElement) => row.querySelector("a")!.textContent;
const SORTS: Record<string, (a: HTMLElement, b: HTMLElement) => number> = {
  short: (a, b) => Number(a.dataset.minutes) - Number(b.dataset.minutes),
  title: (a, b) => titleOf(a).localeCompare(titleOf(b)),
};

function apply() {
  const value = (name: string) => field(name).value.trim();
  const terms = value("text").toLowerCase().split(/\s+/).filter(Boolean);
  const order = SORTS[value("order")];
  let count = 0;
  for (const row of rows) {
    const read = row.dataset.entry! in store.state.read;
    const fits =
      terms.every(term => words.get(row)!.includes(term)) &&
      (!value("realm") || row.dataset.realm === value("realm")) &&
      (!value("type") || row.dataset.type === value("type")) &&
      (!value("state") || (value("state") === "read") === read);
    row.hidden = !fits;
    if (fits) count += 1;
  }
  if (order) flat.append(...rows.toSorted(order));
  else for (const row of rows) home.get(row)!.append(row);
  flat.hidden = !order;
  shelves.forEach((shelf, index) => {
    shelf.hidden =
      Boolean(order) ||
      [...lists[index].children].every(row => (row as HTMLElement).hidden);
  });
  form.querySelector("[data-filter-count]")!.textContent = count
    ? `${count} ${count === 1 ? "entry" : "entries"}`
    : "Nothing fits. Loosen a filter.";
  const next = new URLSearchParams(
    names.filter(value).map(name => [name, value(name)]),
  );
  history.replaceState(null, "", next.size ? `?${next}` : location.pathname);
}

form.addEventListener("input", apply);
form.addEventListener("submit", event => event.preventDefault());
document.addEventListener("grimoire:progress", apply);
apply();
form.removeAttribute("aria-busy");
