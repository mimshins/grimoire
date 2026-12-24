/**
 * Pure checks behind `pnpm check:content`. Each returns a list of issues
 * (`{ line, message, level? }`); `scripts/check.mjs` does the file walking and
 * reporting.
 */
import { parseChartSpec } from "../../site/lib/chart.mjs";
import { namesOf } from "../../site/lib/content.mjs";
import { FIGURE_FENCES, parseFigureSpec } from "../../site/lib/markdown.mjs";
import { slugify } from "../../site/lib/urls.mjs";
import {
  ENTRY_TYPES,
  ISO_DATE,
  KEBAB,
  STALE_AFTER_DAYS,
  STATUSES,
  SUMMARY_MAX,
  TYPE_FIELDS,
  UNRESOLVED,
} from "./contract.mjs";

const CAPTION_LINE = /^[_*]Figure:\s*\S/;

function plain(heading) {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_]/g, "")
    .trim();
}

/**
 * Scans a Markdown body once, outside fenced code: headings, fences (with the
 * first non-blank line after each), and footnote references and definitions.
 * `offset` turns body lines into file lines.
 */
export function scan(body, offset = 0) {
  const lines = body.split("\n");
  const headings = [];
  const fences = [];
  const refs = new Map();
  const defs = new Map();
  const prose = [];
  let open = null;

  lines.forEach((line, index) => {
    const number = index + 1 + offset;
    const marker = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(line);
    if (open) {
      if (
        marker &&
        marker[1][0] === open.char &&
        marker[1].length >= open.length &&
        !marker[2]
      ) {
        const after = lines.slice(index + 1).find(next => next.trim() !== "");
        fences.push({ ...open.fence, after: after ?? "" });
        open = null;
      } else {
        open.fence.content += `${line}\n`;
      }
      return;
    }
    if (marker) {
      open = {
        char: marker[1][0],
        length: marker[1].length,
        fence: { lang: marker[2].toLowerCase(), line: number, content: "" },
      };
      return;
    }
    prose.push({ line: number, text: line });
    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      headings.push({
        depth: heading[1].length,
        text: plain(heading[2]),
        line: number,
      });
    }
    const definition = /^\[\^([^\]]+)\]:/.exec(line);
    if (definition) defs.set(definition[1], number);
    for (const match of line.matchAll(/\[\^([^\]]+)\](?!:)/g)) {
      if (!refs.has(match[1])) refs.set(match[1], number);
    }
  });

  return { headings, fences, refs, defs, prose };
}

/** Anchor slugs a Markdown body exposes, as GitHub and the site compute them. */
export function anchors(body) {
  const seen = new Map();
  return new Set(scan(body).headings.map(item => slugify(item.text, seen)));
}

/** Frontmatter and title rules shared by every content page. */
export function checkPageBasics(page, scanned) {
  const issues = [];
  const add = (message, line = 1) => issues.push({ line, message });
  if (!page.hasFrontmatter) {
    add("missing frontmatter");
    return issues;
  }
  if (page.frontmatterError) add(`frontmatter: ${page.frontmatterError}`);
  const { title, summary } = page.data;
  if (typeof title !== "string" || !title.trim()) add("title is required");
  if (typeof summary !== "string" || !summary.trim()) {
    add("summary is required");
  } else if (summary.length > SUMMARY_MAX) {
    add(`summary is ${summary.length} characters; keep it to ${SUMMARY_MAX}`);
  }
  const h1 = scanned.headings.filter(item => item.depth === 1);
  if (h1.length !== 1) {
    add(`expected exactly one "# " title heading, found ${h1.length}`);
  } else if (typeof title === "string" && h1[0].text !== title) {
    add(`the "# " heading must match the title "${title}"`, h1[0].line);
  }
  return issues;
}

