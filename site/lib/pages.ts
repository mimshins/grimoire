import { bitmap, sigilPath, sigilRows } from "../assets/scripts/sigil.ts";
/**
 * The generated pages: home, map, library, paths, booklets, practice, arcade,
 * notes, progress, and the page for an address that has none.
 * Each is a plain HTML body that works as a set of links without scripts; the
 * module of the same name in `site/assets/scripts/` makes it interactive.
 */
import { mapSvg, sigilSvg, titleOf } from "./atlas.ts";
import { cover } from "./booklet.ts";
import type { Atlas, Entry, LearningPath, Link, Page, Realm } from "./types.ts";
import { escapeHtml, linkFrom } from "./urls.ts";

type Context = { atlas: Atlas; link: Link };
type HomeContext = Context & { body: string };

const TYPES = {
  concept: "Concept",
  technology: "Technology",
  problem: "Interview problem",
};

const SPECIALS = {
  map: [
    "Map",
    "Every entry has a sigil. Read an entry and its sigil lights up.",
  ],
  library: [
    "Library",
    "Every entry on one page. Filter it down to what you need.",
  ],
  paths: ["Paths", "Ordered walks through the handbook, each with one goal."],
  booklets: [
    "Booklets",
    "Short books, each on one subject and read in order, on the web or as a PDF.",
  ],
  practice: [
    "Practice",
    "The questions from the end of every entry, a few a day. The ones you miss come back sooner.",
  ],
  arcade: [
    "Arcade",
    "Every interactive figure in one place. Break a cache, trip a breaker, lose a leader.",
  ],
  notes: ["Notes", "What you highlighted and what you wrote, entry by entry."],
  progress: [
    "Progress",
    "What you have read, what you know, and what is left.",
  ],
};

export const GENERATED_FILES = Object.keys(SPECIALS).map(name => `${name}.md`);

/** Page objects for the generated pages, in the shape `content.ts` uses. */
export function generatedPages(root: Page): Page[] {
  return Object.entries(SPECIALS).map(([special, [title, summary]]) => ({
    file: `${special}.md`,
    url: `${special}/`,
    kind: "generated",
    special,
    generated: true,
    title,
    data: { title, summary },
    body: "",
    children: [],
    parent: root,
    requires: [],
    referencedBy: [],
  }));
}

/** The host serves it for every missing address, so its links start at `base`. */
export const lostPage = (root: Page, base: string): Page => ({
  file: "404.md",
  url: "404.html",
  kind: "generated",
  special: "lost",
  base,
  title: "Not found",
  data: { summary: "There is no page at this address." },
  body: "",
  children: [],
  parent: root,
  requires: [],
  referencedBy: [],
});

const attr = (value: unknown) => escapeHtml(String(value));
const hue = (realm: Realm) => `style="--hue:${realm.hue}"`;

function row(entry: Entry, link: Link) {
  return `<li class="row" data-entry="${attr(entry.url)}" data-realm="${attr(entry.realm.page.url)}" data-type="${attr(entry.type)}" data-minutes="${entry.minutes}" ${hue(entry.realm)}>${sigilSvg(entry.url)}<span class="row__time">${entry.minutes} min</span><a href="${link(entry.url)}">${escapeHtml(entry.title)}</a><p>${escapeHtml(entry.summary)}</p></li>`;
}

function map({ atlas, link }: Context) {
  return `<div class="atlas" data-map><div class="atlas__scroll">${mapSvg(atlas, link)}</div><p class="atlas__status" data-map-status>Point at a sigil to see what it is and what it leads to.</p></div>`;
}

function library({ atlas, link }: Context) {
  const option = (value: string, label: string) =>
    `<option value="${attr(value)}">${escapeHtml(label)}</option>`;
  const filters = `<form class="filters" data-filters>
<label class="filters__text"><span>Filter</span><input type="search" name="text" placeholder="queue, lock, cache" autocomplete="off"></label>
<label><span>Section</span><select name="realm">${option("", "All")}${atlas.realms.map(realm => option(realm.page.url, titleOf(realm.page))).join("")}</select></label>
<label><span>Kind</span><select name="type">${option("", "All")}${Object.entries(
    TYPES,
  )
    .map(([value, label]) => option(value, label))
    .join("")}</select></label>
<label><span>State</span><select name="state">${option("", "All")}${option("new", "Not read")}${option("read", "Read")}</select></label>
<label><span>Order</span><select name="order">${option("", "Reading order")}${option("short", "Shortest first")}${option("title", "A to Z")}</select></label>
<output data-filter-count>${atlas.entries.length} entries</output>
</form><script>if(location.search)document.querySelector("[data-filters]").setAttribute("aria-busy","true")</script>`;
  const groups = atlas.realms
    .map(
      realm =>
        `<section class="shelf" ${hue(realm)}><h2><a href="${link(realm.page.url)}">${escapeHtml(titleOf(realm.page))}</a></h2><ul class="rows">${realm.entries.map(page => row(atlas.byPage.get(page)!, link)).join("")}</ul></section>`,
    )
    .join("");
  return `${filters}<div data-library>${groups}</div>`;
}

