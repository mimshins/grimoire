/**
 * The desk on the home page: where the reader stopped, one question for today,
 * and the state of the collection.
 */

import type { IndexPage } from "../../lib/types.ts";
import { el, rebase } from "./dom.ts";
import * as model from "./progress-model.ts";
import { sigilSvg } from "./sigil.ts";
import * as store from "./store.ts";

const desk = document.querySelector<HTMLElement>("[data-desk]")!;
const [pages, cards] = await Promise.all([store.pages(), store.data("cards")]);
const byUrl = new Map(pages.map(page => [page.url, page]));
const entries = pages.filter(page => page.kind === "entry");

function continuePanel() {
  const { last, read } = store.state;
  const page = byUrl.get(last?.url ?? "");
  if (!last || !page || last.url in read) {
    const next = entries.find(entry => !(entry.url in read));
    if (!next || Object.keys(read).length === 0) return null;
    return panel(
      "Up next",
      next,
      next.summary,
      "Read it",
      store.href(next.url),
    );
  }
  const text = last.section
    ? `You stopped at “${last.section}”.`
    : page.summary;
  return panel(
    "Continue",
    page,
    text,
    "Keep reading",
    `${store.href(page.url)}#${last.slug ?? ""}`,
  );
}

function panel(
  label: string,
  page: IndexPage,
  text: string,
  action: string,
  href: string,
) {
  return el(
    "section",
    { class: "panel", style: `--hue:${page.hue}` },
    el("h2", { class: "label" }, label),
    el(
      "div",
      { class: "panel__entry", "data-entry": page.url },
      el("span", { html: sigilSvg(page.url) }),
      el("strong", {}, page.title),
    ),
    el("p", {}, text),
    el("a", { class: "button button--main", href }, action),
  );
}

function questionPanel() {
  const today = store.today();
  const seed = [...today].reduce(
    (sum, char) => sum * 31 + char.charCodeAt(0),
    7,
  );
  const card = cards[Math.abs(seed % 1000003) % cards.length];
  const page = byUrl.get(card.url)!;
  const answer = el("div", {
    class: "panel__answer prose",
    html: card.answer,
    hidden: true,
  });
  const question = el("div", { class: "panel__question", html: card.question });
  rebase(answer, store.href(card.url));
  const actions = el("p", { class: "actions" });
  const done = (known: boolean) => {
    store.update(state => {
      state.cards[card.id] = model.grade(state.cards[card.id], known, today);
    });
    actions.replaceChildren(
      el(
        "a",
        { class: "button button--main", href: store.href("practice/") },
        "More questions",
      ),
      el("a", { href: store.href(card.url) }, `Read ${page.title}`),
    );
  };
  actions.append(
    el(
      "button",
      {
        type: "button",
        class: "button button--main",
        onclick: () => {
          answer.hidden = false;
          actions.replaceChildren(
            el(
              "button",
              { type: "button", class: "button", onclick: () => done(false) },
              "Not yet",
            ),
            el(
              "button",
              {
                type: "button",
                class: "button button--main",
                onclick: () => done(true),
              },
              "I knew it",
            ),
          );
          (actions.firstChild as HTMLElement).focus();
        },
      },
      "Show the answer",
    ),
  );
  return el(
    "section",
    { class: "panel panel--question", style: `--hue:${page.hue}` },
    el("h2", { class: "label" }, "Question of the day"),
    question,
    answer,
    actions,
  );
}

function progressPanel() {
  const { state } = store;
  const count = Object.keys(state.read).filter(url => byUrl.has(url)).length;
  const rank = model.rankOf(count);
  const days = model.streak(state.days, store.today());
  const due = cards.filter(
    card => state.cards[card.id]?.due <= store.today(),
  ).length;
  const facts = [
    `${count} of ${entries.length} sigils lit`,
    days ? `${days} ${days === 1 ? "day" : "days"} in a row` : null,
    due ? `${due} ${due === 1 ? "question" : "questions"} due` : null,
  ].filter(fact => fact !== null);
  return el(
    "section",
    { class: "panel" },
    el("h2", { class: "label" }, "Your grimoire"),
    el("p", { class: "panel__rank" }, rank.name),
    el("div", {
      class: "meter",
      style: `--part:${count / entries.length}`,
      "aria-hidden": "true",
    }),
    el("ul", {}, ...facts.map(fact => el("li", {}, fact))),
    rank.next
      ? el(
          "p",
          {},
          `${rank.left} more to become ${/^[AEIOU]/.test(rank.next) ? "an" : "a"} ${rank.next}.`,
        )
      : null,
    el(
      "a",
      { class: "button", href: store.href("progress/") },
      "See everything",
    ),
  );
}

const question = questionPanel();
function show() {
  desk.replaceChildren(
    ...[continuePanel(), question, progressPanel()].filter(
      part => part !== null,
    ),
  );
  store.paint(desk);
  desk.hidden = false;
  const { last, read } = store.state;
  const action = document.querySelector<HTMLAnchorElement>("[data-continue]")!;
  if (last && byUrl.has(last.url) && !(last.url in read)) {
    action.href = `${store.href(last.url)}#${last.slug ?? ""}`;
    action.textContent = "Keep reading";
  }
}

const surprise = document.querySelector<HTMLElement>("[data-surprise]")!;
surprise.hidden = false;
surprise.addEventListener("click", () => {
  const unread = entries.filter(entry => !(entry.url in store.state.read));
  const pool = unread.length ? unread : entries;
  location.href = store.href(pool[Math.floor(Math.random() * pool.length)].url);
});
document.addEventListener("grimoire:progress", show);
show();
