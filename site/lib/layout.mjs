/**
 * HTML templates for the handbook shell: top bar, navigation tree, page header,
 * table of contents, and pager. Every URL is relative to the current page.
 */
import { ancestors } from "./content.mjs";
import { escapeHtml, relativeUrl } from "./urls.mjs";

const SITE = "Grimoire";
const SIGIL = "M3 0h1v2h1v1h2v1h-2v1h-1v2h-1v-2h-1v-1h-2v-1h2v-1h1z";
const MARK = `<svg class="mark" viewBox="0 0 7 7" width="21" height="21" shape-rendering="crispEdges" aria-hidden="true"><path d="${SIGIL}" fill="currentColor"/></svg>`;
const ICONS = {
  menu: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>',
  search:
    '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.75"/><path d="M16 16l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>',
  theme:
    '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="8.25" fill="none" stroke="currentColor" stroke-width="1.75"/><path d="M12 3.75a8.25 8.25 0 0 1 0 16.5z" fill="currentColor"/></svg>',
};
const FAVICON = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 11 11" shape-rendering="crispEdges"><rect x="-2" y="-2" width="11" height="11" rx="2" fill="#0a0d0b"/><path d="${SIGIL}" fill="#3dff8a"/></svg>`,
)}`;
const PRELOAD = [
  "fonts/geist/geist-latin-wght-normal.woff2",
  "fonts/undefined-medium/undefined-medium.woff2",
];
const THEME_BOOT =
  '(function(){try{var t=localStorage.getItem("grimoire-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}})()';

const titleOf = page => page.title ?? page.data.title ?? page.file;

function navTree(page, current, link, depth = 0) {
  if (page.children.length === 0) return "";
  const items = page.children
    .map(child => {
      const here = child === current ? ' aria-current="page"' : "";
      const cls = child.kind === "section" ? "nav__section" : "nav__entry";
      return `<li><a class="${cls}" href="${link(child.url)}"${here}><span>${escapeHtml(titleOf(child))}</span></a>${navTree(child, current, link, depth + 1)}</li>`;
    })
    .join("");
  return `<ul class="nav__list nav__list--d${depth}">${items}</ul>`;
}

function breadcrumbs(page, link) {
  const chain = ancestors(page);
  if (chain.length === 0) return "";
  const items = chain
    .map(
      node =>
        `<li><a href="${link(node.url)}">${escapeHtml(node.kind === "home" ? SITE : titleOf(node))}</a></li>`,
    )
    .join("");
  return `<nav class="crumbs" aria-label="Breadcrumb"><ol>${items}</ol></nav>`;
}

function meta(page, rendered) {
  if (page.kind !== "entry") return "";
  const minutes = Math.max(1, Math.round(rendered.words / 220));
  const verified = page.data["last-verified"];
  const date =
    verified instanceof Date
      ? verified.toISOString().slice(0, 10)
      : String(verified ?? "");
  const parts = [
    page.data.status === "reviewed"
      ? '<span class="tag tag--reviewed">Reviewed</span>'
      : "",
    page.data.covers
      ? `<span>Covers ${escapeHtml(String(page.data.covers))}</span>`
      : "",
    date
      ? `<span>Verified <time datetime="${escapeHtml(date)}">${escapeHtml(date)}</time></span>`
      : "",
    `<span>${minutes} min read</span>`,
  ];
  const tags = (page.data.tags ?? [])
    .map(tag => `<li>${escapeHtml(tag)}</li>`)
    .join("");
  return `<div class="page__meta">${parts.filter(Boolean).join("")}</div>${tags ? `<ul class="page__tags" aria-label="Tags">${tags}</ul>` : ""}`;
}

/** The entries to read before this one, from its `requires`. */
function readFirst(page, link) {
  if (page.requires.length === 0) return "";
  const items = page.requires
    .map(
      target =>
        `<li><a href="${link(target.url)}">${escapeHtml(titleOf(target))}</a></li>`,
    )
    .join("");
  return `<div class="page__requires"><span id="read-first">Read first</span><ul aria-labelledby="read-first">${items}</ul></div>`;
}

/** The entries that link to this one or require it. */
function backlinks(page, link) {
  if (page.referencedBy.length === 0) return "";
  const items = page.referencedBy
    .map(
      source =>
        `<li><a href="${link(source.url)}">${escapeHtml(titleOf(source))}</a></li>`,
    )
    .join("");
  return `<aside class="backlinks" aria-labelledby="referenced-by"><p class="backlinks__label" id="referenced-by">Referenced by</p><ul>${items}</ul></aside>`;
}

function toc(rendered) {
  if (rendered.toc.filter(item => item.depth === 2).length < 2) return "";
  const items = rendered.toc
    .map(
      item =>
        `<li class="toc__d${item.depth}"><a href="#${item.slug}">${escapeHtml(item.text)}</a></li>`,
    )
    .join("");
  return `<aside class="toc" aria-label="On this page"><p class="toc__title">On this page</p><ul>${items}</ul></aside>`;
}

function pager(page, order, link) {
  const index = order.indexOf(page);
  if (index === -1) return "";
  const prev = order[index - 1];
  const next = order[index + 1];
  if (!prev && !next) return "";
  const cell = (target, label, cls) =>
    target
      ? `<a class="pager__link pager__link--${cls}" href="${link(target.url)}" rel="${cls}"><span>${label}</span>${escapeHtml(target.kind === "home" ? SITE : titleOf(target))}</a>`
      : "<span></span>";
  return `<nav class="pager" aria-label="Pagination">${cell(prev, "Previous", "prev")}${cell(next, "Next", "next")}</nav>`;
}

/**
 * @param {object} context
 * @param {object} context.page The page being rendered.
 * @param {object} context.rendered Output of the Markdown renderer.
 * @param {object} context.root The home page (root of the navigation tree).
 * @param {object[]} context.order Pages in reading order.
 * @param {object | null} [context.terms] The generated index of terms.
 * @param {string} context.version Cache-busting token for assets.
 * @param {boolean} context.dev Whether to include the live-reload client.
 */
export function renderPage({
  page,
  rendered,
  root,
  order,
  terms = null,
  version,
  dev,
}) {
  const link = url => escapeHtml(relativeUrl(page.url, url));
  const asset = file => `${link(`assets/${file}`)}?v=${version}`;
  const title = titleOf(page);
  const documentTitle =
    page.kind === "home"
      ? `${SITE} — ${page.data.summary ?? ""}`
      : `${title} · ${SITE}`;
  const summary = page.data.summary ?? "";
  const figureModules = [...rendered.uses.figures]
    .map(
      name =>
        `<script type="module" src="${asset(`figures/${name}.js`)}"></script>`,
    )
    .join("");
  const bodyData = [
    `data-root="${link("")}"`,
    `data-version="${version}"`,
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
  const termsLink = terms
    ? `<a class="nav__terms" href="${link(terms.url)}"${page === terms ? ' aria-current="page"' : ""}>${escapeHtml(titleOf(terms))}</a>`
    : "";
  const reload = dev
    ? '<script>new EventSource("/__reload").onmessage=()=>location.reload()</script>'
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(documentTitle)}</title>
<meta name="description" content="${escapeHtml(summary)}">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="${FAVICON}">
<script>${THEME_BOOT}</script>
${preload}
<link rel="stylesheet" href="${asset("grimoire.css")}">
<script type="module" src="${asset("scripts/app.js")}"></script>
${figureModules}
</head>
<body ${bodyData}>
<a class="skip" href="#content">Skip to content</a>
<header class="top">
<button class="icon-button top__menu" type="button" aria-controls="nav" aria-expanded="false" aria-label="Toggle navigation" data-nav-toggle>${ICONS.menu}</button>
<a class="brand" href="${link("")}">${MARK}<span>grimoire</span></a>
<button class="search-button" type="button" data-search-open>${ICONS.search}<span>Search</span><kbd>/</kbd></button>
<button class="icon-button" type="button" aria-label="Switch color theme" data-theme-toggle>${ICONS.theme}</button>
</header>
<div class="shell">
<nav class="side" id="nav" aria-label="Handbook">${navTree(root, page, link)}${termsLink}</nav>
<main id="content" class="main">
<article class="page page--${page.kind}">
<header class="page__head">
${breadcrumbs(page, link)}
<h1>${escapeHtml(title)}</h1>
${summary ? `<p class="page__summary">${escapeHtml(summary)}</p>` : ""}
${meta(page, rendered)}
${readFirst(page, link)}
</header>
<div class="prose">
${rendered.html}
</div>
${backlinks(page, link)}
${pager(page, order, link)}
</article>
</main>
${toc(rendered)}
</div>
<dialog class="search" id="search" aria-label="Search the handbook">
<form method="dialog" class="search__form">
<input class="search__input" type="search" placeholder="Search the handbook" aria-label="Search" autocomplete="off" spellcheck="false">
<button class="search__close" type="submit">Esc</button>
</form>
<ul class="search__results" role="listbox" aria-label="Results"></ul>
<p class="search__empty" hidden>No matches.</p>
</dialog>
${reload}
</body>
</html>
`;
}