function pathCard(path: LearningPath, { atlas, link }: Context, full: boolean) {
  const entries = path.entries.map(page => atlas.byPage.get(page)!);
  const minutes = entries.reduce((sum, entry) => sum + entry.minutes, 0);
  const steps = entries
    .map(
      entry =>
        `<li data-entry="${attr(entry.url)}" ${hue(entry.realm)}><a href="${link(entry.url)}"${full ? "" : ` aria-label="${attr(entry.title)}" title="${attr(entry.title)}"`}>${sigilSvg(entry.url)}${full ? `<span>${escapeHtml(entry.title)}</span><small>${entry.minutes} min</small>` : ""}</a></li>`,
    )
    .join("");
  return `<section class="path" id="${attr(path.slug)}" data-path><h${full ? 2 : 3}>${escapeHtml(path.name)}</h${full ? 2 : 3}><p>${escapeHtml(path.promise)}</p><ol class="${full ? "path__list" : "path__trail"}">${steps}</ol><p class="path__meta"><span data-path-count>${entries.length} entries</span><span>about ${Math.max(1, Math.round(minutes / 60))} h</span><a href="${link(entries[0].url)}" data-path-next>Start</a></p></section>`;
}

const paths = (context: Context) =>
  `<div class="paths paths--full">${context.atlas.paths.map(path => pathCard(path, context, true)).join("")}</div>`;

const booklets = ({ atlas, link }: Context) =>
  `<ul class="booklets">${atlas.booklets
    .map(({ page, minutes }) => {
      const total = [...minutes.values()].reduce((sum, one) => sum + one, 0);
      const chapters = page.children.filter(
        child => child.data.type !== "appendix",
      );
      return `<li>${cover(page)}<div><h2><a href="${link(page.url)}">${escapeHtml(titleOf(page))}</a></h2><p>${escapeHtml(page.data.summary ?? "")}</p><p class="page__meta"><span>${chapters.length} chapters</span><span>about ${Math.max(1, Math.round(total / 60))} h</span></p></div></li>`;
    })
    .join("")}</ul>`;

function practice({ atlas, link }: Context) {
  const option = (realm: Realm) =>
    `<option value="${attr(realm.page.url)}">${escapeHtml(titleOf(realm.page))}</option>`;
  const count = atlas.entries.reduce(
    (sum, entry) => sum + entry.cards.length,
    0,
  );
  return `<div class="deck" data-deck aria-busy="true"></div>
<form class="filters" data-deck-options><label><span>Draw from</span><select name="realm"><option value="">Everything</option><option value="read">What I have read</option>${atlas.realms.map(option).join("")}</select></label></form>
<noscript><p>Practice needs JavaScript. All ${count} questions are also at the end of their entries: start in the <a href="${link("library/")}">library</a>.</p></noscript>`;
}

function arcade({ atlas, link }: Context) {
  const groups = atlas.realms
    .map(realm => {
      const items = realm.entries
        .flatMap(page => {
          const entry = atlas.byPage.get(page)!;
          return entry.figures.map(
            figure =>
              `<li><a href="${link(entry.url)}${figure.id.slice(entry.url.length)}" data-figure="${attr(figure.id)}">${sigilSvg(entry.url)}<strong>${escapeHtml(entry.title)}</strong><span>${escapeHtml(figure.caption)}</span></a></li>`,
          );
        })
        .join("");
      return items
        ? `<section ${hue(realm)}><h2 class="label">${escapeHtml(titleOf(realm.page))}</h2><ul>${items}</ul></section>`
        : "";
    })
    .join("");
  return `<div class="cabinet"><div class="cabinet__stage" data-stage aria-busy="true"></div><div class="cabinet__list">${groups}</div></div>`;
}

const notes =
  () => `<div aria-busy="true"><form class="filters" data-note-filter hidden><label class="filters__text"><span>Filter</span><input type="search" name="text" placeholder="a word, an entry" autocomplete="off"></label><button class="button" type="button" data-markdown>Save as Markdown</button><output></output></form>
<div data-notes></div><noscript><p>Notes are kept in your browser, so they need JavaScript.</p></noscript><div data-yours></div></div>`;

