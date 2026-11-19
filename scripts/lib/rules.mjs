/**
 * Pure checks behind `pnpm check:content`. Each returns a list of issues
 * (`{ line, message, level? }`); `scripts/check.mjs` does the file walking and
 * reporting.
 */
import { parseChartSpec } from "../../site/lib/chart.mjs";
import { FIGURE_FENCES, parseFigureSpec } from "../../site/lib/markdown.mjs";
import { slugify } from "../../site/lib/urls.mjs";
import {
  ENTRY_TYPES,
  ISO_DATE,
  KEBAB,
  STALE_AFTER_DAYS,
  STATUSES,
  SUMMARY_MAX,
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
