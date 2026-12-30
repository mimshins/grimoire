/**
 * HTML templates for the handbook shell: top bar, navigation tree, page header,
 * table of contents, the end of an entry, and the phone dock. The bodies of the
 * generated pages are in `pages.ts`. Every URL is relative to the current page,
 * except the metadata for search engines in `seo.ts` and the page for a missing
 * address.
 */
import { sigilRows } from "../assets/scripts/sigil.ts";
import { iconSvg, minutesOf, sigilSvg, titleOf } from "./atlas.ts";
import { chapterLabel, cover, pdfUrl } from "./booklet.ts";
import { ancestors, extractLinks, resolveLink } from "./content.ts";
import { AUTHOR, documentTitle, headMeta, LICENSE_URL } from "./seo.ts";
import type { Atlas, Booklet, Link, Page, Realm, Rendered } from "./types.ts";
import { escapeHtml, linkFrom } from "./urls.ts";

type Site = {
  root: Page;
  order: Page[];
  pages: Map<string, Page>;
  atlas: Atlas;
  generated: Page[];
};
type Context = Pick<Site, "order" | "pages" | "atlas"> & { link: Link };

const SIGIL = "M3 0h1v2h1v1h2v1h-2v1h-1v2h-1v-2h-1v-1h-2v-1h2v-1h1z";
const MARK = `<svg class="mark" viewBox="0 0 7 7" width="21" height="21" shape-rendering="crispEdges" aria-hidden="true"><path d="${SIGIL}" fill="currentColor"/></svg>`;
const FAVICON = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 11 11" shape-rendering="crispEdges"><rect x="-2" y="-2" width="11" height="11" rx="2" fill="#0a0d0b"/><path d="${SIGIL}" fill="#3dff8a"/></svg>`,
)}`;
const PRELOAD = [
  "fonts/geist/geist-latin-wght-normal.woff2",
  "fonts/undefined-medium/undefined-medium.woff2",
];
const BOOT =
  '(function(d){d.classList.add("js");try{var g=function(k){return localStorage.getItem("grimoire-"+k)},t=g("theme"),s=g("size"),m=g("measure");if(t==="light"||t==="dark")d.dataset.theme=t;if(s)d.dataset.size=s;if(m)d.dataset.measure=m}catch(e){}})(document.documentElement)';
/**
 * A reader who lands partway down (a link to a section, a reload, the way back)
 * would see the text jump when a figure above grows to its size. Only then, the
 * first paint waits for the figures.
 */
const LANDING =
  '(function(d){if(!location.hash&&performance.getEntriesByType("navigation")[0].type==="navigate")return;d.querySelectorAll("[data-figure-module]").forEach(function(f){var s=d.createElement("script");s.type="module";s.setAttribute("blocking","render");s.src=f.src;d.head.append(s)})})(document)';

/**
 * The parts that a script fills are empty when the browser returns a reader to
 * their place. So each one keeps the height it had when the reader left.
 */
const PLACE =
  '(function(d){d.querySelectorAll("[aria-busy]").forEach(function(b,i){var k="grimoire-height:"+i+location.pathname;try{b.style.setProperty("--was",sessionStorage.getItem(k))}catch(e){}addEventListener("pagehide",function(){if(!b.ariaBusy)try{sessionStorage.setItem(k,b.offsetHeight+"px")}catch(e){}})})})(document)';

const TOP_LINKS = [
  "map",
  "library",
  "paths",
  "booklets",
  "practice",
  "arcade",
  "notes",
];
const COLOPHON = `<footer class="colophon">© 2026 <a href="${AUTHOR.url}">${AUTHOR.name}</a>. Text and diagrams are under <a href="${LICENSE_URL}" rel="license">CC BY 4.0</a>, and code is under <a href="https://github.com/mimshins/grimoire/blob/main/LICENSE">MIT</a>.</footer>`;

const hueOf = (realm?: Realm) => (realm ? ` style="--hue:${realm.hue}"` : "");

function navTree(page: Page, current: Page, context: Context): string {
  const { link, atlas } = context;
  const items = page.children
    .map(child => {
      const here = child === current ? ' aria-current="page"' : "";
      const name = escapeHtml(titleOf(child));
      if (child.kind === "entry") {
        return `<li><a class="nav__entry" href="${link(child.url)}" data-entry="${escapeHtml(child.url)}"${here}>${name}</a></li>`;
      }
      const realm = atlas.realmOf.get(child);
      if (!realm) {
        return `<li><a class="nav__domain" href="${link(child.url)}"${here}>${name}</a>${navTree(child, current, context)}</li>`;
      }
      const open =
        child === current || realm.entries.includes(current) ? " open" : "";
      return `<li><details class="nav__realm"${hueOf(realm)}${open}><summary>${name}<span class="nav__count" data-count="${escapeHtml(child.url)}">${realm.entries.length}</span></summary><ul><li><a class="nav__entry" href="${link(child.url)}"${here}>Overview</a></li>${navTree(child, current, context).replace(/^<ul>/, "")}</details></li>`;
    })
    .join("");
  return `<ul>${items}</ul>`;
}

/** Inside a booklet, its own parts and chapters replace the handbook's tree. */
function bookletNav({ page, parts }: Booklet, current: Page, link: Link) {
  const here = (target: Page) =>
    target === current ? ' aria-current="page"' : "";
  const groups = parts
    .map(
      part =>
        `<li><span class="nav__domain">${escapeHtml(part.title)}</span><ul>${part.chapters
          .map(
            chapter =>
              `<li><a class="nav__chapter" href="${link(chapter.url)}"${here(chapter)}><span>${escapeHtml(chapter.data.chapter)}</span>${escapeHtml(titleOf(chapter))}</a></li>`,
          )
          .join("")}</ul></li>`,
    )
    .join("");
  return `<ul><li><a class="nav__booklet" href="${link(page.url)}"${here(page)}>${escapeHtml(titleOf(page))}</a></li>${groups}</ul>`;
}

function breadcrumbs(page: Page, { link }: Context) {
  const chain = ancestors(page).filter(node => node.kind !== "home");
  if (chain.length === 0) return "";
  const items = chain
    .map(
      node =>
        `<li><a href="${link(node.url)}">${escapeHtml(titleOf(node))}</a></li>`,
    )
    .join("");
  return `<nav class="crumbs" aria-label="Breadcrumb"><ol>${items}</ol></nav>`;
}

function meta(page: Page, { atlas }: Context) {
  const entry = atlas.byPage.get(page);
  if (!entry) return "";
  const count = (n: number, one: string) =>
    n ? `<span>${n} ${one}${n > 1 ? "s" : ""}</span>` : "";
  const parts = [
    page.data.status === "reviewed"
      ? '<span class="tag tag--reviewed">Reviewed</span>'
      : "",
    `<span>${entry.minutes} min read</span>`,
    count(entry.figures.length, "playable figure"),
    count(entry.cards.length, "question"),
    page.data.covers
      ? `<span>Covers ${escapeHtml(String(page.data.covers))}</span>`
      : "",
    page.updated
      ? `<span>Updated <time datetime="${page.updated}">${page.updated}</time></span>`
      : "",
  ];
  return `<div class="page__meta">${parts.filter(Boolean).join("")}</div>`;
}

/** What opens a chapter: which one it is, and in which part. */
function chapterMeta(page: Page, { parts }: Booklet, rendered: Rendered) {
  const part = parts.find(({ chapters }) => chapters.includes(page));
  return `<div class="page__meta"><span>${chapterLabel(page)}</span>${part ? `<span>${escapeHtml(part.title)}</span>` : ""}<span>${minutesOf(rendered)} min read</span>${page.updated ? `<span>Updated <time datetime="${page.updated}">${page.updated}</time></span>` : ""}</div><div class="views">${NOTES_LINK}</div>`;
}

/** The front of a booklet: its cover, and the two ways to read it. */
function bookletHead(page: Page, { parts }: Booklet, { link }: Context) {
  const first = parts[0]?.chapters[0];
  return `<header class="page__head booklet">${cover(page)}<div><h1>${escapeHtml(titleOf(page))}</h1><p class="page__summary">${escapeHtml(page.data.summary ?? "")}</p><p class="actions">${first ? `<a class="button button--main" href="${link(first.url)}">Start reading</a>` : ""}<a class="button" href="${link(pdfUrl(page))}" download>Download PDF</a></p></div></header>`;
}

/** Adds the number and the reading time to every chapter in the contents. */
function bookletBody({ html }: Rendered, booklet: Booklet, link: Link) {
  return html.replace(/<li>\s*<a href="([^"#]+)">/g, (match, href) => {
    const chapter = [...booklet.minutes.keys()].find(
      page => link(page.url) === href,
    );
    if (!chapter) return match;
    return `<li class="chapter"><span class="chapter__number">${escapeHtml(chapter.data.chapter)}</span><span class="chapter__time">${booklet.minutes.get(chapter)} min</span><a href="${href}">`;
  });
}

const inline = (pages: Page[], link: Link) =>
  pages
    .map(
      target =>
        `<li><a href="${link(target.url)}">${escapeHtml(titleOf(target))}</a></li>`,
    )
    .join("");

/** The entries to read before this one, from its `requires`. */
function readFirst(page: Page, { link }: Context) {
  if (page.requires.length === 0) return "";
  return `<div class="page__requires"><span id="read-first">Read first</span><ul aria-labelledby="read-first">${inline(page.requires, link)}</ul></div>`;
}

/** The entries that link to this one or require it. */
function backlinks(page: Page, { link }: Context) {
  if (page.referencedBy.length === 0) return "";
  return `<details class="backlinks"><summary>Referenced by ${page.referencedBy.length} ${page.referencedBy.length === 1 ? "entry" : "entries"}</summary><ul>${inline(page.referencedBy, link)}</ul></details>`;
}

function toc(rendered: Rendered) {
  if (rendered.toc.filter(item => item.depth === 2).length < 2) return "";
  const items = rendered.toc
    .map(
      item =>
        `<li class="toc__d${item.depth}"><a href="#${item.slug}">${escapeHtml(item.text)}</a></li>`,
    )
    .join("");
  return `<aside class="toc" id="toc" aria-label="On this page"><p class="toc__title">On this page</p><ul>${items}</ul></aside>`;
}

function pager(page: Page, { order, link }: Context) {
  const entries =
    page.kind === "chapter"
      ? page.parent!.children
      : order.filter(item => item.kind === "entry");
  const index = entries.indexOf(page);
  if (index === -1) return "";
  const cell = (target: Page | undefined, label: string, cls: string) =>
    target
      ? `<a class="pager__link pager__link--${cls}" href="${link(target.url)}" rel="${cls}" data-entry="${escapeHtml(target.url)}"><span>${label}</span>${escapeHtml(titleOf(target))}</a>`
      : "<span></span>";
  return `<nav class="pager" aria-label="Pagination">${cell(entries[index - 1], "Previous", "prev")}${cell(entries[index + 1], "Next", "next")}</nav>`;
}

/** Up to three entries worth reading next: the first ones under "Related". */
function nextEntries(page: Page, { pages }: Context) {
  const related = page.body.split(/^## Related\s*$/m)[1]?.split(/^## /m)[0];
  const targets = extractLinks(related ?? page.body)
    .map(({ href }) => resolveLink(pages, page, href))
    .filter(
      (target): target is Page => target?.kind === "entry" && target !== page,
    );
  return [...new Set(targets)].slice(0, 3);
}

const NOTES_LINK =
  '<a class="views__notes" href="#your-notes">Your notes <span data-note-count></span></a>';

/** The ways to read an entry, and the way to the reader's notes on it. */
function views(page: Page) {
  const modes = [
    ["read", "Read", "The whole entry"],
    ["review", "Review", "Only the summary, figures, tables, and questions"],
    ...(page.data.type === "problem"
      ? [["try", "Try it first", "Hide the solutions and start a clock"]]
      : []),
  ];
  const buttons = modes
    .map(
      ([view, label, hint]) =>
        `<button type="button" data-view-set="${view}" title="${hint}" aria-pressed="${view === "read"}">${label}</button>`,
    )
    .join("");
  return `<div class="views"><div class="views__modes">${buttons}</div>${NOTES_LINK}<output class="views__clock" hidden></output></div>`;
}

/** The entry's sigil in single pixels, lit from the center outward. */
function pixels(url: string) {
  const cells = sigilRows(url).flatMap((row, y) =>
    [...row].flatMap((cell, x) => (cell === "#" ? [[x, y]] : [])),
  );
  const rects = cells
    .toSorted(
      ([ax, ay], [bx, by]) =>
        Math.hypot(ax - 4, ay - 4) - Math.hypot(bx - 4, by - 4),
    )
    .map(
      ([x, y], i) =>
        `<rect x="${x}" y="${y}" width="1" height="1" style="--i:${i}"/>`,
    );
  return `<svg class="sigil" viewBox="0 0 9 9" shape-rendering="crispEdges" aria-hidden="true">${rects.join("")}</svg>`;
}

/** Puts the score inside the self-check, and the box that marks it read after. */
function withInk(page: Page, html: string) {
  const ink = `<div class="finish__ink" data-ink><span class="finish__sigil" data-entry="${escapeHtml(page.url)}">${pixels(page.url)}</span><div><p role="status">Done with this one? Light its sigil on the map.</p><button type="button" class="button button--main">Mark as read</button></div></div>`;
  return html.replace(
    /(<section[^>]*data-sec="self-check"[\s\S]*?)<\/section>/,
    (_, section) =>
      `${section}<p class="self-score" role="status"></p></section>${ink}`,
  );
}

/** Last on the page, so that a list that loads late moves nothing above it. */
function notes({ link }: Context, noun: string) {
  return `<section class="mine" id="your-notes" aria-labelledby="your-notes-title"><h2 class="label" id="your-notes-title">Your notes</h2><p class="quiet">Select any text to highlight it or to add a note. Notes stay in this browser.</p><ul class="annots" aria-busy="true"></ul><p class="actions"><button type="button" class="button">Add a note on this ${noun}</button><a href="${link("notes/")}">All your notes</a></p></section>`;
}

/** The end of an entry: somewhere to go. */
function finish(page: Page, context: Context) {
  const { atlas, link } = context;
  const cards = nextEntries(page, context)
    .map(target => {
      const entry = atlas.byPage.get(target)!;
      return `<li><a class="card" href="${link(target.url)}" data-entry="${escapeHtml(target.url)}"${hueOf(entry.realm)}>${sigilSvg(target.url)}<strong>${escapeHtml(entry.title)}</strong><span>${entry.minutes} min</span></a></li>`;
    })
    .join("");
  return `<section class="finish" aria-label="After this entry">${cards ? `<h2 class="label">Read next</h2><ul class="cards">${cards}</ul>` : ""}</section>`;
}

/** Turns the index's list into rows: sigil, name, one line, reading time. */
function sectionBody(page: Page, rendered: Rendered, { atlas, link }: Context) {
  const realm = atlas.realmOf.get(page);
  if (!realm) return rendered.html;
  return rendered.html.replace(
    /<li>\s*<a href="([^"#]+)">([\s\S]*?)<\/a>(\s*<\/li>)?/g,
    (match, href, name, end) => {
      const child = realm.entries.find(entry => link(entry.url) === href);
      if (!child) return match;
      const entry = atlas.byPage.get(child)!;
      const line = end ? `<p>${escapeHtml(entry.summary)}</p></li>` : "";
      return `<li class="row" data-entry="${escapeHtml(child.url)}">${sigilSvg(child.url)}<span class="row__time">${entry.minutes} min</span><a href="${href}">${name}</a>${line}`;
    },
  );
}

function sectionBar(page: Page, { atlas, link }: Context) {
  const realm = atlas.realmOf.get(page);
  if (!realm) return "";
  const minutes = realm.entries.reduce(
    (sum, entry) => sum + atlas.byPage.get(entry)!.minutes,
    0,
  );
  const cards = realm.entries.reduce(
    (sum, entry) => sum + atlas.byPage.get(entry)!.cards.length,
    0,
  );
  return `<div class="page__meta"><span><b data-count="${escapeHtml(page.url)}">${realm.entries.length}</b> entries</span><span>${Math.round(minutes / 60)} h to read it all</span><a href="${link("practice/")}?realm=${encodeURIComponent(page.url)}">Practice ${cards} questions</a></div>`;
}

const SETTINGS = `<div class="settings" id="settings" popover aria-label="Reading settings">
<fieldset><legend>Theme</legend><label><input type="radio" name="theme" value=""><span>Auto</span></label><label><input type="radio" name="theme" value="light"><span>Light</span></label><label><input type="radio" name="theme" value="dark"><span>Dark</span></label></fieldset>
<fieldset><legend>Text size</legend><label><input type="radio" name="size" value="s"><span>S</span></label><label><input type="radio" name="size" value=""><span>M</span></label><label><input type="radio" name="size" value="l"><span>L</span></label><label><input type="radio" name="size" value="xl"><span>XL</span></label></fieldset>
<fieldset class="settings__measure"><legend>Column</legend><label><input type="radio" name="measure" value="narrow"><span>Narrow</span></label><label><input type="radio" name="measure" value=""><span>Normal</span></label><label><input type="radio" name="measure" value="wide"><span>Wide</span></label></fieldset>
<p><kbd>/</kbd> search <kbd>[</kbd> <kbd>]</kbd> previous, next <kbd>r</kbd> review <kbd>h</kbd> <kbd>n</kbd> highlight or note on selected text <kbd>?</kbd> this panel</p>
</div>`;

export function renderPage({
  page,
  rendered,
  site,
  version,
  dev,
}: {
  page: Page;
  /** Output of the Markdown renderer, or a generated page in its shape. */
  rendered: Rendered;
  site: Site;
  /** Added to the address of every asset, so a new build is seen. */
  version: string;
  /** Whether to include the live-reload client. */
  dev: boolean;
}) {
  const { root, order, pages, atlas, generated } = site;
  const link = linkFrom(page);
  const asset = (file: string) => `${link(`assets/${file}`)}?v=${version}`;
  const context = { order, pages, atlas, link };
  const title = titleOf(page);
  const summary = page.data.summary ?? "";
  const realm = atlas.realmOf.get(page);
  const isEntry = page.kind === "entry";
  const isHome = page.kind === "home";
  const isChapter = page.kind === "chapter";
  const booklet = atlas.booklets.find(
    item => item.page === (isChapter ? page.parent : page),
  );
  const wide = isHome || Boolean(page.special);
  const contents = wide || page.kind === "booklet" ? "" : toc(rendered);
  const figureModules = [...rendered.uses.figures]
    .map(
      name =>
        `<script type="module" src="${asset(`figures/${name}.js`)}" data-figure-module></script>`,
    )
    .join("");
  const bodyData = [
    `data-root="${link("")}"`,
    `data-build="${version}"`,
    `data-url="${escapeHtml(page.url)}"`,
    `data-page="${page.special ?? page.kind}"`,
    isEntry ? `data-type="${escapeHtml(page.data.type ?? "concept")}"` : "",
    rendered.uses.chart ? "data-charts" : "",
    rendered.uses.mermaid
      ? `data-mermaid="${link("assets/vendor/mermaid/mermaid.esm.min.mjs")}"`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const preload = PRELOAD.map(
    file =>
      `<link rel="preload" href="${link(`assets/${file}`)}" as="font" type="font/woff2" crossorigin>`,
  ).join("\n");
  const special = (name: string) =>
    generated.find(item => item.special === name);
  const current = (target: Page) =>
    target === page ? ' aria-current="page"' : "";
  const topLinks = TOP_LINKS.flatMap(name => special(name) ?? [])
    .map(
      item =>
        `<a href="${link(item.url)}"${current(item)}>${escapeHtml(titleOf(item))}</a>`,
    )
    .join("");
  const places: [icon: string, page: Page, label: string][] = [
    ["home", root, "Home"],
    ["library", special("library")!, "Library"],
    ["practice", special("practice")!, "Practice"],
    ["progress", special("progress")!, "Progress"],
  ];
  const dock = places.map(
    ([icon, item, label]) =>
      `<a href="${link(item.url)}"${current(item)}>${iconSvg(icon)}<span>${label}</span></a>`,
  );
  dock.splice(
    2,
    0,
    `<button type="button" data-search-open>${iconSvg("search")}<span>Search</span></button>`,
  );
  const terms = generated.find(item => item.file === "terms.md");
  const lists = [booklet ? undefined : terms, special("booklets")]
    .flatMap(item => item ?? [])
    .map(
      item =>
        `<a class="nav__domain nav__terms" href="${link(item.url)}"${current(item)}>${escapeHtml(titleOf(item))}</a>`,
    )
    .join("");
  const tree = booklet
    ? bookletNav(booklet, page, link)
    : navTree(root, page, context);
  const reload = dev
    ? '<script>new EventSource("/__reload").onmessage=()=>location.reload()</script>'
    : "";
  const sectionHtml = booklet
    ? bookletBody(rendered, booklet, link)
    : sectionBody(page, rendered, context);
  const head =
    isHome || page.special === "lost"
      ? ""
      : page.kind === "booklet" && booklet
        ? bookletHead(page, booklet, context)
        : `<header class="page__head">
