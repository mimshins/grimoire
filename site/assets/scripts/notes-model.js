/**
 * The rules of notes, without storage or a page: how a passage is remembered
 * and found again after its entry changed, and how notes are merged, checked,
 * and written as Markdown.
 */
const CONTEXT = 40;
/** A quote this long is found by itself; a shorter one needs its neighbors. */
const LONG = 32;
const NEIGHBORS = 8;

/** Collapses whitespace, and keeps where each character was. */
export function flatten(text) {
  const kept = [];
  const at = [];
  for (let i = 0; i < text.length; i += 1) {
    const char = /\s/.test(text[i]) ? " " : text[i];
    if (char === " " && kept.at(-1) === " ") continue;
    kept.push(char);
    at.push(i);
  }
  return { flat: kept.join(""), at };
}

/** What to remember of `start` to `end`, or null when it holds no text. */
export function anchor({ flat, at }, start, end) {
  let from = at.findIndex(position => position >= start);
  let to = at.findLastIndex(position => position < end) + 1;
  while (from < to && flat[from] === " ") from += 1;
  while (to > from && flat[to - 1] === " ") to -= 1;
  if (from < 0 || from >= to) return null;
  return {
    quote: flat.slice(from, to),
    before: flat.slice(Math.max(0, from - CONTEXT), from),
    after: flat.slice(to, to + CONTEXT),
  };
}

function shared(a, b) {
  let count = 0;
  while (count < a.length && count < b.length && a[count] === b[count]) {
    count += 1;
  }
  return count;
}

const reversed = text => [...text].toReversed().join("");

/** Where a remembered passage is now, or null when it is gone. */
export function find({ flat, at }, { quote, before, after }) {
  if (!quote) return null;
  let best = null;
  const back = reversed(before);
  for (
    let from = flat.indexOf(quote);
    from !== -1;
    from = flat.indexOf(quote, from + 1)
  ) {
    const to = from + quote.length;
    const score =
      shared(back, reversed(flat.slice(Math.max(0, from - CONTEXT), from))) +
      shared(after, flat.slice(to, to + CONTEXT));
    if (!best || score > best.score) best = { from, to, score };
  }
  const needed =
    quote.length >= LONG
      ? 0
      : Math.min(NEIGHBORS, before.length + after.length);
  if (!best || best.score < needed) return null;
  return { start: at[best.from], end: at[best.to - 1] + 1 };
}

/** The notes of `theirs` that `mine` lacks or holds in an older edit. */
export function newer(mine, theirs) {
  const edited = new Map(mine.map(note => [note.id, note.edited]));
  return theirs.filter(note => !(edited.get(note.id) >= note.edited));
}

const TEXTS = ["id", "url", "title", "quote", "before", "after", "note"];

/** Accepts the notes of a file only when each one has the expected shape. */
export function parseNotes(notes = []) {
  const sound = note =>
    note !== null &&
    typeof note === "object" &&
    TEXTS.every(key => typeof note[key] === "string") &&
    note.id !== "" &&
    Number.isFinite(note.created) &&
    Number.isFinite(note.edited);
  if (!Array.isArray(notes) || !notes.every(sound)) {
    throw new Error("The notes in this file are damaged.");
  }
  return notes.map(note => ({
    ...Object.fromEntries(TEXTS.map(key => [key, note[key]])),
    created: note.created,
    edited: note.edited,
    lost: note.lost === true,
  }));
}

/**
 * Notes by entry, in reading order. A note whose entry has left the handbook
 * keeps the title it was written under, at the end.
 */
export function groupNotes(notes, pages) {
  const groups = new Map();
  for (const page of pages) {
    if (page.kind === "entry") {
      groups.set(page.url, { ...page, known: true, notes: [] });
    }
  }
  for (const note of notes.toSorted((a, b) => a.created - b.created)) {
    if (!groups.has(note.url)) {
      groups.set(note.url, { url: note.url, title: note.title, notes: [] });
    }
    groups.get(note.url).notes.push(note);
  }
  return [...groups.values()].filter(group => group.notes.length);
}

export function toMarkdown(groups, hrefOf) {
  const parts = groups.map(group => {
    const title = group.known
      ? `[${group.title}](${hrefOf(group.url)})`
      : group.title;
    const notes = group.notes.map(({ quote, note }) =>
      [quote && `> ${quote}`, note].filter(Boolean).join("\n\n"),
    );
    return `## ${title}\n\n${notes.join("\n\n---\n\n")}\n`;
  });
  return `# Notes from Grimoire\n\n${parts.join("\n")}`;
}
