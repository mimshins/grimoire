/**
 * Pure checks behind `pnpm check:content`. Each returns a list of issues
 * (`{ line, message, level? }`); `scripts/check.ts` does the file walking and
 * reporting.
 */
import { parseChartSpec } from "../../site/lib/chart.ts";
import { namesOf } from "../../site/lib/content.ts";
import { FIGURE_FENCES, parseFigureSpec } from "../../site/lib/markdown.ts";
import type { Page, SourcePage } from "../../site/lib/types.ts";
import { slugify } from "../../site/lib/urls.ts";
import {
  CHAPTER_TYPES,
  DRAWING_MAX,
  ENTRY_TYPES,
  ISO_DATE,
  KEBAB,
  type Sections,
  STALE_AFTER_DAYS,
  STATUSES,
  SUMMARY_MAX,
  TYPE_FIELDS,
  UNRESOLVED,
} from "./contract.ts";

export type Issue = { line: number; message: string; level?: string };
type Fence = { lang: string; line: number; content: string; after: string };
type Scanned = {
  headings: { depth: number; text: string; line: number }[];
  fences: Fence[];
  /** The first line of every footnote citation, and of every source. */
  refs: Map<string, number>;
  defs: Map<string, number>;
  prose: { line: number; text: string }[];
};

const CAPTION_LINE = /^[_*]Figure:\s*\S/;
/** Outside Latin-1, the box and block characters, and the arrows ↑ and ↓. */
const NOT_IN_MONO = /[^\n -~\u00a0-\u00ff\u2191\u2193\u2500-\u259f]/gu;

function plain(heading: string) {
  return heading
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]|(?<!\w)_|_(?!\w)/g, "")
    .trim();
}

/**
 * Scans a Markdown body once, outside fenced code: headings, fences (with the
 * first non-blank line after each), and footnote references and definitions.
 * `offset` turns body lines into file lines.
 */