${breadcrumbs(page, context)}
<div class="page__title">${isEntry ? `<span data-entry="${escapeHtml(page.url)}">${sigilSvg(page.url)}</span>` : ""}<h1>${escapeHtml(title)}</h1></div>
${summary ? `<p class="page__summary">${escapeHtml(summary)}</p>` : ""}
${isChapter && booklet ? chapterMeta(page, booklet, rendered) : isEntry ? meta(page, context) : sectionBar(page, context)}
${readFirst(page, context)}
${isEntry ? views(page) : ""}
</header>`;
  const main =
    page.special || isHome
      ? rendered.html
      : `<div class="prose">
${isEntry ? withInk(page, rendered.html) : isChapter ? rendered.html : sectionHtml}
</div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(documentTitle(page))}</title>
<meta name="description" content="${escapeHtml(summary)}">
${headMeta(page)}
<meta name="color-scheme" content="light dark">
<link rel="icon" href="${FAVICON}">
<script>${BOOT}</script>
${preload}
<link rel="stylesheet" href="${asset("grimoire.css")}">
<script type="module" src="${asset("scripts/app.js")}"></script>
${figureModules && `${figureModules}<script>${LANDING}</script>`}
</head>
<body ${bodyData}${hueOf(realm)}>
<a class="skip" href="#content">Skip to content</a>
<header class="top">
<button class="icon-button top__menu" type="button" aria-controls="nav" aria-expanded="false" aria-label="Toggle navigation" data-nav-toggle>${iconSvg("menu")}</button>
<a class="brand" href="${link("")}"${isHome ? ' aria-current="page"' : ""}>${MARK}<span>grimoire</span></a>
<nav class="top__links" aria-label="Site">${topLinks}</nav>
<a class="top__ink" href="${link("progress/")}" data-ink-count hidden></a>
<button class="search-button" type="button" data-search-open>${iconSvg("search")}<span>Search</span><kbd>/</kbd></button>
<button class="top__type" type="button" popovertarget="settings" aria-label="Reading settings">Aa</button>
${isEntry || isChapter ? '<span class="read-line" aria-hidden="true"></span>' : ""}
</header>
${contents ? `<button class="toc-bar" type="button" aria-expanded="false" aria-controls="toc" data-toc-toggle><span data-toc-here>On this page</span></button>` : ""}
<div class="shell${wide ? " shell--wide" : ""}">
<nav class="side" id="nav" aria-label="${booklet ? "Booklet" : "Handbook"}">${tree}${lists}</nav>
<main id="content" class="main">
<article class="page page--${page.special ?? page.kind}">
${head}
${main}
${isEntry ? finish(page, context) : ""}
${pager(page, context)}
${backlinks(page, context)}
${isEntry || isChapter ? notes(context, page.kind) : ""}
</article>
${COLOPHON}
</main>
${contents}
</div>
<nav class="dock" aria-label="Quick links">${dock.join("")}</nav>
${SETTINGS}
<dialog class="search" id="search" aria-label="Search the handbook">
<form method="dialog" class="search__form">
<input class="search__input" type="search" placeholder="A topic, a term, a problem" aria-label="Search" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="search-results">
<button class="search__close" type="submit">Esc</button>
</form>
<ul class="search__results" id="search-results" role="listbox" aria-label="Results"></ul>
<p class="search__empty" hidden></p>
</dialog>
<script>${PLACE}</script>
${reload}
</body>
</html>
`;
}
