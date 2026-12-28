/**
 * The atlas: what the generated pages know about the entries. It derives the
 * realms (the sections that hold entries), the self-check cards, the interactive
 * figures, the learning paths, and the map from the rendered pages, so none of
 * them is written by hand. Contract: `docs/design.md#the-atlas`.
 */
import path from "node:path";

import { parse as parseYaml } from "yaml";

import { iconSvg, sigilPath, sigilSvg } from "../assets/scripts/sigil.ts";
import {
  ancestors,
  extractLinks,
  namesOf,
  partsOf,
  resolveLink,
} from "./content.ts";
import type {
  Atlas,
  Card,
  ClientData,
  Content,
  Figure,
  LearningPath,
  Link,
  Page,
  Realm,
  Rendered,
} from "./types.ts";
import { escapeHtml, slugify } from "./urls.ts";

export const PATHS_FILE = "paths.yaml";

const HUES = [
  150, 80, 232, 350, 292, 28, 192, 120, 262, 325, 55, 172, 8, 212, 100, 308,
];
const WORDS_PER_MINUTE = 220;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

const strip = (html: string) =>
  html
    .replace(/<\/?(p|li|td|th|h\d|div|summary|text|br)\b[^>]*>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

export const titleOf = (page: Page) =>
  page.title ?? page.data.title ?? page.file;

/** Reading time, from the words a reader reads. */
export const minutesOf = (output: Pick<Rendered, "words">) =>
  Math.max(1, Math.round(output.words / WORDS_PER_MINUTE));

/** The self-check questions of an entry, as cards. */
export function cardsOf(url: string, html: string): Card[] {
  const section = /<section[^>]*data-sec="self-check"[\s\S]*?<\/section>/.exec(
    html,
  )?.[0];
  if (!section) return [];
  const seen = new Map<string, number>();
  return [
    ...section.matchAll(
      /<details>\s*<summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g,
    ),
  ].map(([, question, answer]) => ({
    id: `${url}#${slugify(strip(question).slice(0, 48), seen)}`,
    question: question.trim(),
    answer: answer
      .replace(/<sup><a[^>]*data-footnote-ref[\s\S]*?<\/a><\/sup>/g, "")
      .replace(/\sid="[^"]*"/g, "")
      .trim(),
  }));
}

/** The interactive figures of an entry, whole, for the arcade. */
export function figuresOf(url: string, html: string): Figure[] {
  return [
    ...html.matchAll(
      /<figure class="figure figure--interactive" id="([^"]+)">([\s\S]*?)<\/figure>/g,
    ),
  ].map(([figure, id, inner]) => {
    const caption = strip(
      (/<figcaption>([\s\S]*?)<\/figcaption>/.exec(inner)?.[1] ?? "").replace(
        /<span class="figure__num">[\s\S]*?<\/span>/,
        "",
      ),
    );
    return {
      id: `${url}#${id}`,
      name: /<gr-([a-z0-9-]+)/.exec(inner)?.[1],
      caption: caption.split(/(?<=[.!?])\s/)[0],
      html: figure
        .replace(` id="${id}"`, "")
        .replace(/<sup><a[^>]*data-footnote-ref[\s\S]*?<\/a><\/sup>/g, ""),
    };
  });
}

type PathItem = {
  name: string;
  slug: string;
  promise: string;
  entries: string[];
};

/** Parses `content/paths.yaml`; every entry it names must exist. */
export function parsePaths(
  source: string,
  pages: Map<string, Page>,
): { paths: LearningPath[]; errors: string[] } {
  const errors: string[] = [];
  let list: unknown;
  try {
    list = parseYaml(source) ?? [];
  } catch (error) {
    return { paths: [], errors: [`invalid YAML: ${(error as Error).message}`] };
  }
  if (!Array.isArray(list)) {
    return { paths: [], errors: ["must be a list of paths"] };
  }
  const slugs = new Set<unknown>();
  const paths = (list as (Partial<PathItem> | null)[]).map((item, index) => {
    const name = item?.name ?? `path ${index + 1}`;
    for (const key of ["name", "slug", "promise"] as const) {
      if (typeof item?.[key] !== "string" || !item[key].trim()) {
        errors.push(`${name}: ${key} is required`);
      }
    }
    if (slugs.has(item?.slug)) errors.push(`${name}: slug is already used`);
    slugs.add(item?.slug);
    const files = Array.isArray(item?.entries) ? item.entries : [];
    if (files.length < 2) errors.push(`${name}: needs at least two entries`);
    const entries = files
      .map(file => {
        const page = pages.get(file);
        if (page?.kind !== "entry") {
          errors.push(`${name}: ${file} is not an entry`);
          return null;
        }
        return page;
      })
      .filter(Boolean);
    if (new Set(entries).size !== entries.length) {
      errors.push(`${name}: names an entry twice`);
    }
    return {
      name,
      slug: item?.slug,
      promise: item?.promise,
      entries,
    } as LearningPath;
  });
  return { paths, errors };
}

