/**
 * Builds `content/` into the static site in `dist/`. The build is strict: an
 * unresolved link or an invalid figure spec fails it, so a broken page never
 * ships. Runtime code never reads from `.ai/`.
 */
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { bundledLanguages, createHighlighter } from "shiki";

import { ancestors, loadContent, namesOf, termsPage } from "./content.mjs";
import { renderPage } from "./layout.mjs";
import { createMarkdown, fenceLanguages, THEMES } from "./markdown.mjs";

export const ROOT = path.resolve(fileURLToPath(import.meta.url), "../../..");
export const CONTENT_DIR = path.join(ROOT, "content");
export const DIST_DIR = path.join(ROOT, "dist");
export const ASSETS_DIR = path.join(ROOT, "site/assets");

const STYLES = [
  "fonts.css",
  "tokens.css",
  "base.css",
  "layout.css",
  "prose.css",
  "figures.css",
  "print.css",
];

/** Names of the interactive figure modules in `site/assets/figures/`. */
export async function listFigures() {
  const files = await readdir(path.join(ASSETS_DIR, "figures"));
  return new Set(
    files.filter(file => file.endsWith(".js")).map(file => file.slice(0, -3)),
  );
}

/** Creates the renderer with only the grammars the content uses. */
export async function createRenderer(content) {
  const highlighter = await createHighlighter({
    themes: Object.values(THEMES),
    langs: [],
  });
  const languages = new Set();
  for (const page of content.pages.values()) {
    for (const lang of fenceLanguages(page.body)) languages.add(lang);
  }
  const known = [...languages].filter(lang => lang in bundledLanguages);
  await highlighter.loadLanguage(...known);
  return createMarkdown({
    highlighter,
    pages: content.pages,
    assets: new Set(content.assets),
    figures: await listFigures(),
  });
}

async function readAll(dir, files) {
  return Promise.all(files.map(file => readFile(path.join(dir, file), "utf8")));
}

/**
 * @param {{ dev?: boolean }} [options]
 * @returns {Promise<{ pages: number, errors: string[] }>}
 */
export async function build({ dev = false } = {}) {
  const content = await loadContent(CONTENT_DIR);
  const terms = termsPage(content);
  if (terms) content.pages.set(terms.file, terms);
  const markdown = await createRenderer(content);
  const errors = [];

  if (!content.root) {
    return { pages: 0, errors: ["content/README.md is missing"] };
  }

  const rendered = new Map();
  for (const page of content.pages.values()) {
    const output = await markdown.render(page);
    page.title = output.title ?? page.data.title;
    rendered.set(page, output);
    for (const error of output.errors) {
      errors.push(`content/${page.file}: ${error}`);
    }
  }
  if (errors.length && !dev) return { pages: 0, errors };

  const styles = (await readAll(path.join(ASSETS_DIR, "styles"), STYLES)).join(
    "\n",
  );
  const scriptFiles = (await readdir(path.join(ASSETS_DIR, "scripts"))).sort();
  const scripts = await readAll(path.join(ASSETS_DIR, "scripts"), scriptFiles);
  const version = createHash("sha1")
    .update(styles)
    .update(scripts.join(""))
    .digest("hex")
    .slice(0, 8);

  await rm(DIST_DIR, { recursive: true, force: true });
  await mkdir(path.join(DIST_DIR, "assets"), { recursive: true });
  await writeFile(path.join(DIST_DIR, "assets/grimoire.css"), styles);
  await cp(
    path.join(ASSETS_DIR, "scripts"),
    path.join(DIST_DIR, "assets/scripts"),
    { recursive: true },
  );
  await cp(
    path.join(ASSETS_DIR, "figures"),
    path.join(DIST_DIR, "assets/figures"),
    { recursive: true },
  );

  if ([...rendered.values()].some(output => output.uses.mermaid)) {
    const source = path.join(ROOT, "node_modules/mermaid/dist");
    const target = path.join(DIST_DIR, "assets/vendor/mermaid");
    const noMaps = file => !file.endsWith(".map");
    await mkdir(target, { recursive: true });
    await cp(
      path.join(source, "mermaid.esm.min.mjs"),
      path.join(target, "mermaid.esm.min.mjs"),
    );
    await cp(
      path.join(source, "chunks/mermaid.esm.min"),
      path.join(target, "chunks/mermaid.esm.min"),
      { recursive: true, filter: noMaps },
    );
  }

  const fonts = path.join(DIST_DIR, "assets/fonts");
  await cp(path.join(ASSETS_DIR, "fonts"), fonts, { recursive: true });
  for (const family of ["geist", "geist-mono"]) {
    const source = path.join(ROOT, "node_modules/@fontsource-variable", family);
    await mkdir(path.join(fonts, family), { recursive: true });
    await cp(path.join(source, "LICENSE"), path.join(fonts, family, "OFL.txt"));
    for (const file of await readdir(path.join(source, "files"))) {
      if (!/-latin(-ext)?-wght-(normal|italic)\.woff2$/.test(file)) continue;
      await cp(
        path.join(source, "files", file),
        path.join(fonts, family, file),
      );
    }
  }

  for (const file of content.assets) {
    const target = path.join(DIST_DIR, file);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(path.join(CONTENT_DIR, file), target);
  }

  for (const [page, output] of rendered) {
    const html = renderPage({
      page,
      rendered: output,
      root: content.root,
      order: content.order,
      terms,
      version,
      dev,
    });
    const target = path.join(DIST_DIR, page.url, "index.html");
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, html);
  }

  const index = [...content.order, ...(terms ? [terms] : [])]
    .filter(page => page.kind !== "home")
    .map(page => ({
      url: page.url,
      title: page.title ?? page.file,
      summary: page.data.summary ?? "",
      section: ancestors(page)
        .filter(node => node.kind === "section")
        .map(node => node.title)
        .join(" › "),
      tags: page.data.tags ?? [],
      names: namesOf(page).map(item => item.name),
      headings: rendered.get(page).toc.map(item => item.text),
    }));
  await writeFile(
    path.join(DIST_DIR, "search-index.json"),
    JSON.stringify(index),
  );

  return { pages: rendered.size, errors };
}