/** Rules for an entry: frontmatter, sections, sources, and status. */
export function checkEntry(page, scanned, { today = new Date() } = {}) {
  const issues = [];
  const add = (message, line = 1, level = "error") =>
    issues.push({ line, message, level });
  const { type, status, tags } = page.data;
  const verified = page.data["last-verified"];
  const name = page.file.split("/").pop().replace(/\.md$/, "");

  if (!KEBAB.test(name)) add("file names are kebab-case");
  if (!STATUSES.includes(status)) {
    add(`status must be one of: ${STATUSES.join(", ")}`);
  }
  if (!Array.isArray(tags) || tags.length === 0) {
    add("tags must be a non-empty list");
  } else {
    for (const tag of tags) {
      if (typeof tag !== "string" || !KEBAB.test(tag)) {
        add(`tag "${tag}" must be kebab-case`);
      }
    }
  }
  const date =
    verified instanceof Date ? verified.toISOString().slice(0, 10) : verified;
  if (
    typeof date !== "string" ||
    !ISO_DATE.test(date) ||
    Number.isNaN(Date.parse(date))
  ) {
    add("last-verified must be a date (YYYY-MM-DD)");
  } else {
    const age = (today - new Date(date)) / 86_400_000;
    if (age < -1) add("last-verified is in the future");
    if (age > STALE_AFTER_DAYS) {
      add(
        `last verified ${Math.floor(age)} days ago; re-verify it`,
        1,
        "warning",
      );
    }
  }

  const sections = ENTRY_TYPES[type];
  if (!sections) {
    add(`type must be one of: ${Object.keys(ENTRY_TYPES).join(", ")}`);
    return issues;
  }
  for (const field of TYPE_FIELDS[type] ?? []) {
    const value = page.data[field.name];
    if (typeof value !== "string" || !value.trim()) {
      add(`${field.name} is required for a ${type} entry: ${field.hint}`);
    }
  }
  const allowed = sections.map(section => section.title);
  const found = scanned.headings.filter(item => item.depth === 2);
  let cursor = -1;
  for (const heading of found) {
    const index = allowed.indexOf(heading.text);
    if (index === -1) {
      add(
        `"## ${heading.text}" is not a section of a ${type} entry`,
        heading.line,
      );
    } else if (index <= cursor) {
      add(`"## ${heading.text}" is out of order or repeated`, heading.line);
    } else {
      cursor = index;
    }
  }
  for (const section of sections) {
    if (section.required && !found.some(item => item.text === section.title)) {
      add(`missing required section "## ${section.title}"`);
    }
  }
  for (const { title, subsections } of sections) {
    const start = found.findIndex(item => item.text === title);
    if (!subsections || start === -1) continue;
    const from = found[start].line;
    const to = found[start + 1]?.line ?? Infinity;
    const count = scanned.headings.filter(
      item => item.depth === 3 && item.line > from && item.line < to,
    ).length;
    if (count !== subsections) {
      add(
        `"## ${title}" needs exactly ${subsections} "###" headings, found ${count}`,
        from,
      );
    }
  }

  if (scanned.defs.size === 0)
    add("Sources needs at least one footnote source");
  for (const [key, line] of scanned.defs) {
    if (!scanned.refs.has(key)) add(`source [^${key}] is never cited`, line);
  }
  for (const [key, line] of scanned.refs) {
    if (!scanned.defs.has(key)) add(`citation [^${key}] has no source`, line);
  }

  if (status === "reviewed") {
    for (const { line, text } of scanned.prose) {
      if (UNRESOLVED.test(text)) {
        add("a reviewed entry cannot carry [unverified] or TODO markers", line);
      }
    }
  }
  return issues;
}

