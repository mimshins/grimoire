/**
 * Booklets: the cover, the names of chapters, and the whole booklet as one
 * document, which `scripts/pdf.ts` prints. The document has what a book has: a
 * cover, a title page, contents, parts, chapter openers, running heads, and an
 * index. Contract: `docs/design.md#booklets`.
 */
import path from "node:path";

import { titleOf } from "./atlas.ts";
import { namesOf } from "./content.ts";
import { sceneSvg } from "./covers.ts";
import { type Binding, pageNumber } from "./markdown.ts";
import { AUTHOR, LICENSE_URL, SITE_URL } from "./seo.ts";
import type { Booklet, Page, Rendered } from "./types.ts";
import { escapeHtml, relativeUrl } from "./urls.ts";

/** Where the whole booklet is, as one page made for printing. */
export const printUrl = (booklet: Page) => `${booklet.url}print/`;

/** Where its PDF is. */
export const pdfUrl = (booklet: Page) =>
  `${booklet.url}${path.posix.basename(booklet.url)}.pdf`;

export const chapterLabel = ({ data: { chapter } }: Page) =>
  `${typeof chapter === "string" ? "Appendix" : "Chapter"} ${chapter}`;

/** Decoration: the title is always in the text beside it. */
export const cover = (booklet: Page) =>
  `<div class="cover" aria-hidden="true">${sceneSvg(booklet.url)}<span>grimoire</span><strong>${escapeHtml(titleOf(booklet))}</strong><span>${AUTHOR.name}</span></div>`;

const idOf = (page: Page) =>
  page.kind === "booklet" ? "preface" : path.posix.basename(page.url);

/** How `page` is rendered inside the booklet's document. */
export const bindingOf = (booklet: Page, page: Page): Binding => ({
  prefix: idOf(page),
  url: printUrl(booklet),
  target: (url, hash) => {
    const chapter = booklet.children.find(child => child.url === url);
    if (chapter) return { id: idOf(chapter) + (hash && `--${hash}`) };
    if (url === booklet.url) return { id: "contents" };
    return { href: SITE_URL + url + (hash && `#${hash}`) };
  },
});

const line = (id: string, name: string, number = "", depth = 2) =>
  `<li class="lead lead--${depth}"><a href="#${escapeHtml(id)}">${number && `<b>${escapeHtml(number)}</b>`}<span>${escapeHtml(name)}</span><i></i>${pageNumber(id)}</a></li>`;

const chapterLine = (chapter: Page) =>
  line(idOf(chapter), titleOf(chapter), String(chapter.data.chapter));

/** Every name in the chapters' `terms`, with the pages that explain it. */
function indexOf(chapters: Page[]) {
  const places = new Map<string, string[]>();
  for (const chapter of chapters) {
    for (const { name, anchor } of namesOf(chapter)) {
      const id = `${idOf(chapter)}--${anchor.slice(1)}`;
      places.set(name, [...(places.get(name) ?? []), id]);
    }
  }
  if (places.size === 0) return "";
  const rows = [...places]
    .toSorted(([a], [b]) => a.localeCompare(b, "en", { sensitivity: "base" }))
    .map(([name, ids]) => {
      const pages = ids.map(id => `<a href="#${id}">${pageNumber(id)}</a>`);
      return `<li>${escapeHtml(name)} ${pages.join(", ")}</li>`;
    });
  return `<section class="leaf" id="index"><h1>Index</h1><ul class="index">${rows.join("")}</ul></section>`;
}

/** Names a page box for a chapter, so that its running head is its title. */
function runningHeads(booklet: Page, chapters: Page[]) {
  const text = (value: string) =>
    JSON.stringify(value).replaceAll("<", "\\3c ");
  return chapters
    .map((chapter, index) => {
      const head = `${chapterLabel(chapter)} · ${titleOf(chapter)}`;
      return `@page c${index}:left{@top-left{content:${text(titleOf(booklet))}}}@page c${index}:right{@top-right{content:${text(head)}}}`;
    })
    .join("");
}