const progress = ({ atlas }: Context) =>
  `<div data-progress aria-busy="true"></div><noscript><p>Progress is kept in your browser, so it needs JavaScript.</p></noscript>
<h2>Collection</h2><div class="collection">${atlas.realms.map(realm => `<section ${hue(realm)}><h3>${escapeHtml(titleOf(realm.page))} <span data-count="${attr(realm.page.url)}">${realm.entries.length}</span></h3><ul class="sigils">${sigils(realm, atlas)}</ul></section>`).join("")}</div><div data-yours aria-busy="true"></div>`;

function sigils(realm: Realm, atlas: Atlas, link?: Link) {
  return realm.entries
    .map(page => {
      const { url, title } = atlas.byPage.get(page)!;
      const href = link ? link(url) : `../${attr(url)}`;
      return `<li data-entry="${attr(url)}"><a href="${href}" title="${attr(title)}" aria-label="${attr(title)}">${sigilSvg(url)}</a></li>`;
    })
    .join("");
}

const FOUR = [
  "......##.",
  ".....###.",
  "....#.##.",
  "...#..##.",
  "..#...##.",
  ".#....##.",
  "#########",
  "......##.",
  "......##.",
];

function lost({ atlas, link }: Context) {
  const to = (url: string, text: string) => {
    if (!atlas.entries.some(entry => entry.url === url)) {
      throw new Error(`the page for a missing address links to ${url}`);
    }
    return `<a href="${link(url)}">${text}</a>`;
  };
  const four = `<path d="${bitmap(FOUR)}"/>`;
  return `<section class="lost" data-lost><div><svg class="lost__art" viewBox="0 0 33 9" shape-rendering="crispEdges" aria-hidden="true">${four}<g class="lost__zero" transform="translate(12)"><path d="${sigilPath("404.html")}"/></g><g transform="translate(24)">${four}</g></svg><h1>There is no page here.</h1>
<p>Every address in this handbook has a sigil, even this one. It is the zero. It will never light up, because there is nothing here to read.</p>
<p class="actions"><button class="button button--main" type="button" data-search-open>Search</button><a class="button" href="${link("library/")}">Library</a><a class="button" href="${link("")}">Home</a></p></div>
<div class="lost__log"><h2 class="label">Lookup</h2><ol data-lost-log><li><span>handbook index</span><b>no match</b></li><li><span>origin</span><b>404</b></li></ol><p class="lost__open" role="status" data-lost-status></p><p class="lost__why" data-lost-why>Three misses in a row, so the ${to("system-design/reliability/circuit-breaker/", "circuit breaker")} is open. The waits doubled for ${to("system-design/reliability/timeouts-and-retries/", "a good reason")}.</p><p class="actions"><button class="button" type="button" data-lost-retry hidden>Retry</button></p></div></section>
<section class="band" data-lost-near hidden><h2>Close by</h2><p>These addresses look the most like the one you asked for.</p><ul class="cards"></ul></section>`;
}

type Layer = "cover" | "page" | "edge" | "line";

/** The open book on the home page, drawn on the same pixel grid as sigils. */
function bookArt(atlas: Atlas) {
  const [width, height, spine] = [104, 78, 52];
  const layers: Record<Layer, string[][]> = {
    cover: [],
    page: [],
    edge: [],
    line: [],
  };
  const put = (layer: Layer, x: number, y: number) => {
    layers[layer][y] ??= Array(width).fill(".");
    layers[layer][y][x] = "#";
  };
  const reach = 40;
  for (let d = 1; d <= reach; d += 1) {
    const lift = Math.round(5 * Math.sin((Math.PI * Math.min(d, 26)) / 34));
    const top = 48 - lift + Math.round((d / reach) ** 2 * 3);
    const bottom = top + 21;
    for (const x of [spine - d, spine + d - 1]) {
      for (let y = top; y <= bottom; y += 1) {
        const edge = y === top || y === bottom || d === reach || d === 1;
        put(edge ? "edge" : "page", x, y);
      }
      for (let y = bottom + 1; y <= bottom + 3; y += 1) put("cover", x, y);
      const inText = d > 5 && d < reach - 4;
      const left = x < spine;
      for (let n = 0; n < 7; n += 1) {
        const y = top + 3 + n * 2;
        const short = n === 6 ? 14 : n % 3 === 1 ? 5 : 0;
        const from = left ? reach - 4 - d : d - 5;
        if (inText && left && from < 30 - short && d % 7 !== n % 7) {
          put("line", x, y);
        }
      }
    }
  }
  const mark = sigilRows("grimoire");
  mark.forEach((cells, y) =>
    [...cells].forEach((cell, x) => {
      if (cell === "#") put("cover", spine + 16 + x, 50 + y);
    }),
  );
  const path = (name: Layer) =>
    `<path class="book__${name}" d="${bitmap(Array.from({ length: height }, (_, y) => (layers[name][y] ?? []).join("")))}"/>`;
  const spots = [
    [10, 22],
    [26, 8],
    [38, 26],
    [48, 5],
    [62, 20],
    [72, 4],
    [86, 18],
  ];
  const rising = spots
    .map(([x, y], index) => {
      const realm = atlas.realms[index % atlas.realms.length];
      const rows = sigilRows(realm.entries[0].url);
      return `<g transform="translate(${x} ${y})"><path class="book__rise" ${hue(realm)} d="${bitmap(rows)}"/></g>`;
    })
    .join("");
  return `<svg class="book" viewBox="4 2 96 76" shape-rendering="crispEdges" aria-hidden="true">${path("page")}${path("line")}${path("edge")}${path("cover")}${rising}</svg>`;
}

