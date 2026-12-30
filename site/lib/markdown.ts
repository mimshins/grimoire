/**
 * The Markdown → HTML pipeline.
 *
 * Remark-parse → remark-gfm → figures, callouts, links (mdast) → remark-rehype →
 * highlight, headings and sections, tables, images (hast) → rehype-stringify.
 *
 * It implements the authoring conventions in `docs/authoring.md` and
 * `docs/figures.md`: figure fences (`mermaid`, `chart`, `figure`) with
 * captions, GitHub-style callouts, sectioned headings with stable anchors, and
 * link rewriting.
 */
import path from "node:path";

import type {
  Element,
  ElementContent,
  Properties,
  Root as HtmlRoot,
} from "hast";
import type {
  Code,
  Definition,
  Image,
  Link,
  Paragraph,
  PhrasingContent,
  Root,
  RootContent,
} from "mdast";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import type { Highlighter } from "shiki";
import { type Processor, unified } from "unified";
import { SKIP, visit, type VisitorResult } from "unist-util-visit";
import { parse as parseYaml } from "yaml";

import { parseChartSpec, renderChartParts } from "./chart.ts";
import type { Frontmatter, Heading, Page, Rendered, Uses } from "./types.ts";
import { escapeHtml, isExternal, relativeUrl, slugify } from "./urls.ts";

export const FIGURE_FENCES = ["mermaid", "chart", "figure"];
export const CALLOUTS: Record<string, string> = {
  NOTE: "Note",
  TIP: "Tip",
  IMPORTANT: "Important",
  WARNING: "Warning",
  CAUTION: "Caution",
};
export const THEMES = { light: "github-light", dark: "vitesse-dark" };

