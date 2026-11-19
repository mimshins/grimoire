/**
 * Loads `content/` into a page tree. The contract it implements is
 * `docs/structure.md`: a README is the index of its directory, and the order of
 * the links to its children is the reading order.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { parse as parseYaml } from "yaml";

import { pageUrl } from "./urls.mjs";

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** Splits a Markdown source into frontmatter data and body. */
export function parseSource(raw) {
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
      error: error.message,
    };
  }
}

/** Markdown links in source order, skipping fenced code blocks. */
export function extractLinks(body) {
  const links = [];
  let fence = null;
  body.split("\n").forEach((line, index) => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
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
    for (const match of line.matchAll(pattern)) {
      links.push({ href: match[1], line: index + 1 });
    }
  });
  return links;
}

async function walk(dir, base = "") {
  const out = [];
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

/**
 * @returns {Promise<{ pages: Map<string, object>, order: object[],
 *   assets: string[], root: object | undefined }>}
 *   `pages` is keyed by content-relative file path; `order` is the flattened
 *   reading order; `assets` are the non-Markdown files to copy as they are.
 */
export async function loadContent(contentDir) {
  const files = (await walk(contentDir)).sort();
  const pages = new Map();
  const assets = [];

  for (const file of files) {
    if (!file.endsWith(".md")) {
      assets.push(file);
      continue;
    }
    const raw = await readFile(path.join(contentDir, file), "utf8");
    const { data, body, bodyLine, error } = parseSource(raw);
    const isIndex = path.posix.basename(file) === "README.md";
    pages.set(file, {
      file,
      url: pageUrl(file),
      kind: file === "README.md" ? "home" : isIndex ? "section" : "entry",
      data: data ?? {},
      hasFrontmatter: data !== null,
      frontmatterError: error,
      body,
      bodyLine,
      children: [],
      unlisted: [],
      parent: null,
    });
  }

  for (const page of pages.values()) {
    if (page.kind === "entry") continue;
    const dir = path.posix.dirname(page.file);
    const inDir = file => path.posix.dirname(file) === dir;
    const candidates = new Set();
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
        page.children.push(pages.get(target));
      }
    }
    page.unlisted = [...candidates].sort();
    for (const file of page.unlisted) page.children.push(pages.get(file));
    for (const child of page.children) child.parent = page;
  }

  const root = pages.get("README.md");
  const order = [];
  const visit = page => {
    order.push(page);
    page.children.forEach(visit);
  };
  if (root) visit(root);
  for (const page of pages.values()) {
    if (!order.includes(page)) order.push(page);
  }

  return { pages, order, assets, root };
}

/** Ancestors from the home page down to (excluding) `page`. */
export function ancestors(page) {
  const chain = [];
  for (let node = page.parent; node; node = node.parent) chain.unshift(node);
  return chain;
}
