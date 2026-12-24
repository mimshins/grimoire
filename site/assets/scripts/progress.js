/**
 * The progress page: rank, marks, the last twelve weeks, and the reader's data,
 * which can be saved to a file, loaded on another device, or erased.
 */
const version = new URL(import.meta.url).search;
const store = await import(`./store.js${version}`);
const model = await import(`./progress-model.js${version}`);
const { el } = await import(`./dom.js${version}`);

const host = document.querySelector("[data-progress]");
const pages = await store.pages();
const cards = await store.data("cards");
const entries = pages.filter(page => page.kind === "entry");
const WEEKS = 12;

function calendar() {
  const today = store.today();
  const offset = (new Date().getDay() + 6) % 7;
  const start = model.addDays(today, -offset - 7 * (WEEKS - 1));
  const cells = [];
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

function download() {
  const text = JSON.stringify({
    app: "grimoire",
    saved: store.today(),
    state: store.state,
  });
  const link = el("a", {
    href: URL.createObjectURL(new Blob([text], { type: "application/json" })),
    download: `grimoire-progress-${store.today()}.json`,
  });
  link.click();
  URL.revokeObjectURL(link.href);
}

async function restore(event) {
  const [file] = event.target.files;
  if (!file) return;
  try {
    const next = model.parseBackup(await file.text());
    const have = Object.keys(store.state.read).length;
    if (
      have &&
      !confirm(
        `Replace your current progress (${have} entries read) with this file?`,
      )
    )
      return;
    store.replace(next);
    store.say("Progress loaded.");
  } catch (error) {
    store.say(
      error instanceof SyntaxError
        ? "This is not a Grimoire progress file."
        : error.message,
    );
  } finally {
    event.target.value = "";
  }
}

function erase() {
  if (
    !confirm(
      "Erase all progress in this browser? Save a copy first if you may want it back.",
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
  const fact = (value, label) =>
    el("li", {}, el("b", {}, String(value)), ` ${label}`);
  const upload = el("input", {
    type: "file",
    accept: "application/json,.json",
    onchange: restore,
  });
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
  document
    .querySelector("[data-yours]")
    .replaceChildren(
      el(
        "section",
        {},
        el("h2", {}, "Your data"),
        el(
          "p",
          { class: "quiet" },
          "Progress stays in this browser. Nothing is sent anywhere. Save it to a file to move it or to keep it safe.",
        ),
        el(
          "p",
          { class: "actions" },
          el(
            "button",
            { type: "button", class: "button", onclick: download },
            "Save to a file",
          ),
          el("label", { class: "button" }, "Load a file", upload),
          el(
            "button",
            { type: "button", class: "button", onclick: erase },
            "Erase",
          ),
        ),
      ),
    );
}

document.addEventListener("grimoire:progress", show);
show();
