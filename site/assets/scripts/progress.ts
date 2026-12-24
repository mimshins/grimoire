/**
 * The progress page: rank, marks, the last twelve weeks, and the controls for
 * the reader's data.
 */

import { dataSection } from "./backup.ts";
import { el } from "./dom.ts";
import * as model from "./progress-model.ts";
import * as store from "./store.ts";

const host = document.querySelector<HTMLElement>("[data-progress]")!;
const pages = await store.pages();
const cards = await store.data("cards");
const entries = pages.filter(page => page.kind === "entry");
const WEEKS = 12;

function calendar() {
  const today = store.today();
  const offset = (new Date().getDay() + 6) % 7;
  const start = model.addDays(today, -offset - 7 * (WEEKS - 1));
  const cells: HTMLElement[] = [];
  for (let i = 0; i < WEEKS * 7; i += 1) {
    const day = model.addDays(start, i);
    const count = store.state.days[day] ?? 0;
    const level = count === 0 ? 0 : count < 4 ? 1 : count < 12 ? 2 : 3;
    cells.push(
      el("span", {
        "data-level": day > today ? "none" : level,
        title: `${day}: ${count}`,
      }),
    );
  }
  const active = Object.keys(store.state.days).filter(
    day => day >= start,
  ).length;
  return el(
    "div",
    {
      class: "weeks",
      role: "img",
      "aria-label": `Active on ${active} days in the last ${WEEKS} weeks`,
    },
    ...cells,
  );
}

function erase() {
  if (
    !confirm(
      "Erase all progress in this browser? Your notes stay. Save a file first if you may want it back.",
    )
  )
    return;
  store.replace(model.empty());
}

function show() {
  const { state } = store;
  const read = entries.filter(page => page.url in state.read).length;
  const rank = model.rankOf(read);
  const today = store.today();
  const run = model.streak(state.days, today);
  const seen = cards.filter(card => state.cards[card.id]);
  const due = seen.filter(card => state.cards[card.id].due <= today).length;
  const known = seen.filter(card => state.cards[card.id].known).length;
  const fact = (value: string | number, label: string) =>
    el("li", {}, el("b", {}, String(value)), ` ${label}`);
  host.replaceChildren(
    el(
      "section",
      { class: "rank" },
      el("p", { class: "label" }, "Rank"),
      el("p", { class: "rank__name" }, rank.name),
      el("div", {
        class: "meter",
        style: `--part:${read / entries.length}`,
        "aria-hidden": "true",
      }),
      el(
        "p",
        {},
        rank.next
          ? `${rank.left} more ${rank.left === 1 ? "entry" : "entries"} to ${rank.next}.`
          : "There is no higher rank.",
      ),
      el(
        "ul",
        { class: "facts" },
        fact(`${read}/${entries.length}`, "entries read"),
        fact(`${known}/${cards.length}`, "questions known"),
        fact(due, "due today"),
        fact(run, run === 1 ? "day in a row" : "days in a row"),
      ),
      due
        ? el(
            "p",
            {},
            el(
              "a",
              { class: "button button--main", href: store.href("practice/") },
              "Practice what is due",
            ),
          )
        : null,
    ),
    el(
      "section",
      {},
      el("h2", {}, "Last twelve weeks"),
      calendar(),
      el("p", { class: "quiet" }, "One missed day does not break a run."),
    ),
    el(
      "section",
      {},
      el("h2", {}, "Marks"),
      el(
        "ul",
        { class: "marks" },
        ...model.marksOf(state, pages, today).map(mark =>
          el(
            "li",
            { "data-done": mark.done },
            el("strong", {}, mark.name),
            el("span", {}, mark.ask),
            el("div", {
              class: "meter",
              style: `--part:${mark.have / mark.need}`,
              "aria-hidden": "true",
            }),
            el(
              "small",
              {},
              mark.done ? "Earned" : `${mark.have} of ${mark.need}`,
            ),
          ),
        ),
      ),
    ),
  );
}

document
  .querySelector("[data-yours]")!
  .replaceChildren(dataSection("Erase progress", erase));
document.addEventListener("grimoire:progress", show);
show();
for (const part of document.querySelectorAll("[aria-busy]")) {
  part.removeAttribute("aria-busy");
}
