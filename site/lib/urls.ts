/**
 * URL and slug helpers shared by the build and the content checks.
 *
 * Every site URL is root-relative without a leading slash: `""` is the home
 * page, page URLs end in `/`, asset URLs do not. Pages link to each other with
 * relative URLs only, so the built site works from any base path. The page for a
 * missing address is the exception: nobody knows how deep it will be served.
 */
import path from "node:path";

import type { Link, Page } from "./types.ts";

/** Maps a content file (posix path relative to `content/`) to its page URL. */
export function pageUrl(file: string) {
  const dir = path.posix.dirname(file);
  const base = path.posix.basename(file, ".md");
  const prefix = dir === "." ? "" : `${dir}/`;
  return base === "README" ? prefix : `${prefix}${base}/`;
}

/** Relative URL from the page at `fromUrl` to `toUrl` (page or asset). */
export function relativeUrl(fromUrl: string, toUrl: string) {
  const isDir = toUrl === "" || toUrl.endsWith("/");
  const rel = path.posix.relative(fromUrl || ".", toUrl || ".");
  if (rel === "") return "./";
  return isDir ? `${rel}/` : rel;
}

/** Writes the links of `page`, escaped for an attribute. */
export function linkFrom(page: Page): Link {
  const { base } = page;
  return url => escapeHtml(base ? base + url : relativeUrl(page.url, url));
}

/** True for links that leave the repository (or are not file paths at all). */
export function isExternal(href: string) {
  return /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//");
}

/**
 * GitHub-compatible heading slug, so an anchor works both on GitHub and on the
 * site. Pass a `seen` map to de-duplicate within one document.
 */
export function slugify(text: string, seen?: Map<string, number>) {
  const base = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
  if (!seen) return base;
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

export function escapeHtml(value: unknown) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
