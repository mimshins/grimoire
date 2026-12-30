/** Pure parts of `pnpm check:links`: which links a page has, and what a response means. */
import { extractLinks } from "../../site/lib/content.ts";
import { scan } from "./rules.ts";

export type Verdict = "ok" | "dead" | "moved" | "blocked";

/** Every http(s) link outside code: Markdown links and `<https://…>`. */
export function externalLinks(body: string) {
  const bare = scan(body).prose.flatMap(({ line, text }) =>
    [...text.replace(/`[^`]*`/g, "").matchAll(/<(https?:\/\/[^>\s]+)>/g)].map(
      match => ({ href: match[1], line }),
    ),
  );
  const seen = new Set<string>();
  return [...extractLinks(body), ...bare].filter(({ href, line }) => {
    const key = `${line} ${href}`;
    if (!/^https?:\/\//.test(href) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Their published addresses redirect to where the file is stored today. */
const REDIRECTS_BY_DESIGN = new Set([
  "cdrdv2.intel.com",
  "doi.org",
  "research.google.com",
  "vitess.io",
  "www.rfc-editor.org",
  "www.usenix.org",
]);

const address = (href: string) => {
  const url = new URL(href);
  const place = url.host.replace(/^www\./, "") + url.pathname;
  return place.replace(/\/$/, "").toLowerCase();
};

/**
 * `status` is the last answer, 0 when there was none. `moved` is the last
 * address that a permanent redirect named.
 */
export function judgeLink(
  href: string,
  status: number,
  moved: string,
): { verdict: Verdict; note: string } {
  if (status === 404 || status === 410) {
    return { verdict: "dead", note: String(status) };
  }
  const { host, hash } = new URL(href);
  if (
    moved &&
    !REDIRECTS_BY_DESIGN.has(host) &&
    address(moved) !== address(href)
  ) {
    const target = moved.includes("#") ? moved : moved + hash;
    return { verdict: "moved", note: `→ ${target}` };
  }
  if (status < 200 || status > 299) {
    return { verdict: "blocked", note: status ? String(status) : "no answer" };
  }
  return { verdict: "ok", note: "" };
}
