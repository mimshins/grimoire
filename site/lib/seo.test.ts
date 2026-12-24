import assert from "node:assert/strict";
import { test } from "node:test";

import { documentTitle, headMeta, SITE_URL, sitemap } from "./seo.ts";
import type { Page } from "./types.ts";

const home = {
  kind: "home",
  url: "",
  data: { summary: "A handbook." },
} as Page;
const domain = {
  kind: "section",
  url: "system-design/",
  title: "System Design",
  parent: home,
  data: { summary: "Systems." },
} as Page;
const entry = {
  kind: "entry",
  url: "system-design/caching/",
  title: "Caching",
  parent: domain,
  data: { summary: 'Copies </script> & "stale" data', tags: ["caching"] },
} as Page;
const progress = {
  kind: "generated",
  special: "progress",
  url: "progress/",
  title: "Progress",
  parent: home,
  data: { summary: "Yours." },
} as Page;

type Crumb = { position: number; name: string; item: string };

const graphOf = (html: string) =>
  JSON.parse(
    /<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)![1],
  )["@graph"];

test("an entry names its one address, its place, and its author", () => {
  const html = headMeta(entry);
  assert.match(
    html,
    /<link rel="canonical" href="https:\/\/mimshins\.github\.io\/grimoire\/system-design\/caching\/">/,
  );
  const [article, trail] = graphOf(html);
  assert.equal(article.description, entry.data.summary);
  assert.deepEqual(
    trail.itemListElement.map(({ position, name, item }: Crumb) => [
      position,
      name,
      item,
    ]),
    [
      [1, "System Design", `${SITE_URL}system-design/`],
      [2, "Caching", `${SITE_URL}system-design/caching/`],
    ],
  );
});

test("a title says which domain the page belongs to", () => {
  assert.equal(documentTitle(entry), "Caching · System Design · Grimoire");
  assert.equal(documentTitle(domain), "System Design · Grimoire");
  assert.equal(documentTitle(home), "Grimoire — A handbook");
});

test("a reader's own page stays out of search and out of the sitemap", () => {
  assert.equal(headMeta(progress), '<meta name="robots" content="noindex">');
  const notes = { ...progress, special: "notes", url: "notes/" };
  const xml = sitemap([home, domain, entry, progress, notes]);
  assert.equal(xml.match(/<loc>/g)?.length, 3);
  assert.ok(!/progress|notes/.test(xml));
});
