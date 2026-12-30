/**
 * Builds `content/` into the static site in `dist/`. The build is strict: an
 * unresolved link or an invalid figure spec fails it, so a broken page never
 * ships. Runtime code never reads from `.ai/`.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build as bundle } from "esbuild";
import {
  type BundledLanguage,
  bundledLanguages,
  createHighlighter,
} from "shiki";

import {
  clientData,
  createAtlas,
  isBuildInput,
  parsePaths,
  PATHS_FILE,
} from "./atlas.ts";
import { bindingOf, bookDocument, printUrl } from "./booklet.ts";
import { dropDrafts, loadContent, termsPage } from "./content.ts";
import { sceneOf } from "./covers.ts";
import { renderPage } from "./layout.ts";
import { createMarkdown, fenceLanguages, THEMES } from "./markdown.ts";
import { generatedPages, lostPage, pageBody } from "./pages.ts";
import { isPersonal, SHARE_CARD, SITE_URL, sitemap } from "./seo.ts";
import { missingGlyphs, shareCard } from "./share-card.ts";
import type { Content, Page, Rendered } from "./types.ts";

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
  "reader.css",
  "pages.css",
  "print.css",
];

/** Names of the interactive figure modules in `site/assets/figures/`. */
export async function listFigures() {
  const files = await readdir(path.join(ASSETS_DIR, "figures"));
  return new Set(
    files.filter(file => file.endsWith(".ts")).map(file => file.slice(0, -3)),
  );
}

/** Creates the renderer with only the grammars the content uses. */
export async function createRenderer(content: Content) {
  const highlighter = await createHighlighter({
    themes: Object.values(THEMES),
    langs: [],
  });
  const languages = new Set<string>();
  for (const page of content.pages.values()) {
    for (const lang of fenceLanguages(page.body)) languages.add(lang);
  }
  const known = [...languages].filter(
    (lang): lang is BundledLanguage => lang in bundledLanguages,
  );
  await highlighter.loadLanguage(...known);
  return createMarkdown({
    highlighter,
    pages: content.pages,
    assets: new Set(content.assets),
    figures: await listFigures(),
  });
}

/** The learning paths; a handbook without the file has none. */
export async function loadPaths(content: Content) {
  if (!content.assets.includes(PATHS_FILE)) return { paths: [], errors: [] };
  const source = await readFile(path.join(CONTENT_DIR, PATHS_FILE), "utf8");
  return parsePaths(source, content.pages);
}

/** The day of the last commit to each content file; none before the first. */
function lastCommits() {
  const log = execFileSync(
    "git",
    ["log", "--format=%x00%cs", "--name-only", "--relative", "--", "."],
    { cwd: CONTENT_DIR, encoding: "utf8" },
  );
  const dates = new Map<string, string>();
  for (const commit of log.split("\0").slice(1)) {
    const [date, ...files] = commit.split("\n").filter(Boolean);
    for (const file of files) if (!dates.has(file)) dates.set(file, date);
  }
  return dates;
}

async function readAll(dir: string, files: string[]) {
  return Promise.all(files.map(file => readFile(path.join(dir, file), "utf8")));
}

