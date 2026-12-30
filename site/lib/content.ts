/**
 * Loads `content/` into a page tree. The contract it implements is
 * `docs/structure.md`: a README is the index of its directory, and the order of
 * the links to its children is the reading order. A directory in
 * `content/booklets/` is a booklet, outside the handbook's tree.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { parse as parseYaml } from "yaml";

import type { Content, Frontmatter, Page, Part, SourcePage } from "./types.ts";
import { pageUrl } from "./urls.ts";

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** Splits a Markdown source into frontmatter data and body. */
export function parseSource(raw: string): {
  data: Frontmatter | null;
  body: string;
  bodyLine: number;
  error: string | null;
} {
  const match = FRONTMATTER.exec(raw);
  if (!match) return { data: null, body: raw, bodyLine: 1, error: null };
  const bodyLine = match[0].split("\n").length;
  try {
    const data = parseYaml(match[1]) ?? {};
    return { data, body: raw.slice(match[0].length), bodyLine, error: null };
  } catch (error) {
    return {
      data: null,
      body: raw.slice(match[0].length),
      bodyLine,
      error: (error as Error).message,
    };
  }
}

/** Markdown links in source order, skipping fenced code and `Generic[T](x)`. */
export function extractLinks(body: string) {
  const links: { href: string; line: number }[] = [];
  let fence: { char: string; length: number } | null = null;
  body.split("\n").forEach((line, index) => {
    const marker = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})/.exec(line);
    if (marker) {
      const [char] = marker[1];
      if (!fence) fence = { char, length: marker[1].length };
      else if (char === fence.char && marker[1].length >= fence.length) {
        fence = null;
      }
      return;
    }
    if (fence) return;
    const pattern = /!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
    const text = line.replace(/(`+)(.+?)\1(?!`)/g, span =>
      /\w\[[^\]]*\]\(/.test(span) ? "" : span,
    );
    for (const match of text.matchAll(pattern)) {
      links.push({ href: match[1], line: index + 1 });
    }
  });
  return links;
}

async function walk(dir: string, base = ""): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...(await walk(path.join(dir, entry.name), rel)));
    } else {
      out.push(rel);
    }
  }
  return out;
}

function kindOf(file: string): Page["kind"] {
  if (file === "README.md") return "home";
  const isIndex = path.posix.basename(file) === "README.md";
  if (file.startsWith("booklets/")) return isIndex ? "booklet" : "chapter";
  return isIndex ? "section" : "entry";
}

const BOOKLET_CODE = /^booklets\/[^/]+\/code\//;

export async function loadContent(contentDir: string): Promise<Content> {
  const files = (await walk(contentDir)).toSorted();
  const pages = new Map<string, SourcePage>();
  const assets: string[] = [];

  for (const file of files) {
    if (!file.endsWith(".md") || BOOKLET_CODE.test(file)) {
      assets.push(file);
      continue;
    }
    const raw = await readFile(path.join(contentDir, file), "utf8");
    const { data, body, bodyLine, error } = parseSource(raw);
    pages.set(file, {
      file,
      url: pageUrl(file),
      kind: kindOf(file),
      data: data ?? {},
      hasFrontmatter: data !== null,
      frontmatterError: error,
      body,
      bodyLine,
      children: [],
      unlisted: [],
      parent: null,
      requires: [],
      referencedBy: [],
    });
  }

  for (const page of pages.values()) {
    if (page.kind === "entry" || page.kind === "chapter") continue;
    const dir = path.posix.dirname(page.file);
    const inDir = (file: string) => path.posix.dirname(file) === dir;
    const candidates = new Set<string>();
    for (const file of pages.keys()) {
      if (file === page.file) continue;
      const isChildEntry = inDir(file);
      const isChildSection =
        path.posix.basename(file) === "README.md" &&
        path.posix.dirname(path.posix.dirname(file)) === dir &&
        path.posix.dirname(file) !== dir;
      if (isChildEntry || isChildSection) candidates.add(file);
    }
    for (const { href } of extractLinks(page.body)) {
      const target = path.posix.normalize(
        path.posix.join(dir, href.split("#")[0]),
      );
      if (candidates.has(target)) {
        candidates.delete(target);
        page.children.push(pages.get(target)!);
      }
    }
    page.unlisted = [...candidates].toSorted();
    for (const file of page.unlisted) page.children.push(pages.get(file)!);
    for (const child of page.children) child.parent = page;
  }

  const root = pages.get("README.md");
  const order: SourcePage[] = [];
  const visit = (page: SourcePage) => {
    order.push(page);
    (page.children as SourcePage[]).forEach(visit);
  };
  if (root) visit(root);
  const booklets = [...pages.values()].filter(page => page.kind === "booklet");
  booklets.forEach(visit);
  for (const page of pages.values()) {
    if (!order.includes(page)) order.push(page);
  }

  linkEntries(pages, order);
  return { pages, order, booklets, assets, root };
}

/**
 * Removes the booklets that are not `reviewed`, with their files. A booklet is
 * published whole, so a link to an unfinished one fails the build.
 */
export function dropDrafts(content: Content) {
  const drafts = content.booklets.filter(
    booklet => booklet.data.status !== "reviewed",
  );
  const kept = (file: string) =>
    !drafts.some(({ file: index }) =>
      file.startsWith(`${path.posix.dirname(index)}/`),
    );
  for (const file of content.pages.keys()) {
    if (!kept(file)) content.pages.delete(file);
  }
  content.order = content.order.filter(page => kept(page.file));
  content.booklets = content.booklets.filter(page => kept(page.file));
  content.assets = content.assets.filter(kept);
}

