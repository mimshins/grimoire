/**
 * What search engines and link previews read: the canonical address, sharing
 * tags, structured data, and the sitemap. These are the only absolute URLs in
 * the build, because their standards require them; the site itself never loads
 * or follows one. Contract: `docs/runbook.md#search-engines`.
 */
import { titleOf } from "./atlas.ts";
import { ancestors } from "./content.ts";
import { CARD } from "./share-card.ts";
import type { Page } from "./types.ts";
import { escapeHtml } from "./urls.ts";

export const SITE = "Grimoire";
export const SITE_URL = "https://mimshins.github.io/grimoire/";

/** Proves to Google Search Console who owns the site. It must stay. */
const GOOGLE_VERIFICATION = "lImzY8vitKCjgpG_XofiYAEJdiMQXTFxIs1B3xvUFSk";

/** Every page's sharing picture sits beside it, under this name. */
export const SHARE_CARD = "share.png";

export const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";

export const AUTHOR = {
  "@type": "Person",
  name: "Mostafa Shamsitabar",
  url: "https://github.com/mimshins",
};

const absolute = (url: string) => SITE_URL + url;

/** The sections above a page, from its domain down; the home page is left out. */
const above = (page: Page) =>
  ancestors(page).filter(node => node.kind !== "home");

/** Pages about one reader, or about nothing, say nothing to a search engine. */
export const isPersonal = (page: Page) =>
  ["notes", "progress", "lost"].includes(page.special!);

export function documentTitle(page: Page) {
  if (page.kind === "home") {
    return `${SITE} — ${(page.data.summary ?? "").replace(/\.$/, "")}`;
  }
  const domain = page.kind === "chapter" ? page.parent : above(page)[0];
  return [titleOf(page), domain && titleOf(domain), SITE]
    .filter(Boolean)
    .join(" · ");
}

function structuredData(page: Page) {
  const trail = [...above(page), page];
  const data: object[] = [];
  if (page.kind === "entry" || page.kind === "chapter") {
    data.push({
      "@type": "TechArticle",
      headline: titleOf(page),
      description: page.data.summary,
      url: absolute(page.url),
      image: absolute(page.url + SHARE_CARD),
      inLanguage: "en",
      keywords: (page.data.tags ?? []).join(", "),
      author: AUTHOR,
      license: LICENSE_URL,
    });
  }
  if (trail.length > 1) {
    data.push({
      "@type": "BreadcrumbList",
      itemListElement: trail.map((node, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: titleOf(node),
        item: absolute(node.url),
      })),
    });
  }
  if (data.length === 0) return "";
  const json = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": data,
  }).replace(/</g, "\\u003c");
  return `<script type="application/ld+json">${json}</script>`;
}

/** The `<head>` lines about the page itself. */
export function headMeta(page: Page) {
  if (isPersonal(page)) return '<meta name="robots" content="noindex">';
  const summary = page.data.summary ?? "";
  const url = absolute(page.url);
  const property = (name: string, value: string | number) =>
    `<meta property="og:${name}" content="${escapeHtml(value)}">`;
  return [
    page.kind === "home"
      ? `<meta name="google-site-verification" content="${GOOGLE_VERIFICATION}">`
      : "",
    `<link rel="canonical" href="${escapeHtml(url)}">`,
    property("site_name", SITE),
    property(
      "type",
      page.kind === "entry" || page.kind === "chapter" ? "article" : "website",
    ),
    property("title", page.kind === "home" ? SITE : titleOf(page)),
    property("description", summary),
    property("url", url),
    property("image", absolute(page.url + SHARE_CARD)),
    property("image:width", CARD.width),
    property("image:height", CARD.height),
    property("image:alt", `${documentTitle(page)}. ${summary}`),
    '<meta name="twitter:card" content="summary_large_image">',
    structuredData(page),
  ]
    .filter(Boolean)
    .join("\n");
}

/** `sitemap.xml`: every page worth finding, in no particular order. */
export function sitemap(pages: Page[]) {
  const urls = pages
    .filter(page => !isPersonal(page))
    .map(page => `<url><loc>${escapeHtml(absolute(page.url))}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`;
}