const CAPTION = /^Figure:\s*/;
const CALLOUT = /^\[!([A-Z]+)\][ \t]*\n?/;
const FENCE = /^[ \t]{0,3}(?:```|~~~)[ \t]*([\w+#.-]*)/gmu;

type Address = Pick<Page, "file" | "url">;

/** How a page is rendered when it becomes a part of one long document. */
export type Binding = {
  /** Goes before every id, so that no two pages share one. */
  prefix: string;
  /** The address of the document. */
  url: string;
  /**
   * Where a link to a page or a file leads: an id in the document, or an
   * address outside it.
   */
  target: (url: string, hash: string) => { id: string } | { href: string };
};

/** What one render collects, carried in the file's `data`. */
type RenderData = {
  page: Address & { data?: Frontmatter };
  binding?: Binding;
  title?: string;
  toc: Heading[];
  errors: string[];
  uses: Uses;
};
type File = { data: object };
type Names = { figures: Set<string> };
type Targets = { pages: Map<string, Pick<Page, "url">>; assets: Set<string> };

const text = (value: string): PhrasingContent => ({ type: "text", value });
const html = (value: string): PhrasingContent => ({ type: "html", value });
const element = (
  type: string,
  hName: string,
  hProperties: Properties,
  children: RootContent[],
) => ({ type, data: { hName, hProperties }, children }) as RootContent;

function toText(node: object): string {
  const { value, children } = node as { value?: unknown; children?: object[] };
  if (typeof value === "string") return value;
  return (children ?? []).map(toText).join("");
}

/** Any other key becomes an attribute of the figure's element. */
type FigureSpec = { name: string; alt: string; guide: string[] };

/** Parses a `figure` fence: an interactive figure named after its module. */
export function parseFigureSpec(source: string): {
  spec: FigureSpec | null;
  errors: string[];
} {
  let spec;
  try {
    spec = parseYaml(source);
  } catch (error) {
    return {
      spec: null,
      errors: [`invalid YAML: ${(error as Error).message}`],
    };
  }
  const errors = [];
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) {
    return { spec: null, errors: ["the spec must be a YAML mapping"] };
  }
  if (typeof spec.name !== "string" || !/^[a-z][a-z0-9-]*$/.test(spec.name)) {
    errors.push("name is required (kebab-case, matches site/assets/figures)");
  }
  if (typeof spec.alt !== "string" || !spec.alt.trim()) {
    errors.push("alt is required: say what the figure shows without it");
  }
  const guide = spec.guide;
  const isText = (item: unknown) =>
    typeof item === "string" && item.trim() !== "";
  if (!Array.isArray(guide) || guide.length < 2 || !guide.every(isText)) {
    errors.push(
      "guide is required: at least two lines saying what the reader is seeing",
    );
  }
  return { spec: errors.length ? null : spec, errors };
}

/** The caption paragraph that follows a figure fence, or `null`. */
export function captionOf(node?: RootContent) {
  if (node?.type !== "paragraph" || node.children.length !== 1) return null;
  const [emphasis] = node.children;
  if (emphasis.type !== "emphasis") return null;
  const [first, ...rest] = emphasis.children;
  if (first?.type !== "text" || !CAPTION.test(first.value)) return null;
  return [text(first.value.replace(CAPTION, "")), ...rest];
}

function remarkTitle() {
  return (tree: Root, file: File) => {
    const index = tree.children.findIndex(
      node => node.type === "heading" && node.depth === 1,
    );
    if (index === -1) return;
    (file.data as RenderData).title = toText(tree.children[index]);
    tree.children.splice(index, 1);
  };
}

function remarkFigures(this: Processor, { figures }: Names) {
  const parse = (source: string) => {
    const [first] = (this.parse(source) as Root).children;
    return (first as Paragraph | undefined)?.children ?? [];
  };
  return (tree: Root, file: File) => {
    const { uses, errors, page } = file.data as RenderData;
    const chapter = page.data?.chapter;
    const series = chapter === undefined ? "" : `${chapter}.`;
    let count = 0;

    const body = (node: Code) => {
      if (node.lang === "text") {
        const alt = node.meta
          ? ` role="img" aria-label="${escapeHtml(node.meta)}"`
          : "";
        const chars = Math.max(
          ...node.value.split("\n").map(line => [...line].length),
        );
        return {
          kind: "text",
          children: [
            html(
              `<div class="drawing" style="--chars:${chars}" tabindex="0"><pre${alt}>${escapeHtml(node.value)}</pre></div>`,
            ),
          ],
        };
      }

      if (node.lang === "mermaid") {
        uses.mermaid = true;
        return {
          kind: "diagram",
          children: [
            html(
              `<div class="diagram"><pre class="mermaid" data-diagram>${escapeHtml(node.value.trim())}</pre></div>`,
            ),
          ],
        };
      }

      if (node.lang === "chart") {
        const { spec, errors: found } = parseChartSpec(node.value);
        if (!spec) {
          errors.push(...found.map(error => `chart: ${error}`));
          return null;
        }
        uses.chart = true;
        const source = parse(spec.source);
        const chart = element(
          "chart",
          "div",
          { className: ["chart", `chart--${spec.type}`], dataChart: "" },
          [
            html(renderChartParts(spec)),
            element("chartSource", "p", { className: ["chart__source"] }, [
              text("Source: "),
              ...source,
            ]),
          ],
        );
        return { kind: "chart", children: [chart] };
      }

      const { spec, errors: found } = parseFigureSpec(node.value);
      if (spec && !figures.has(spec.name)) {
        found.push(`no module at site/assets/figures/${spec.name}.ts`);
      }
      if (!spec || found.length) {
        errors.push(...found.map(error => `figure: ${error}`));
        return null;
      }
      uses.figures.add(spec.name);
      const { name, alt, guide, ...rest } = spec;
      const attrs = Object.entries(rest)
        .map(([key, value]) => ` ${escapeHtml(key)}="${escapeHtml(value)}"`)
        .join("");
      const lines = guide.map(line =>
        element("guideLine", "li", {}, parse(line)),
      );
      return {
        kind: "interactive",
        children: [
          element("interactive", "div", { className: ["interactive"] }, [
            html(
              `<gr-${name}${attrs}><p class="figure__fallback">Interactive figure: ${escapeHtml(alt)} It needs JavaScript to run.</p></gr-${name}>`,
            ),
            element("guide", "div", { className: ["figure__guide"] }, [
              element(
                "guideLabel",
                "p",
                { className: ["figure__guide-label"] },
                [text("Reading this figure")],
              ),
              element("guideList", "ul", {}, lines),
            ]),
          ]),
        ],
      };
    };

    visit(tree, "code", (node, index, parent) => {
      if (index === undefined || !parent) return;
      const caption = captionOf(parent.children[index + 1]);
      const isDrawing = node.lang === "text" && caption !== null;
      if (!isDrawing && !FIGURE_FENCES.includes(node.lang ?? "")) return;
      const number = ++count;
      const rendered = body(node);
      if (!rendered) return;
      const children = [...rendered.children];
      if (caption) {
        children.push(
          element("figcaption", "figcaption", {}, [
            html(
              `<span class="figure__num">Figure ${series}${number}.</span> `,
            ),
            ...caption,
          ]),
        );
      }
      const figure = element(
        "figure",
        "figure",
        {
          className: ["figure", `figure--${rendered.kind}`],
          id: `figure-${number}`,
        },
        children,
      );
      parent.children.splice(index, caption ? 2 : 1, figure);
      return [SKIP, index + 1];
    });
  };
}

function remarkCallouts() {
  return (tree: Root) => {
    visit(tree, "blockquote", node => {
      const [paragraph] = node.children;
      if (paragraph?.type !== "paragraph") return;
      const [first] = paragraph.children;
      if (first?.type !== "text") return;
      const marker = CALLOUT.exec(first.value);
      const label = marker && CALLOUTS[marker[1]!];
      if (!marker || !label) return;
      first.value = first.value.slice(marker[0].length);
      if (first.value === "") paragraph.children.shift();
      if (paragraph.children[0]?.type === "break") paragraph.children.shift();
      if (paragraph.children.length === 0) node.children.shift();
      node.data = {
        hName: "aside",
        hProperties: {
          className: ["callout", `callout--${marker[1].toLowerCase()}`],
        },
      };
      node.children.unshift(
        element("calloutLabel", "p", { className: ["callout__label"] }, [
          text(label),
        ]) as Paragraph,
      );
    });
  };
}

function remarkLinks({ pages, assets }: Targets) {
  return (tree: Root, file: File) => {
    const { page, binding, errors } = file.data as RenderData;
    const resolve = (node: Link | Image | Definition) => {
      const href = node.url;
      if (!href || href.startsWith("#") || isExternal(href)) return href;
      const [target, hash = ""] = href.split("#");
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(page.file), target!),
      );
      const suffix = hash ? `#${hash}` : "";
      const url = pages.get(resolved)?.url;
      if (url === undefined && !assets.has(resolved)) {
        errors.push(`unresolved link: ${href}`);
        return href;
      }
      if (binding && node.type === "image") {
        return relativeUrl(binding.url, resolved);
      }
      if (binding) {
        const to = binding.target(url ?? resolved, hash);
        if ("href" in to) return to.href;
        node.data = { hProperties: { dataTo: to.id } };
        return `#${to.id}`;
      }
      return relativeUrl(page.url, url ?? resolved) + (url ? suffix : "");
    };
    visit(tree, node => {
      if (
        node.type !== "link" &&
        node.type !== "image" &&
        node.type !== "definition"
      ) {
        return;
      }
      if (node.type === "link" && isExternal(node.url)) {
        node.data = { hProperties: { rel: ["noopener", "noreferrer"] } };
      }
      node.url = resolve(node);
    });
  };
}