/** A booklet's chapters under the `##` headings of its index. */
export function partsOf(booklet: Page): Part[] {
  const lines = booklet.body.split("\n");
  const left = new Set(booklet.children);
  const parts: Part[] = [];
  for (const { href, line } of extractLinks(booklet.body)) {
    const file = path.posix.join(
      path.posix.dirname(booklet.file),
      href.split("#")[0],
    );
    const chapter = [...left].find(child => child.file === file);
    if (!chapter) continue;
    left.delete(chapter);
    const heading = lines.slice(0, line).findLast(row => row.startsWith("## "));
    const title = heading?.slice(3).trim() ?? "";
    if (parts.at(-1)?.title !== title) parts.push({ title, chapters: [] });
    parts.at(-1)!.chapters.push(chapter);
  }
  return parts;
}

/** The page a content-relative link from `page` names, if there is one. */
export function resolveLink<P extends Page>(
  pages: Map<string, P>,
  page: Page,
  href: unknown,
) {
  const dir = path.posix.dirname(page.file);
  return pages.get(
    path.posix.normalize(path.posix.join(dir, String(href).split("#")[0])),
  );
}

/**
 * Fills each page's cross-references (`docs/authoring.md#cross-references`):
 * `requires` is the entries it names as prerequisites, and `referencedBy` is
 * the entries that link to it or require it, in reading order.
 */
function linkEntries(pages: Map<string, SourcePage>, order: SourcePage[]) {
  for (const page of order) {
    if (page.kind !== "entry") continue;
    const required = Array.isArray(page.data.requires)
      ? page.data.requires
      : [];
    for (const href of required) {
      const target = resolveLink(pages, page, href);
      if (target?.kind === "entry" && target !== page) {
        if (!page.requires.includes(target)) page.requires.push(target);
      }
    }
    const linked = extractLinks(page.body).map(link => link.href);
    for (const href of [...required, ...linked]) {
      if (/^[a-z][a-z0-9+.-]*:|^#/i.test(String(href))) continue;
      const target = resolveLink(pages, page, href);
      if (target?.kind !== "entry" || target === page) continue;
      if (!target.referencedBy.includes(page)) target.referencedBy.push(page);
    }
  }
}

/**
 * The names an entry is the home of beyond its title: its `aliases`, and the
 * `terms` it defines, each pointing at one of its headings.
 */
export function namesOf(page: Pick<Page, "data">) {
  const { aliases, terms } = page.data;
  const names = (Array.isArray(aliases) ? aliases : [])
    .filter(alias => typeof alias === "string" && alias.trim())
    .map(alias => ({ name: alias.trim(), anchor: "" }));
  if (terms && typeof terms === "object" && !Array.isArray(terms)) {
    for (const [name, anchor] of Object.entries(terms)) {
      if (typeof anchor === "string") names.push({ name, anchor });
    }
  }
  return names;
}

export const TERMS_FILE = "terms.md";

type TermRow = { name: string; href: string; home: string };

/**
 * Builds the generated index of terms: every title, alias, and term, in
 * alphabetical order, linked to its home. Returns `null` when a file already
 * owns the path or there is nothing to list.
 */
export function termsPage({
  pages,
  order,
  root,
}: Pick<Content, "pages" | "order" | "root">): SourcePage | null {
  if (!root || pages.has(TERMS_FILE)) return null;
  const rows: TermRow[] = [];
  for (const page of order) {
    if (page.kind !== "entry" || typeof page.data.title !== "string") continue;
    rows.push({ name: page.data.title, href: `./${page.file}`, home: "" });
    for (const { name, anchor } of namesOf(page)) {
      rows.push({
        name,
        href: `./${page.file}${anchor}`,
        home: page.data.title,
      });
    }
  }
  if (rows.length === 0) return null;
  const key = (row: TermRow) => row.name.toLowerCase();
  rows.sort((a, b) => key(a).localeCompare(key(b)));
  const groups = new Map<string, TermRow[]>();
  for (const row of rows) {
    const first = row.name[0].toUpperCase();
    const letter = /[A-Z]/.test(first) ? first : "0–9";
    if (!groups.has(letter)) groups.set(letter, []);
    groups.get(letter)!.push(row);
  }
  const title = "Index of Terms";
  const summary =
    "Every name the handbook knows a topic by, and the entry that is its home.";
  const sections = [...groups]
    .map(([letter, items]) => {
      const lines = items.map(
        row =>
          `- [${row.name}](${row.href})${row.home ? ` — in ${row.home}` : ""}`,
      );
      return `## ${letter}\n\n${lines.join("\n")}`;
    })
    .join("\n\n");
  return {
    file: TERMS_FILE,
    url: pageUrl(TERMS_FILE),
    kind: "section",
    generated: true,
    data: { title, summary },
    hasFrontmatter: true,
    frontmatterError: null,
    body: `# ${title}\n\n${sections}\n`,
    bodyLine: 1,
    children: [],
    unlisted: [],
    parent: root,
    requires: [],
    referencedBy: [],
  };
}

/** Ancestors from the home page down to (excluding) `page`. */
export function ancestors(page: Page) {
  const chain: Page[] = [];
  for (let node = page.parent; node; node = node.parent) chain.unshift(node);
  return chain;
}