function home({ atlas, link, body }: HomeContext) {
  const figures = atlas.entries.reduce(
    (sum, item) => sum + item.figures.length,
    0,
  );
  const questions = atlas.entries.reduce(
    (sum, item) => sum + item.cards.length,
    0,
  );
  const first = atlas.paths[0]?.entries[0] ?? atlas.entries[0]?.page;
  const picks = atlas.entries
    .filter(entry => entry.figures.length)
    .filter((_, index, all) => index % Math.ceil(all.length / 6) === 0)
    .map(
      entry =>
        `<li><a class="card" href="${link("arcade/")}?play=${encodeURIComponent(entry.figures[0].id)}" ${hue(entry.realm)}>${sigilSvg(entry.url)}<strong>${escapeHtml(entry.title)}</strong><p>${escapeHtml(entry.figures[0].caption)}</p></a></li>`,
    )
    .join("");
  const realms = atlas.realms
    .map(
      realm =>
        `<section class="realm" ${hue(realm)}><h3><a href="${link(realm.page.url)}">${escapeHtml(titleOf(realm.page))}</a> <span data-count="${attr(realm.page.url)}">${realm.entries.length}</span></h3><p>${escapeHtml(realm.page.data.summary ?? "")}</p><ul class="sigils">${sigils(realm, atlas, link)}</ul></section>`,
    )
    .join("");
  return `<section class="hero"><div class="hero__copy"><h1>How big systems work, one page at a time.</h1>
<p>A handbook of system design, software engineering, frontend engineering, and AI engineering. Every claim has a source, most ideas have a figure you can operate, and every entry ends with questions to check yourself.</p>
<p class="actions"><a class="button button--main" href="${first ? link(first.url) : "#"}" data-continue>Start reading</a><a class="button" href="${link("practice/")}">Try a question</a><button class="button" type="button" data-surprise>Surprise me</button></p>
<p class="hero__counts"><span><b>${atlas.entries.length}</b> entries</span><span><b>${figures}</b> playable figures</span><span><b>${questions}</b> questions</span></p></div>${bookArt(atlas)}</section>
<div class="desk" data-desk aria-busy="true"></div>
<section class="band band--map"><h2>The map</h2><p>Each sigil is an entry. Read one and it lights up. Lines join an entry to what it builds on.</p>${map({ atlas, link })}</section>
<section class="band"><h2>Pick a path</h2><p>Not sure where to start? Each path is a short, ordered reading list with one goal.</p><div class="paths">${atlas.paths.map(path => pathCard(path, { atlas, link }, false)).join("")}</div></section>
<section class="band"><h2>Play with it</h2><p>Some ideas only click when you push on them. <a href="${link("arcade/")}">All ${figures} figures are in the arcade</a>.</p><ul class="cards cards--play">${picks}</ul></section>
<section class="band"><h2>Browse by section</h2><div class="realms">${realms}</div></section>
<section class="band prose about">${body}</section>`;
}

const BODIES: Record<string, (context: HomeContext) => string> = {
  map,
  library,
  paths,
  booklets,
  practice,
  arcade,
  notes,
  progress,
  lost,
};

/** The body of the home page or of a generated page. */
export function pageBody(
  page: Page,
  { atlas, body = "" }: { atlas: Atlas; body?: string },
) {
  const link = linkFrom(page);
  const render = page.kind === "home" ? home : BODIES[page.special!];
  return render({ atlas, link, body });
}
