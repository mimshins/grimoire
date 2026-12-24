/**
 * Highlights and notes on an entry: the choice offered on selected text, the
 * painted passages, and the list at the end. Passages are painted with the CSS
 * Custom Highlight API, so the entry's own elements never change; without it
 * the list still works.
 */

import { el } from "./dom.js";
import { edit, item } from "./note-view.js";
import * as model from "./notes-model.js";
import * as db from "./notes-store.js";
import * as store from "./store.js";

const SKIP =
  ".figure, .anchor, button, sup:has([data-footnote-ref]), .code__lang, [data-ink], .grade, .self-score";
const HASH = "#note-";
const { url } = document.body.dataset;
const title = document.querySelector("h1").textContent;
const prose = document.querySelector(".prose");

/** The entry's text without figures and controls, and the nodes it is from. */
function read() {
  const walker = document.createTreeWalker(
    prose,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    node =>
      node.nodeType === Node.TEXT_NODE
        ? NodeFilter.FILTER_ACCEPT
        : node.matches(SKIP)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_SKIP,
  );
  const parts = [];
  let text = "";
  while (walker.nextNode()) {
    const node = walker.currentNode;
    parts.push({ node, start: text.length });
    text += node.data;
  }
  return { parts, ...model.flatten(text) };
}

function rangeOf({ parts }, { start, end }) {
  const first = parts.findLast(part => part.start <= start);
  const last = parts.findLast(part => part.start < end);
  const range = document.createRange();
  range.setStart(first.node, start - first.start);
  range.setEnd(last.node, end - last.start);
  return range;
}

/** What the reader has selected in the entry, or null. */
function selected() {
  const selection = getSelection();
  if (selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!range.intersectsNode(prose)) return null;
  const book = read();
  const inside = book.parts.filter(({ node }) => range.intersectsNode(node));
  if (inside.length === 0) return null;
  const [first, last] = [inside[0], inside.at(-1)];
  const from = first.node === range.startContainer ? range.startOffset : 0;
  const to =
    last.node === range.endContainer ? range.endOffset : last.node.length;
  return model.anchor(book, first.start + from, last.start + to);
}

let placed = [];

function paint() {
  if (!CSS.highlights) return;
  const ranges = wanted =>
    placed
      .filter(({ note, range }) => range && Boolean(note.note) === wanted)
      .map(({ range }) => range);
  CSS.highlights.set("grimoire-mark", new Highlight(...ranges(false)));
  CSS.highlights.set("grimoire-note", new Highlight(...ranges(true)));
}

function jump(id) {
  const range = placed.find(({ note }) => note.id === id)?.range;
  if (!range) return;
  const near = range.startContainer.parentElement;
  for (let box = near; box; box = box.parentElement) {
    if (box.localName === "details") box.open = true;
  }
  if (!range.getClientRects().length) {
    document.querySelector('[data-view-set="read"]')?.click();
  }
  scrollTo({
    top: scrollY + range.getBoundingClientRect().top - innerHeight * 0.3,
  });
}

const make = passage => ({
  id: crypto.randomUUID(),
  url,
  title,
  quote: "",
  before: "",
  after: "",
  ...passage,
  note: "",
  created: Date.now(),
  edited: Date.now(),
  lost: false,
});

const add = el(
  "button",
  {
    type: "button",
    class: "button",
    onclick: () => edit(make(), { fresh: true }),
  },
  "Add a note on this entry",
);
const list = el("ul", { class: "annots" });
const hint = el("p", { class: "quiet" });
const section = el(
  "section",
  { class: "mine", id: "your-notes", "aria-labelledby": "your-notes-title" },
  el("h2", { class: "label", id: "your-notes-title" }, "Your notes"),
  hint,
  list,
  el(
    "p",
    { class: "actions" },
    add,
    el("a", { href: store.href("notes/") }, "All your notes"),
  ),
);
const count = el("a", { href: "#your-notes", hidden: true });
document.querySelector(".finish").before(section);
document.querySelector(".page__meta").append(count);