export function scan(body: string, offset = 0): Scanned {
  const lines = body.split("\n");
  const headings: Scanned["headings"] = [];
  const fences: Scanned["fences"] = [];
  const refs: Scanned["refs"] = new Map();
  const defs: Scanned["defs"] = new Map();
  const prose: Scanned["prose"] = [];
  let open: {
    char: string;
    length: number;
    fence: Omit<Fence, "after">;
  } | null = null;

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

/** A page that names an experiment script needs that script to exist. */
export function checkExperiments(
  body: string,
  { scripts, offset = 0 }: { scripts: Set<string>; offset?: number },
) {
  return body.split("\n").flatMap((text, index): Issue[] =>
    [...text.matchAll(/scripts\/experiments\/([\w-]+\.ts)/g)]
      .filter(([, name]) => !scripts.has(name))
      .map(([file]) => ({
        line: index + 1 + offset,
        message: `no such script: ${file}`,
      })),
  );
}

/** Anchor slugs a Markdown body exposes, as GitHub and the site compute them. */
export function anchors(body: string) {
  const seen = new Map<string, number>();
  return new Set(scan(body).headings.map(item => slugify(item.text, seen)));
}

/** Frontmatter and title rules shared by every content page. */
export function checkPageBasics(
  page: Pick<SourcePage, "data" | "hasFrontmatter" | "frontmatterError">,
  scanned: Scanned,
) {
  const issues: Issue[] = [];
  const add = (message: string, line = 1) => issues.push({ line, message });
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

/**
 * Rules for an entry or a booklet's chapter: frontmatter, sections, sources,
 * and status.
 */
export function checkEntry(
  page: Pick<Page, "file" | "data"> & Partial<Pick<Page, "kind">>,
  scanned: Scanned,
  { today = new Date() } = {},
) {
  const issues: Issue[] = [];
  const add = (message: string, line = 1, level = "error") =>
    issues.push({ line, message, level });
  const { type = "", status = "", tags } = page.data;
  const verified = page.data["last-verified"];
  const name = page.file.split("/").pop()!.replace(/\.md$/, "");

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
    const age = (Number(today) - Number(new Date(date))) / 86_400_000;
    if (age < -1) add("last-verified is in the future");
    if (age > STALE_AFTER_DAYS) {
      add(
        `last verified ${Math.floor(age)} days ago; re-verify it`,
        1,
        "warning",
      );
    }
  }

  const types = page.kind === "chapter" ? CHAPTER_TYPES : ENTRY_TYPES;
  if (!Object.hasOwn(types, type)) {
    add(`type must be one of: ${Object.keys(types).join(", ")}`);
    return issues;
  }
  const found = scanned.headings.filter(item => item.depth === 2);
  const sections: Sections =
    types[type] ??
    [...new Set(found.map(item => item.text))].map(title => ({
      title,
      required: true,
    }));
  for (const field of TYPE_FIELDS[type] ?? []) {
    const value = page.data[field.name];
    if (typeof value !== "string" || !value.trim()) {
      add(`${field.name} is required for a ${type} entry: ${field.hint}`);
    }
  }
  const allowed = sections.map(section => section.title);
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

  if (scanned.defs.size === 0 && type !== "appendix")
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

/** Rules for a booklet's chapter beyond those of an entry. */
export function checkChapter(
  page: Pick<Page, "data">,
  scanned: Pick<Scanned, "fences">,
) {
  const issues: Issue[] = [];
  const add = (message: string, line = 1) => issues.push({ line, message });
  const { chapter, type, aliases, requires } = page.data;
  if (type === "appendix") {
    if (!/^[A-Z]$/.test(String(chapter))) {
      add("chapter must be the appendix's letter, like A");
    }
  } else if (!Number.isInteger(chapter) || Number(chapter) < 0) {
    add("chapter must be the chapter's number");
  }
  if (aliases !== undefined || requires !== undefined) {
    add("a chapter has no aliases or requires; those belong to entries");
  }
  for (const { lang, line, content, after } of scanned.fences) {
    if (lang === "figure") {
      add(
        "a booklet is printed, so it cannot hold an interactive figure",
        line,
      );
    }
    if (lang !== "text" || !CAPTION_LINE.test(after.trim())) continue;
    const longest = Math.max(
      ...content.split("\n").map(text => [...text].length),
    );
    if (longest > DRAWING_MAX) {
      add(
        `this drawing is ${longest} characters wide; keep it to ${DRAWING_MAX}, or a phone cannot show it whole`,
        line,
      );
    }
    const strange = new Set(content.match(NOT_IN_MONO));
    if (strange.size) {
      add(
        `the mono face cannot draw ${[...strange].join(" ")}, so the lines of this drawing will not meet`,
        line,
      );
    }
  }
  return issues;
}

/** Rules for a booklet's index, which lists its chapters and publishes it. */
export function checkBooklet(
  page: Pick<Page, "data" | "children">,
  scanned: Pick<Scanned, "prose">,
) {
  const issues: Issue[] = [];
  const add = (message: string, line = 1) => issues.push({ line, message });
  const { status = "" } = page.data;
  if (!STATUSES.includes(status)) {
    add(`status must be one of: ${STATUSES.join(", ")}`);
  }
  const names = page.children.map(child => String(child.data.chapter));
  names.forEach((name, index) => {
    if (names.indexOf(name) !== index) add(`two chapters are "${name}"`);
  });
  if (status !== "reviewed") return issues;
  if (page.children.length === 0) add("a published booklet needs chapters");
  for (const child of page.children) {
    if (child.data.status !== "reviewed") {
      add(`a booklet is published whole, and ${child.file} is not reviewed`);
    }
  }
  const first = scanned.prose.findIndex(({ text }) => text.startsWith("## "));
  for (const { line, text } of scanned.prose.slice(first)) {
    if (/^\s*[-*] (?!\[)/.test(text)) {
      add("a published booklet cannot list a planned chapter", line);
    }
  }
  return issues;
}

/** Rules for figure fences: a caption, a valid spec, and alt text. */
export function checkFigures(
  scanned: Pick<Scanned, "fences">,
  { figures }: { figures: Set<string> },
) {
  const issues: Issue[] = [];
  const add = (message: string, line: number) => issues.push({ line, message });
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
          `figure: no module at site/assets/figures/${spec.name}.ts`,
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
 */
export function checkReferences(
  page: object & Pick<Page, "data">,
  {
    anchors: own,
    resolve,
  }: {
    /** The entry's own heading slugs. */
    anchors: Set<string>;
    /** Finds the page a content-relative path names. */
    resolve: (href: string) => Pick<Page, "kind" | "data"> | undefined;
  },
) {
  const issues: Issue[] = [];
  const add = (message: string) => issues.push({ line: 1, message });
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
        if (!name) {
          add('a term has no name; YAML reads a bare NULL as nothing: "NULL"');
        } else if (typeof anchor !== "string" || !anchor.startsWith("#")) {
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

type Named = Pick<Page, "file" | "data">;

/**
 * One home per name: a title, alias, or term may belong to one entry only.
 * Returns an issue for every later claim on a name already taken.
 * `entries` are in reading order.
 */
export function checkNameOwners(entries: Named[]) {
  const issues: (Issue & { file: string })[] = [];
  const owners = new Map<string, Named>();
  const claim = (page: Named, name: string) => {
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

type Requiring = { file: string; requires: Requiring[] };

/** Finds a cycle in `requires`, as the list of files that form it. */
export function findRequireCycle(entries: Requiring[]) {
  const state = new Map<Requiring, "open" | "done">();
  const trail: Requiring[] = [];
  const visit = (page: Requiring): string[] | null => {
    if (state.get(page) === "done") return null;
    if (state.get(page) === "open") {
      return [...trail.slice(trail.indexOf(page)), page].map(item => item.file);
    }
    state.set(page, "open");
    trail.push(page);
    for (const next of page.requires) {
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
