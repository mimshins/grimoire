/**
 * What the page for a missing address works out: the address an entry would
 * have had there, and the pages whose addresses or titles look the most like it.
 * Pure functions, so they are tested.
 */
import type { IndexPage } from "../../lib/types.ts";

type Named = Pick<IndexPage, "url" | "title">;

/** The seconds a client waits before each retry; then the breaker opens. */
export const WAITS = [1, 2, 4];

const ENOUGH = 0.45;

/** `pathname` as the handbook writes an address: below `base`, ending in `/`. */
export function addressOf(pathname: string, base: string) {
  let address = pathname;
  try {
    address = decodeURIComponent(pathname);
  } catch {}
  address = address.startsWith(base) ? address.slice(base.length) : address;
  return `${address.replace(/^\/+|(\/index)?(\.html|\.md)?\/*$/g, "")}/`;
}

const lastPart = (address: string) =>
  address.split("/").findLast(part => part) ?? "";

/** The letter pairs of a name and its whole words, so a shared word counts more. */
function pieces(text: string) {
  const plain = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-");
  const pairs = Array.from({ length: Math.max(0, plain.length - 1) }, (_, at) =>
    plain.slice(at, at + 2),
  );
  return new Set([...pairs, ...plain.split("-").filter(Boolean)]);
}

/** How alike two names are, from 0 to 1: the share of pieces in common. */
function likeness(a: Set<string>, b: Set<string>) {
  if (a.size + b.size === 0) return 0;
  const shared = [...a].filter(piece => b.has(piece)).length;
  return (2 * shared) / (a.size + b.size);
}

/** At most three pages, the most alike first; none when nothing is close. */
export function closest<Page extends Named>(address: string, pages: Page[]) {
  const wanted = pieces(lastPart(address));
  return pages
    .map(page => ({
      page,
      score: Math.max(
        likeness(wanted, pieces(lastPart(page.url))),
        likeness(wanted, pieces(page.title)),
      ),
    }))
    .filter(({ score }) => score >= ENOUGH)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ page }) => page);
}