async function refresh() {
  let notes;
  try {
    notes = await db.of(url);
  } catch {
    hint.textContent = "This browser does not keep notes for this site.";
    add.hidden = true;
    return false;
  }
  const book = read();
  placed = notes.map(note => {
    const place = model.find(book, note);
    return { note, range: place && rangeOf(book, place), at: place?.start };
  });
  const moved = placed.filter(
    ({ note, range }) => note.quote && note.lost === Boolean(range),
  );
  if (moved.length) {
    await db.save(moved.map(({ note, range }) => ({ ...note, lost: !range })));
    return true;
  }
  placed.sort(
    (a, b) =>
      (a.at ?? Infinity) - (b.at ?? Infinity) ||
      a.note.created - b.note.created,
  );
  paint();
  list.replaceChildren(
    ...placed.map(({ note }) =>
      item(note, { href: HASH + note.id, onclick: () => jump(note.id) }),
    ),
  );
  hint.textContent = notes.length
    ? ""
    : "Select any text to highlight it or to add a note. Notes stay in this browser.";
  count.hidden = notes.length === 0;
  count.textContent = `${notes.length} ${notes.length === 1 ? "note" : "notes"} of yours`;
  return true;
}

async function highlight(passage, withNote) {
  const same = placed.find(
    ({ note }) =>
      note.quote === passage.quote &&
      note.before === passage.before &&
      note.after === passage.after,
  );
  getSelection().removeAllRanges();
  if (same) edit(same.note);
  else if (withNote) edit(make(passage), { fresh: true });
  else {
    await db
      .save([make(passage)])
      .catch(() => store.say("This browser did not save the highlight."));
  }
}

const choose = withNote => {
  const passage = selected();
  if (passage) highlight(passage, withNote);
};
const pick = el(
  "div",
  {
    class: "pick",
    role: "toolbar",
    "aria-label": "Selected text",
    hidden: true,
    onpointerdown: event => event.preventDefault(),
  },
  el(
    "button",
    { type: "button", onclick: () => choose(false) },
    "Highlight ",
    el("kbd", {}, "h"),
  ),
  el(
    "button",
    { type: "button", onclick: () => choose(true) },
    "Add a note ",
    el("kbd", {}, "n"),
  ),
);
document.body.append(pick);

function offer() {
  pick.hidden = !selected();
  if (pick.hidden) return;
  const box = getSelection().getRangeAt(0).getBoundingClientRect();
  const { width, height } = pick.getBoundingClientRect();
  const room = innerHeight - box.bottom > height + 90;
  const top = room ? box.bottom + 12 : Math.max(70, box.top - height - 12);
  const left = Math.min(Math.max(12, box.left), innerWidth - width - 12);
  pick.style.top = `${scrollY + top}px`;
  pick.style.left = `${left}px`;
}

let timer;
document.addEventListener("selectionchange", () => {
  clearTimeout(timer);
  if (getSelection().isCollapsed) pick.hidden = true;
  else timer = setTimeout(offer, 200);
});

document.addEventListener("keydown", event => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key !== "h" && event.key !== "n") return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
  if (document.querySelector("dialog[open]")) return;
  const passage = selected();
  if (!passage) return;
  event.preventDefault();
  highlight(passage, event.key === "n");
});

prose.addEventListener("click", event => {
  if (event.target.closest("a, button, summary")) return;
  if (!getSelection().isCollapsed) return;
  const { clientX: x, clientY: y } = event;
  const hit = placed
    .filter(({ range }) =>
      [...(range?.getClientRects() ?? [])].some(
        box =>
          x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
      ),
    )
    .toSorted((a, b) => a.note.quote.length - b.note.quote.length)[0];
  if (hit) edit(hit.note);
});

db.subscribe(refresh);
await refresh();
if (location.hash.startsWith(HASH)) jump(location.hash.slice(HASH.length));