function chapterHtml(chapter: Page, index: number, { html, toc }: Rendered) {
  const id = idOf(chapter);
  const lines = toc.map(({ slug, text, depth }) =>
    line(`${id}--${slug}`, text, "", depth),
  );
  return `<section class="opener" id="${escapeHtml(id)}"><p class="label">${chapterLabel(chapter)}</p><h1>${escapeHtml(titleOf(chapter))}</h1><p class="page__summary">${escapeHtml(chapter.data.summary ?? "")}</p><p class="label">In this chapter</p><ul class="leads">${lines.join("")}</ul></section>
<div class="prose" style="page:c${index}">${html}</div>`;
}

export function bookDocument({
  booklet: { page, parts },
  bound,
  version,
}: {
  booklet: Booklet;
  /** The index and every chapter, rendered with `bindingOf`. */
  bound: Map<Page, Rendered>;
  version: string;
}) {
  const asset = (file: string) =>
    `${relativeUrl(printUrl(page), `assets/${file}`)}?v=${version}`;
  const chapters = parts.flatMap(part => part.chapters);
  const outputs = [...bound.values()];
  const title = escapeHtml(titleOf(page));
  const [preface] = bound.get(page)!.html.split('<section class="sec"');
  const dates = [page, ...chapters].flatMap(({ updated }) => updated ?? []);
  const edition =
    (page.data.status === "reviewed" ? "Edition" : "Draft") +
    (dates.length ? ` of ${dates.toSorted().at(-1)}` : "");
  const contents = parts
    .map(
      part =>
        `<p class="leaf__part">${escapeHtml(part.title)}</p><ul class="leads">${part.chapters.map(chapterLine).join("")}</ul>`,
    )
    .join("");
  const index = indexOf(chapters);
  const body = parts
    .map(part => {
      const opener = part.title.startsWith("Part ")
        ? `<section class="part"><h1>${escapeHtml(part.title)}</h1><ul class="leads">${part.chapters.map(chapterLine).join("")}</ul></section>`
        : "";
      return (
        opener +
        part.chapters
          .map(chapter =>
            chapterHtml(
              chapter,
              chapters.indexOf(chapter),
              bound.get(chapter)!,
            ),
          )
          .join("\n")
      );
    })
    .join("\n");
  const mermaid = outputs.some(output => output.uses.mermaid)
    ? ` data-mermaid="${relativeUrl(printUrl(page), "assets/vendor/mermaid/mermaid.esm.min.mjs")}"`
    : "";

  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="author" content="${AUTHOR.name}">
<meta name="robots" content="noindex">
<link rel="stylesheet" href="${asset("grimoire.css")}">
<link rel="stylesheet" href="${asset("book.css")}">
<style>${runningHeads(page, chapters)}</style>
<script type="module" src="${asset("scripts/app.js")}"></script>
</head>
<body data-root="${relativeUrl(printUrl(page), "")}" data-build="${version}" data-page="book"${mermaid}>
${cover(page)}
<section class="title-page"><div><p class="title-page__name">${title}</p><p class="page__summary">${escapeHtml(page.data.summary ?? "")}</p><p>${AUTHOR.name}</p></div>
<div class="imprint"><p>${edition}. The current one is at <a href="${SITE_URL}${page.url}">${SITE_URL}${page.url}</a>.</p><p>© ${new Date().getFullYear()} ${AUTHOR.name}. Text and diagrams are under <a href="${LICENSE_URL}">CC BY 4.0</a>, and code is under the MIT license.</p></div></section>
<nav class="leaf" id="contents"><h1>Contents</h1>${preface.trim() && `<ul class="leads">${line("preface", "Preface")}</ul>`}${contents}${index && `<ul class="leads">${line("index", "Index")}</ul>`}</nav>
${preface.trim() && `<section class="leaf prose" id="preface"><h1>Preface</h1>${preface}</section>`}
${body}
${index}
</body>
</html>
`;
}