/** The number of the page an id is on. `scripts/pdf.ts` fills it in. */
export const pageNumber = (id: string) =>
  `<span data-page-of="${escapeHtml(id)}">000</span>`;

/** Makes a bound page's ids its own, and says where its links lead in print. */
function rehypeBind() {
  return (tree: HtmlRoot, file: File) => {
    const { binding } = file.data as RenderData;
    if (!binding) return;
    visit(tree, "element", node => {
      const { id, href, dataTo } = node.properties;
      if (id) node.properties.id = `${binding.prefix}--${id}`;
      if (typeof dataTo === "string") {
        const number = { type: "raw", value: pageNumber(dataTo) } as const;
        node.children.push(
          { type: "text", value: " (page " },
          number as unknown as ElementContent,
          { type: "text", value: ")" },
        );
      } else if (typeof href === "string" && href.startsWith("#")) {
        node.properties.href = `#${binding.prefix}--${href.slice(1)}`;
      }
    });
  };
}

function rehypeHighlight({ highlighter }: { highlighter: Highlighter }) {
  return (tree: HtmlRoot) => {
    visit(tree, "element", (node, index, parent) => {
      const [code] = node.children;
      if (node.tagName !== "pre" || index === undefined || !parent) return;
      if (code?.type !== "element" || code.tagName !== "code") return;
      const name = ((code.properties.className ?? []) as string[])
        .find(value => String(value).startsWith("language-"))
        ?.slice("language-".length);
      const loaded = name && highlighter.getLoadedLanguages().includes(name);
      const [pre] = highlighter.codeToHast(toText(code).replace(/\n$/, ""), {
        lang: loaded ? name : "text",
        themes: THEMES,
        defaultColor: false,
      }).children as Element[];
      const chrome: Element[] = [];
      if (name) {
        chrome.push({
          type: "element",
          tagName: "span",
          properties: { className: ["code__lang"] },
          children: [{ type: "text", value: name }],
        });
      }
      chrome.push({
        type: "element",
        tagName: "button",
        properties: { className: ["code__copy"], type: "button", hidden: true },
        children: [{ type: "text", value: "Copy" }],
      });
      parent.children[index] = {
        type: "element",
        tagName: "div",
        properties: { className: ["code"] },
        children: [...chrome, pre!],
      };
      return SKIP;
    });
  };
}

