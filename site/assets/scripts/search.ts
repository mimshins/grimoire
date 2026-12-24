/**
 * Search: entries and their headings, ranked by where the words match. It
 * forgives a typo, links straight to the section that defines a term, and
 * offers somewhere to go before anything is typed.
 */

import type { ClientData, IndexPage } from "../../lib/types.ts";
import { el } from "./dom.ts";
import { sigilSvg } from "./sigil.ts";
import * as store from "./store.ts";

const dialog = document.getElementById("search") as HTMLDialogElement;
const input = dialog.querySelector<HTMLInputElement>(".search__input")!;
const results = dialog.querySelector<HTMLElement>(".search__results")!;
const empty = dialog.querySelector<HTMLElement>(".search__empty")!;
let selected = 0;
let book: Promise<[IndexPage[], ClientData["words"]]> | undefined;

type Place = { text: string; slug: string };
type Match = {
  page: IndexPage;
  score?: number;
  anchor?: Place | null;
  why?: string;
};

/** True when `a` and `b` differ by one insertion, deletion, or replacement. */
function near(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  let j = 0;
  while (
    j < Math.min(a.length, b.length) - i &&
    a[a.length - 1 - j] === b[b.length - 1 - j]
  ) {
    j += 1;
  }
  return Math.max(a.length, b.length) - i - j <= 1;
}

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}+]+/u);

/** How well `term` matches `text`: whole word, word start, inside, or a typo. */
function hit(text: string, term: string) {
  const lower = text.toLowerCase();
  if (lower === term) return 1.6;
  if (lower.includes(term)) {
    const words = wordsOf(text);
    if (words.includes(term)) return 1.2;
    return words.some(word => word.startsWith(term)) ? 1 : 0.6;
  }
  const typo = term.length > 3 && wordsOf(text).some(word => near(word, term));
  return typo ? 0.45 : 0;
}

function rank(page: IndexPage, terms: string[], words: ClientData["words"]) {
  let total = 0;
  let mentions = false;
  let anchor: Place | null = null;
  let bestAnchor = 0;
  const consider = (score: number, place: Place) => {
    if (score > bestAnchor) {
      bestAnchor = score;
      anchor = place.slug ? place : null;
    }
    return score;
  };
  for (const term of terms) {
    const title = hit(page.title, term) * 10;
    const names = Math.max(
      0,
      ...page.names.map(name =>
        consider(hit(name.name, term) * 9, {
          text: name.name,
          slug: name.anchor.slice(1),
        }),
      ),
    );
    const heads = Math.max(
      0,
      ...page.headings.map(head => consider(hit(head.text, term) * 5, head)),
    );
    const rest = Math.max(
      hit(page.summary, term) * 2.5,
      hit(page.section, term) * 1.5,
      ...page.tags.map(tag => hit(tag, term) * 3),
    );
    const inText = ` ${words[page.url] ?? ""}`.includes(` ${term}`) ? 0.8 : 0;
    const best = Math.max(title, names, heads, rest, inText);
    if (best === inText) mentions = true;
    if (best === 0) return null;
    total += best + (title ? 2 : 0);
    if (title >= bestAnchor) bestAnchor = title;
  }
  const showAnchor =
    anchor && !terms.every(term => hit(page.title, term) >= 1) ? anchor : null;
  return {
    page,
    score: total,
    anchor: showAnchor,
    why: mentions && !showAnchor ? "In the text" : undefined,
  };
}

function select(next: number) {
  const items = [...results.children];
  if (items.length === 0) return;
  selected = (next + items.length) % items.length;
  items.forEach((option, i) =>
    option.setAttribute("aria-selected", String(i === selected)),
  );
  input.setAttribute("aria-activedescendant", items[selected].id);
  items[selected].scrollIntoView({ block: "nearest" });
}

function item({ page, anchor, why }: Match, index: number) {
  const link = el(
    "a",
    {
      href: store.href(page.url) + (anchor ? `#${anchor.slug}` : ""),
      tabindex: -1,
      style: page.hue === undefined ? null : `--hue:${page.hue}`,
      "data-entry": page.kind === "entry" ? page.url : null,
    },
    el("span", {
      class: "search__sigil",
      html: page.kind === "entry" ? sigilSvg(page.url) : "",
    }),
    el(
      "strong",
      {},
      page.title,
      ...(anchor ? [el("em", {}, ` › ${anchor.text}`)] : []),
    ),
    el("span", {}, why ?? page.section),
    el("p", {}, page.summary),
  );
  return el("li", { role: "option", id: `result-${index}` }, link);
}

async function suggestions(pages: IndexPage[]) {
  const byUrl = new Map(pages.map(page => [page.url, page]));
  const out: Match[] = [];
  const last = byUrl.get(store.state.last?.url ?? "");
  if (last) out.push({ page: last, why: "Where you stopped" });
  for (const page of pages) {
    if (page.kind === "generated") out.push({ page, why: "Page" });
  }
  return out;
}

async function render() {
  book ??= Promise.all([store.pages(), store.data("words")]);
  const [pages, words] = await book;
  const terms = input.value.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = terms.length
    ? pages
        .map(page => rank(page, terms, words))
        .filter(match => match !== null)
        .toSorted((a, b) => b.score - a.score)
        .slice(0, 14)
    : await suggestions(pages);
  results.replaceChildren(...matches.map(item));
  store.paint(results);
  empty.hidden = matches.length > 0;
  empty.textContent = `Nothing for “${input.value.trim()}”. Try a shorter word, or a broader one.`;
  select(0);
}

export function open() {
  if (dialog.open) return;
  dialog.showModal();
  input.select();
  render();
}

input.addEventListener("input", render);
dialog.addEventListener("click", event => {
  if (event.target === dialog || (event.target as Element).closest("a"))
    dialog.close();
});
input.addEventListener("keydown", event => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    select(selected + (event.key === "ArrowDown" ? 1 : -1));
  } else if (event.key === "Enter") {
    event.preventDefault();
    results.children[selected]?.querySelector("a")?.click();
  }
});
