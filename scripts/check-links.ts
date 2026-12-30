/**
 * `pnpm check:links [page…]` — requests every external link of the named pages,
 * or of the whole handbook, and lists the ones that are dead or have moved for
 * good. A page is named by its slug or content path.
 *
 * It needs the network, so it is not part of `pnpm check`. "blocked" means that
 * the site refused the script or did not answer: open that link by hand.
 */
import { CONTENT_DIR } from "../site/lib/build.ts";
import { loadContent } from "../site/lib/content.ts";
import { externalLinks, judgeLink } from "./lib/links.ts";

const WORKERS = 8;
const AGENT = "Mozilla/5.0 (compatible; grimoire-links)";

const names = process.argv.slice(2);
const { pages } = await loadContent(CONTENT_DIR);
const unknown = new Set(names);
const links = new Map<string, string[]>();
for (const page of pages.values()) {
  const known = [
    page.file,
    `content/${page.file}`,
    page.file.split("/").pop()!.replace(/\.md$/, ""),
  ].filter(name => names.includes(name));
  if (names.length > 0 && known.length === 0) continue;
  known.forEach(name => unknown.delete(name));
  for (const { href, line } of externalLinks(page.body)) {
    const at = `content/${page.file}:${line + page.bodyLine - 1}`;
    links.set(href, [...(links.get(href) ?? []), at]);
  }
}
if (unknown.size > 0) {
  console.error(`no page named ${[...unknown].join(", ")}`);
  process.exit(1);
}

async function visit(href: string) {
  let moved = "";
  let url = href;
  try {
    for (let hop = 0; hop < 10; hop++) {
      const response = await fetch(url, {
        redirect: "manual",
        headers: { "user-agent": AGENT },
        signal: AbortSignal.timeout(20_000),
      });
      await response.body?.cancel();
      const target = response.headers.get("location");
      if (response.status < 300 || response.status > 399 || !target) {
        return judgeLink(href, response.status, moved);
      }
      url = new URL(target, url).href;
      if (response.status === 301 || response.status === 308) moved = url;
    }
  } catch {
    return judgeLink(href, 0, moved);
  }
  return judgeLink(href, 0, moved);
}

const queue = [...links.keys()];
const counts = { ok: 0, dead: 0, moved: 0, blocked: 0 };
await Promise.all(
  Array.from({ length: WORKERS }, async () => {
    for (let href = queue.pop(); href; href = queue.pop()) {
      const { verdict, note } = await visit(href);
      counts[verdict]++;
      if (verdict === "ok") continue;
      for (const at of links.get(href)!) {
        console.log(`${at}  ${verdict}  ${href}${note ? `  ${note}` : ""}`);
      }
    }
  }),
);
console.log(
  `${links.size} link(s): ${counts.dead} dead, ${counts.moved} moved, ${counts.blocked} to open by hand`,
);
process.exit(counts.dead > 0 ? 1 : 0);