/** Rules for figure fences: a caption, a valid spec, and alt text. */
export function checkFigures(scanned, { figures }) {
  const issues = [];
  const add = (message, line) => issues.push({ line, message });
  for (const fence of scanned.fences) {
    if (!FIGURE_FENCES.includes(fence.lang)) continue;
    if (!CAPTION_LINE.test(fence.after.trim())) {
      add(
        'a figure needs a caption: "_Figure: …_" on the next line',
        fence.line,
      );
    }
    if (fence.lang === "mermaid") {
      for (const key of ["accTitle", "accDescr"]) {
        if (!new RegExp(`^\\s*${key}\\b`, "m").test(fence.content)) {
          add(`a diagram needs ${key} (its text alternative)`, fence.line);
        }
      }
    }
    if (fence.lang === "chart") {
      for (const error of parseChartSpec(fence.content).errors) {
        add(`chart: ${error}`, fence.line);
      }
    }
    if (fence.lang === "figure") {
      const { spec, errors } = parseFigureSpec(fence.content);
      for (const error of errors) add(`figure: ${error}`, fence.line);
      if (spec && !figures.has(spec.name)) {
        add(
          `figure: no module at site/assets/figures/${spec.name}.js`,
          fence.line,
        );
      }
    }
  }
  return issues;
}

/**
 * Rules for an entry's cross-reference fields (`docs/authoring.md`):
 * `aliases`, `terms`, and `requires`.
 *
 * @param {object} page
 * @param {object} context
 * @param {Set<string>} context.anchors The entry's own heading slugs.
 * @param {(href: string) => object | undefined} context.resolve Finds the
 *   page a content-relative path names.
 */
export function checkReferences(page, { anchors: own, resolve }) {
  const issues = [];
  const add = message => issues.push({ line: 1, message });
  const { aliases, terms, requires } = page.data;

  if (aliases !== undefined) {
    const valid =
      Array.isArray(aliases) &&
      aliases.every(alias => typeof alias === "string" && alias.trim());
    if (!valid) add("aliases must be a list of names");
  }

  if (terms !== undefined) {
    if (!terms || typeof terms !== "object" || Array.isArray(terms)) {
      add('terms must map a name to a heading: "B-tree": "#b-trees"');
    } else {
      for (const [name, anchor] of Object.entries(terms)) {
        if (typeof anchor !== "string" || !anchor.startsWith("#")) {
          add(`term "${name}" must point to a heading, like "#b-trees"`);
        } else if (!own.has(anchor.slice(1))) {
          add(
            `term "${name}" points to ${anchor}, which is not a heading here`,
          );
        }
      }
    }
  }

  if (requires !== undefined) {
    if (!Array.isArray(requires)) {
      add("requires must be a list of relative paths to entries");
    } else {
      for (const href of requires) {
        const target = typeof href === "string" ? resolve(href) : undefined;
        if (!target || target.kind !== "entry") {
          add(`requires: ${href} is not an entry`);
        } else if (target === page) {
          add("requires: an entry cannot require itself");
        }
      }
    }
  }
  return issues;
}

/**
 * One home per name: a title, alias, or term may belong to one entry only.
 * Returns an issue for every later claim on a name already taken.
 *
 * @param {object[]} entries Entries in reading order.
 */
export function checkNameOwners(entries) {
  const issues = [];
  const owners = new Map();
  const claim = (page, name) => {
    const key = name.toLowerCase().replace(/\s+/g, " ").trim();
    const owner = owners.get(key);
    if (!owner) owners.set(key, page);
    else if (owner !== page) {
      issues.push({
        file: page.file,
        line: 1,
        message: `"${name}" already names ${owner.file}; a name has one home`,
      });
    }
  };
  for (const page of entries) {
    if (typeof page.data.title === "string") claim(page, page.data.title);
  }
  for (const page of entries) {
    for (const { name } of namesOf(page)) claim(page, name);
  }
  return issues;
}

/**
 * Finds a cycle in `requires`, as the list of files that form it.
 *
 * @param {object[]} entries Entries with `requires` resolved to pages.
 * @returns {string[] | null}
 */
export function findRequireCycle(entries) {
  const state = new Map();
  const trail = [];
  const visit = page => {
    if (state.get(page) === "done") return null;
    if (state.get(page) === "open") {
      return [...trail.slice(trail.indexOf(page)), page].map(item => item.file);
    }
    state.set(page, "open");
    trail.push(page);
    for (const next of page.requires ?? []) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    trail.pop();
    state.set(page, "done");
    return null;
  };
  for (const page of entries) {
    const cycle = visit(page);
    if (cycle) return cycle;
  }
  return null;
}