function rehypeStructure() {
  return (tree: HtmlRoot, file: File) => {
    const seen = new Map<string, number>();
    const { toc } = file.data as RenderData;
    const children: HtmlRoot["children"] = [];
    let section: Element | null = null;

    for (const node of tree.children) {
      const tag = node.type === "element" ? node : null;
      if (tag?.properties.dataFootnotes !== undefined) {
        tag.children = tag.children.filter(
          child => child.type !== "element" || child.tagName !== "h2",
        );
      }
      const level = /^h([2-6])$/.exec(tag?.tagName ?? "")?.[1];
      if (tag && level) {
        const label = toText(tag);
        const slug = slugify(label, seen);
        tag.properties.id = slug;
        tag.children.push({
          type: "element",
          tagName: "a",
          properties: {
            className: ["anchor"],
            href: `#${slug}`,
            ariaLabel: `Link to “${label}”`,
          },
          children: [{ type: "text", value: "#" }],
        });
        if (level === "2" || level === "3") {
          toc.push({ depth: Number(level), text: label, slug });
        }
        if (level === "2") {
          section = {
            type: "element",
            tagName: "section",
            properties: { className: ["sec"], dataSec: slug },
            children: [],
          };
          children.push(section);
        }
      }
      const sources =
        tag?.properties.dataFootnotes === undefined
          ? undefined
          : children.find(
              (child): child is Element =>
                child.type === "element" &&
                child.properties.dataSec === "sources",
            );
      ((sources ?? section)?.children ?? children).push(node as ElementContent);
    }
    tree.children = children;

    const backrefs = new Set();
    visit(tree, "element", (node, index, parent): VisitorResult => {
      if (node.properties.dataFootnoteRef !== undefined) {
        delete node.properties.ariaDescribedBy;
      }
      if (index === undefined || !parent) return;
      // A source cited n times gets one link back, to its first citation.
      if (node.properties.dataFootnoteBackref !== undefined) {
        if (backrefs.has(parent)) {
          const before = parent.children[index - 1];
          const drop = before?.type === "text" && !before.value.trim() ? 2 : 1;
          parent.children.splice(index - drop + 1, drop);
          return index - drop + 1;
        }
        backrefs.add(parent);
      }
      if (node.tagName === "img") {
        node.properties.loading = "lazy";
        node.properties.decoding = "async";
      }
      if (node.tagName === "table") {
        parent.children[index] = {
          type: "element",
          tagName: "div",
          properties: { className: ["table-wrap"], tabIndex: 0 },
          children: [node],
        };
        return SKIP;
      }
    });
  };
}

/** Fence languages a document uses, to load only those Shiki grammars. */
export function fenceLanguages(markdown: string) {
  const languages = new Set<string>();
  for (const match of markdown.matchAll(FENCE)) {
    const name = match[1]?.toLowerCase();
    if (name && !FIGURE_FENCES.includes(name)) languages.add(name);
  }
  return [...languages];
}

export function createMarkdown({
  highlighter,
  pages,
  assets,
  figures,
}: {
  /** Has the themes loaded. */
  highlighter: Highlighter;
} & Targets &
  Names) {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkTitle)
    .use(remarkFigures, { figures })
    .use(remarkCallouts)
    .use(remarkLinks, { pages, assets })
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeHighlight, { highlighter })
    .use(rehypeStructure)
    .use(rehypeBind)
    .use(rehypeStringify, { allowDangerousHtml: true })
    .freeze();

  return {
    /** Renders a page body; returns the HTML and what the page needs. */
    async render(
      page: Address & Pick<Page, "body"> & { data?: Frontmatter },
      binding?: Binding,
    ): Promise<Rendered & { title?: string; errors: string[] }> {
      const data: RenderData = {
        page,
        binding,
        toc: [],
        errors: [],
        uses: { mermaid: false, chart: false, figures: new Set() },
      };
      const file = await processor.process({ value: page.body, data });
      return {
        html: String(file),
        title: data.title,
        toc: data.toc,
        errors: data.errors,
        uses: data.uses,
        words: page.body.split(/\s+/).filter(Boolean).length,
      };
    },
  };
}
