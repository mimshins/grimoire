/**
 * Practice: a hand of ten questions. Due ones come first, then new ones. The
 * answer sorts the card into a box, and the box decides when it comes back.
 */

import type { ClientData } from "../../lib/types.ts";
import { el, rebase } from "./dom.ts";
import * as model from "./progress-model.ts";
import { sigilSvg } from "./sigil.ts";
import * as store from "./store.ts";

const HAND = 10;
const deck = document.querySelector<HTMLElement>("[data-deck]")!;
const options = document.querySelector<HTMLFormElement>("[data-deck-options]")!;
const [pages, cards] = await Promise.all([store.pages(), store.data("cards")]);
const byUrl = new Map(pages.map(page => [page.url, page]));
const realms = options.elements.namedItem("realm") as HTMLSelectElement;
let hand: ClientData["cards"] = [];
let at = 0;
let results: boolean[] = [];

function shuffle<Item>(list: Item[]) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function pool() {
  const realm = realms.value;
  if (realm === "read")
    return cards.filter(card => card.url in store.state.read);
  return cards.filter(card => card.url.startsWith(realm));
}

const strip = () =>
  el(
    "ol",
    {
      class: "hand",
      "aria-label": `Question ${Math.min(at + 1, hand.length)} of ${hand.length}`,
    },
    ...hand.map((_, index) =>
      el("li", {
        "data-result":
          results[index] === undefined
            ? index === at
              ? "now"
              : null
            : results[index]
              ? "known"
              : "missed",
      }),
    ),
  );

function ask() {
  const card = hand[at];
  const page = byUrl.get(card.url)!;
  const answer = el("div", {
    class: "deck__answer prose",
    html: card.answer,
    hidden: true,
    tabindex: -1,
  });
  rebase(answer, store.href(card.url));
  const actions = el("p", { class: "actions" });
  const reveal = () => {
    if (!answer.hidden) return;
    answer.hidden = false;
    actions.replaceChildren(
      el(
        "button",
        {
          type: "button",
          class: "button",
          "data-known": "no",
          onclick: () => settle(false),
        },
        "Not yet",
        el("kbd", {}, "1"),
      ),
      el(
        "button",
        {
          type: "button",
          class: "button button--main",
          "data-known": "yes",
          onclick: () => settle(true),
        },
        "I knew it",
        el("kbd", {}, "2"),
      ),
    );
    answer.focus({ preventScroll: true });
  };
  actions.append(
    el(
      "button",
      {
        type: "button",
        class: "button button--main",
        "data-reveal": true,
        onclick: reveal,
      },
      "Show the answer",
      el("kbd", {}, "space"),
    ),
  );
  const question = el("div", {
    class: "deck__question",
    tabindex: -1,
    html: card.question,
  });
  deck.replaceChildren(
    strip(),
    el(
      "article",
      { class: "deck__card", style: `--hue:${page.hue}` },
      el(
        "p",
        { class: "deck__from", "data-entry": card.url },
        el("span", { html: sigilSvg(card.url) }),
        el("a", { href: store.href(card.url) }, page.title),
      ),
      question,
      el(
        "p",
        { class: "deck__hint" },
        "Say your answer out loud first. Then look.",
      ),
      answer,
      actions,
    ),
  );
  store.paint(deck);
  if (at > 0) question.focus({ preventScroll: true });
}

function settle(known: boolean) {
  const card = hand[at];
  store.update(state => {
    state.cards[card.id] = model.grade(
      state.cards[card.id],
      known,
      store.today(),
    );
  });
  results.push(known);
  at += 1;
  if (at < hand.length) ask();
  else finish();
}

function finish() {
  const known = results.filter(Boolean).length;
  const missed = hand.filter((_, index) => !results[index]);
  const line =
    known === hand.length
      ? "All of them. The next hand will be harder to get."
      : `${known} of ${hand.length}. The ones you missed come back tomorrow.`;
  deck.replaceChildren(
    strip(),
    el(
      "article",
      { class: "deck__card" },
      el("h2", { tabindex: -1 }, "Hand played"),
      el("p", {}, line),
      missed.length
        ? el(
            "div",
            {},
            el("p", { class: "label" }, "Worth another read"),
            el(
              "ul",
              { class: "deck__review" },
              ...[...new Set(missed.map(card => card.url))].map(url =>
                el(
                  "li",
                  {},
                  el("a", { href: store.href(url) }, byUrl.get(url)!.title),
                ),
              ),
            ),
          )
        : null,
      el(
        "p",
        { class: "actions" },
        el(
          "button",
          { type: "button", class: "button button--main", onclick: deal },
          "Another hand",
        ),
      ),
    ),
  );
  deck.querySelector("h2")!.focus({ preventScroll: true });
}

function deal() {
  hand = model.draw(shuffle(pool()), store.state.cards, store.today(), HAND);
  at = 0;
  results = [];
  if (hand.length) {
    ask();
    return;
  }
  const none = pool().length === 0;
  deck.replaceChildren(
    el(
      "article",
      { class: "deck__card" },
      el("h2", {}, none ? "Nothing to draw from yet" : "Nothing due"),
      el(
        "p",
        {},
        none
          ? "Mark an entry as read, or draw from everything."
          : "You have answered every question here, and none is due today. Pick another section, or come back tomorrow.",
      ),
    ),
  );
}

const wanted = new URLSearchParams(location.search).get("realm");
if (wanted) realms.value = wanted;
if (realms.selectedIndex < 0) realms.value = "";
options.addEventListener("change", deal);
document.addEventListener("keydown", event => {
  const { key } = event;
  const target = event.target as Element;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
  if (document.querySelector("dialog[open]")) return;
  const press = (selector: string) => {
    const button = deck.querySelector<HTMLElement>(selector);
    if (!button || target === button) return;
    event.preventDefault();
    button.click();
  };
  if (key === " " && target.tagName !== "BUTTON" && target.tagName !== "A")
    press("[data-reveal]");
  if (key === "1") press('[data-known="no"]');
  if (key === "2") press('[data-known="yes"]');
});
options.hidden = false;
deck.hidden = false;
deal();
deck.removeAttribute("aria-busy");