/** Everything the generated pages and the client need, in reading order. */
export function createAtlas({
  content,
  rendered,
  paths,
}: {
  content: Content;
  rendered: Map<Page, Rendered>;
  paths: LearningPath[];
}): Atlas {
  const realms = content.order
    .filter(
      page =>
        page.kind === "section" &&
        page.children.some(child => child.kind === "entry"),
    )
    .map((page, index) => ({
      page,
      index,
      hue: HUES[index % HUES.length],
      entries: page.children.filter(child => child.kind === "entry"),
    }));
  const realmOf = new Map<Page, Realm>();
  for (const realm of realms) {
    realmOf.set(realm.page, realm);
    for (const entry of realm.entries) realmOf.set(entry, realm);
  }

  const entries = realms.flatMap(realm =>
    realm.entries.map(page => {
      const output = rendered.get(page)!;
      const links = new Set<string>();
      for (const { href } of extractLinks(page.body)) {
        if (/^[a-z][a-z0-9+.-]*:|^#/i.test(href)) continue;
        const target = resolveLink(content.pages, page, href);
        if (target?.kind === "entry" && target !== page) links.add(target.url);
      }
      return {
        page,
        realm,
        url: page.url,
        title: titleOf(page),
        summary: page.data.summary ?? "",
        type: page.data.type ?? "concept",
        minutes: minutesOf(output),
        cards: cardsOf(page.url, output.html),
        figures: figuresOf(page.url, output.html),
        links: [...links],
      };
    }),
  );
  const booklets = content.booklets.map(page => ({
    page,
    parts: partsOf(page),
    minutes: new Map(
      page.children.map(chapter => [
        chapter,
        minutesOf(rendered.get(chapter)!),
      ]),
    ),
  }));
  return {
    booklets,
    realms,
    realmOf,
    entries,
    byPage: new Map(entries.map(entry => [entry.page, entry])),
    paths,
  };
}

/** The distinct words of an entry's text, for search beyond its headings. */
export function wordsOf(html: string) {
  const text = strip(html.replace(/<(style|script)[\s\S]*?<\/\1>/g, " "));
  const words = text.toLowerCase().match(/[\p{L}][\p{L}\p{N}-]{2,}/gu) ?? [];
  return [...new Set(words)].join(" ");
}

/** What the browser loads: one file for lookup and search, three on demand. */
export function clientData({
  atlas,
  content,
  rendered,
  generated,
}: {
  atlas: Atlas;
  content: Content;
  rendered: Map<Page, Rendered>;
  generated: Page[];
}): { [Name in keyof ClientData as `${Name}.json`]: ClientData[Name] } {
  const index = [...content.order, ...generated]
    .filter(page => page.kind !== "home")
    .map(page => {
      const entry = atlas.byPage.get(page);
      const realm = atlas.realmOf.get(page);
      return {
        url: page.url,
        title: titleOf(page),
        summary: page.data.summary ?? "",
        section: ancestors(page)
          .filter(node => node.kind === "section" || node.kind === "booklet")
          .map(titleOf)
          .join(" › "),
        kind: page.kind,
        ...(realm ? { realm: realm.page.url, hue: realm.hue } : {}),
        ...(entry
          ? {
              type: entry.type,
              minutes: entry.minutes,
              links: entry.links,
              cards: entry.cards.length,
            }
          : {}),
        tags: page.data.tags ?? [],
        names: namesOf(page),
        headings: (rendered.get(page)?.toc ?? []).map(({ text, slug }) => ({
          text,
          slug,
        })),
      };
    });
  const read = [
    ...atlas.entries.map(entry => entry.page),
    ...atlas.booklets.flatMap(booklet => booklet.page.children),
  ];
  return {
    "handbook.json": index,
    "words.json": Object.fromEntries(
      read.map(page => [
        page.url,
        wordsOf(rendered.get(page)!.html.split('data-sec="sources"')[0]),
      ]),
    ),
    "cards.json": atlas.entries.flatMap(entry =>
      entry.cards.map(card => ({ ...card, url: entry.url })),
    ),
    "figures.json": atlas.entries.flatMap(entry =>
      entry.figures.map(figure => ({ ...figure, url: entry.url })),
    ),
  };
}

const MAP = { width: 1280, columns: 4, cell: 320, row: 268, top: 30 };
const SPACING = 26;
const GLYPH = 27;

/** Places every entry: a spiral per realm, realms on a staggered grid. */
export function layoutMap<Group extends Pick<Realm, "entries">>(
  realms: Group[],
) {
  const rows = Math.ceil(realms.length / MAP.columns);
  const places = new Map<Page, { x: number; y: number }>();
  const labels: { realm: Group; x: number; y: number }[] = [];
  realms.forEach((realm, index) => {
    const row = Math.floor(index / MAP.columns);
    const inRow = Math.min(MAP.columns, realms.length - row * MAP.columns);
    const step = MAP.width / inRow;
    const x = step * ((index % MAP.columns) + 0.5);
    const y = MAP.top + MAP.row * (row + 0.5) + (index % 2 ? 14 : -10);
    realm.entries.forEach((page, i) => {
      const radius = SPACING * Math.sqrt(i + 0.6);
      const angle = i * GOLDEN - Math.PI / 2 + index;
      places.set(page, {
        x: Math.round(x + radius * 1.12 * Math.cos(angle)),
        y: Math.round(y + radius * 0.92 * Math.sin(angle)),
      });
    });
    const reach = SPACING * Math.sqrt(realm.entries.length) * 0.92 + GLYPH;
    labels.push({ realm, x: Math.round(x), y: Math.round(y - reach) });
  });
  return {
    places,
    labels,
    width: MAP.width,
    height: MAP.top * 2 + MAP.row * rows,
  };
}

/** The map as an SVG of links, so it works without scripts. */
export function mapSvg(atlas: Atlas, link: Link) {
  const { places, labels, width, height } = layoutMap(atlas.realms);
  const lines = atlas.entries
    .flatMap(({ page }) =>
      page.requires
        .filter(target => places.has(target))
        .map(target => {
          const from = places.get(target)!;
          const to = places.get(page)!;
          return `<path d="M${from.x} ${from.y}L${to.x} ${to.y}" data-from="${escapeHtml(target.url)}" data-to="${escapeHtml(page.url)}"${atlas.realmOf.get(target) === atlas.realmOf.get(page) ? "" : " data-far"}/>`;
        }),
    )
    .join("");
  const names = labels
    .map(
      ({ realm, x, y }) =>
        `<a class="map__realm" href="${link(realm.page.url)}" style="--hue:${realm.hue}"><text x="${x}" y="${y}" text-anchor="middle">${escapeHtml(titleOf(realm.page))}</text></a>`,
    )
    .join("");
  const nodes = atlas.entries
    .map(({ page, realm, title }) => {
      const { x, y } = places.get(page)!;
      const half = GLYPH / 2;
      return `<a class="map__node" href="${link(page.url)}" data-entry="${escapeHtml(page.url)}" data-title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}" style="--hue:${realm.hue}" transform="translate(${x - half} ${y - half})"><rect class="map__hit" x="-5" y="-5" width="${GLYPH + 10}" height="${GLYPH + 10}"/><path class="sigil" transform="scale(${GLYPH / 9})" d="${sigilPath(page.url)}"/></a>`;
    })
    .join("");
  return `<svg class="map" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges" role="group" aria-label="Map of the handbook: every entry, grouped by section"><g class="map__lines" shape-rendering="auto">${lines}</g>${names}${nodes}</svg>`;
}

export { iconSvg, sigilSvg };

/** True for content files the build reads itself instead of copying. */
export const isBuildInput = (file: string) =>
  path.posix.normalize(file) === PATHS_FILE;