/** `drafts` includes the booklets that are not published yet; a preview always does. */
export async function build({ dev = false, drafts = false } = {}) {
  const content = await loadContent(CONTENT_DIR);
  if (!drafts && !dev) dropDrafts(content);
  const updated = lastCommits();
  for (const page of content.pages.values()) {
    page.updated = updated.get(page.file);
  }
  const terms = termsPage(content);
  if (terms) content.pages.set(terms.file, terms);
  const markdown = await createRenderer(content);
  const errors: string[] = [];

  if (!content.root) {
    return { pages: 0, errors: ["content/README.md is missing"] };
  }

  const rendered = new Map<Page, Rendered>();
  for (const page of content.pages.values()) {
    const output = await markdown.render(page);
    page.title = output.title ?? page.data.title;
    rendered.set(page, output);
    for (const error of output.errors) {
      errors.push(`content/${page.file}: ${error}`);
    }
    const missing = missingGlyphs(page);
    if (missing.length) {
      errors.push(
        `content/${page.file}: the display face cannot draw ${missing.join(" ")} in the title or summary`,
      );
    }
  }
  for (const { file, url, data } of content.booklets) {
    if (data.status === "reviewed" && !sceneOf(url)) {
      errors.push(`content/${file}: draw its cover in site/lib/covers.ts`);
    }
  }
  const { paths, errors: pathErrors } = await loadPaths(content);
  errors.push(...pathErrors.map(error => `content/${PATHS_FILE}: ${error}`));
  if (errors.length && !dev) return { pages: 0, errors };

  const atlas = createAtlas({ content, rendered, paths });
  const specials = generatedPages(content.root).filter(
    page => page.special !== "booklets" || content.booklets.length > 0,
  );
  const shelf = specials.find(page => page.special === "booklets");
  for (const booklet of content.booklets) booklet.parent = shelf!;
  const plain = { toc: [], words: 0, uses: { figures: new Set<string>() } };
  for (const page of specials) {
    rendered.set(page, { ...plain, html: pageBody(page, { atlas }) });
  }
  const homeOutput = rendered.get(content.root)!;
  rendered.set(content.root, {
    ...homeOutput,
    html: pageBody(content.root, { atlas, body: homeOutput.html }),
  });
  const generated = [...specials, ...(terms ? [terms] : [])];
  const site = {
    root: content.root,
    order: content.order,
    pages: content.pages,
    atlas,
    generated,
  };

  const styles = (await readAll(path.join(ASSETS_DIR, "styles"), STYLES)).join(
    "\n",
  );
  const bookStyles = await readFile(
    path.join(ASSETS_DIR, "styles/book.css"),
    "utf8",
  );
  await rm(DIST_DIR, { recursive: true, force: true });
  const scripts = path.join(DIST_DIR, "assets/scripts");
  await bundle({
    entryPoints: ["scripts/app.ts", "figures/*.ts"].map(file =>
      path.join(ASSETS_DIR, file),
    ),
    outbase: ASSETS_DIR,
    outdir: path.join(DIST_DIR, "assets"),
    chunkNames: "scripts/[name]-[hash]",
    bundle: true,
    splitting: true,
    minify: !dev,
    format: "esm",
    target: "es2022",
  });
  await cp(
    path.join(ROOT, "node_modules/@tanstack/db/LICENSE"),
    path.join(scripts, "tanstack-db.LICENSE"),
  );
  const figures = path.join(DIST_DIR, "assets/figures");
  const modules = await readAll(figures, (await readdir(figures)).toSorted());
  const version = createHash("sha1")
    .update(styles)
    .update(bookStyles)
    .update(await readFile(path.join(scripts, "app.js")))
    .update(modules.join("\n"))
    .digest("hex")
    .slice(0, 8);

  await writeFile(path.join(DIST_DIR, "assets/grimoire.css"), styles);
  if (atlas.booklets.length) {
    await writeFile(path.join(DIST_DIR, "assets/book.css"), bookStyles);
  }
  for (const booklet of atlas.booklets) {
    const { page } = booklet;
    const bound = new Map<Page, Rendered>();
    for (const part of [page, ...page.children]) {
      bound.set(part, await markdown.render(part, bindingOf(page, part)));
    }
    const target = path.join(DIST_DIR, printUrl(page), "index.html");
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, bookDocument({ booklet, bound, version }));
  }

  if ([...rendered.values()].some(output => output.uses.mermaid)) {
    const source = path.join(ROOT, "node_modules/mermaid/dist");
    const target = path.join(DIST_DIR, "assets/vendor/mermaid");
    const chunks = path.join(source, "chunks");
    const minified = (file: string) =>
      !file.endsWith(".map") && file !== path.join(chunks, "esm");
    await mkdir(target, { recursive: true });
    await cp(
      path.join(source, "mermaid.esm.min.mjs"),
      path.join(target, "mermaid.esm.min.mjs"),
    );
    for (const notice of ["LICENSE", "THIRD_PARTY_NOTICES"]) {
      await cp(path.join(source, "..", notice), path.join(target, notice));
    }
    await cp(chunks, path.join(target, "chunks"), {
      recursive: true,
      filter: minified,
    });
  }

  const fonts = path.join(DIST_DIR, "assets/fonts");
  await cp(path.join(ASSETS_DIR, "fonts"), fonts, { recursive: true });
  for (const family of ["geist", "geist-mono"]) {
    const source = path.join(ROOT, "node_modules/@fontsource-variable", family);
    await mkdir(path.join(fonts, family), { recursive: true });
    await cp(path.join(source, "LICENSE"), path.join(fonts, family, "OFL.txt"));
    for (const file of await readdir(path.join(source, "files"))) {
      if (
        !/-(latin|latin-ext|symbols2)-wght-(normal|italic)\.woff2$/.test(file)
      )
        continue;
      await cp(
        path.join(source, "files", file),
        path.join(fonts, family, file),
      );
    }
  }

  for (const file of content.assets.filter(asset => !isBuildInput(asset))) {
    const target = path.join(DIST_DIR, file);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(path.join(CONTENT_DIR, file), target);
  }

  for (const [page, output] of rendered) {
    const html = renderPage({ page, rendered: output, site, version, dev });
    const target = path.join(DIST_DIR, page.url, "index.html");
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, html);
    if (!dev && !isPersonal(page)) {
      await writeFile(
        path.join(path.dirname(target), SHARE_CARD),
        shareCard(page, atlas),
      );
    }
  }

  const lost = lostPage(content.root, dev ? "/" : new URL(SITE_URL).pathname);
  const nothing = { ...plain, html: pageBody(lost, { atlas }) };
  await writeFile(
    path.join(DIST_DIR, lost.url),
    renderPage({ page: lost, rendered: nothing, site, version, dev }),
  );

  await writeFile(
    path.join(DIST_DIR, "sitemap.xml"),
    sitemap([...rendered.keys()]),
  );
  const data = clientData({ atlas, content, rendered, generated });
  for (const [file, value] of Object.entries(data)) {
    await writeFile(path.join(DIST_DIR, file), JSON.stringify(value));
  }

  return { pages: rendered.size, errors };
}
