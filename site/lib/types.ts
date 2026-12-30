/** The shapes the engine passes around: pages, rendered pages, and the atlas. */

/** Frontmatter as YAML gives it. `scripts/check.ts` is what validates it. */
export type Frontmatter = {
  title?: string;
  summary?: string;
  type?: string;
  status?: string;
  tags?: string[];
  covers?: string;
  "last-verified"?: Date | string;
  aliases?: unknown;
  terms?: unknown;
  requires?: unknown;
  /** A booklet's chapter: its number, or the letter of an appendix. */
  chapter?: number | string;
};

export type Page = {
  /** Path relative to `content/`. */
  file: string;
  url: string;
  kind: "home" | "section" | "entry" | "generated" | "booklet" | "chapter";
  /** The name of a generated page, such as `map`. */
  special?: string;
  generated?: boolean;
  /** Where the site is, for a page that the host serves at any address. */
  base?: string;
  title?: string;
  /** The day of the last commit to the file, `YYYY-MM-DD`. */
  updated?: string;
  data: Frontmatter;
  body: string;
  children: Page[];
  parent: Page | null;
  requires: Page[];
  referencedBy: Page[];
};

/** A page that has a Markdown source. */
export type SourcePage = Page & {
  hasFrontmatter: boolean;
  frontmatterError: string | null;
  /** The line of the file on which the body starts. */
  bodyLine: number;
  /** Children the index does not link to. */
  unlisted: string[];
};

export type Content = {
  /** Keyed by path relative to `content/`. */
  pages: Map<string, SourcePage>;
  /** The flattened reading order; the booklets come after the handbook. */
  order: SourcePage[];
  /** The index page of every booklet; its children are the chapters. */
  booklets: SourcePage[];
  /** Files to copy as they are. */
  assets: string[];
  root: SourcePage | undefined;
};

export type Heading = { depth: number; text: string; slug: string };

/** What a page needs in the browser. */
export type Uses = {
  mermaid?: boolean;
  chart?: boolean;
  figures: Set<string>;
};

export type Rendered = {
  html: string;
  toc: Heading[];
  uses: Uses;
  words: number;
};

export type Card = { id: string; question: string; answer: string };

export type Figure = {
  id: string;
  name: string | undefined;
  caption: string;
  html: string;
};

/** A section that holds entries, with its hue. */
export type Realm = { page: Page; index: number; hue: number; entries: Page[] };

export type Entry = {
  page: Page;
  realm: Realm;
  url: string;
  title: string;
  summary: string;
  type: string;
  minutes: number;
  cards: Card[];
  figures: Figure[];
  links: string[];
};

export type LearningPath = {
  name: string;
  slug: string;
  promise: string;
  entries: Page[];
};

/** A `##` of a booklet's index, and the chapters it lists. */
export type Part = { title: string; chapters: Page[] };

export type Booklet = {
  page: Page;
  parts: Part[];
  /** Reading time by chapter. */
  minutes: Map<Page, number>;
};

export type Atlas = {
  booklets: Booklet[];
  realms: Realm[];
  realmOf: Map<Page, Realm>;
  entries: Entry[];
  byPage: Map<Page, Entry>;
  paths: LearningPath[];
};

/** Turns a site URL into one relative to the page being written. */
export type Link = (url: string) => string;

/** A page as the browser knows it: a row of `handbook.json`. */
export type IndexPage = {
  url: string;
  title: string;
  summary: string;
  section: string;
  kind: Page["kind"];
  realm?: string;
  hue?: number;
  type?: string;
  minutes?: number;
  links?: string[];
  cards?: number;
  tags: string[];
  names: { name: string; anchor: string }[];
  headings: { text: string; slug: string }[];
};

/** The JSON files the build writes for the browser, by name. */
export type ClientData = {
  handbook: IndexPage[];
  words: Record<string, string>;
  cards: (Card & { url: string })[];
  figures: (Figure & { url: string })[];
};
