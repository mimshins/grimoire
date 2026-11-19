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

import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { SKIP, visit } from "unist-util-visit";
import { parse as parseYaml } from "yaml";

import { parseChartSpec, renderChartParts } from "./chart.mjs";
import { escapeHtml, isExternal, relativeUrl, slugify } from "./urls.mjs";

export const FIGURE_FENCES = ["mermaid", "chart", "figure"];
export const CALLOUTS = {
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

const text = value => ({ type: "text", value });
const html = value => ({ type: "html", value });
const element = (type, hName, hProperties, children) => ({
  type,
  data: { hName, hProperties },
  children,
});

function toText(node) {
  if (typeof node.value === "string") return node.value;
  return (node.children ?? []).map(toText).join("");
}

/** Parses a `figure` fence: an interactive figure named after its module. */
export function parseFigureSpec(source) {
  let spec;
  try {
    spec = parseYaml(source);
  } catch (error) {
    return { spec: null, errors: [`invalid YAML: ${error.message}`] };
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
  const isText = item => typeof item === "string" && item.trim() !== "";
  if (!Array.isArray(guide) || guide.length < 2 || !guide.every(isText)) {
    errors.push(
      "guide is required: at least two lines saying what the reader is seeing",
    );
  }
  return { spec: errors.length ? null : spec, errors };
}

/** The caption paragraph that follows a figure fence, or `null`. */
export function captionOf(node) {
  if (node?.type !== "paragraph" || node.children.length !== 1) return null;
  const [emphasis] = node.children;
  if (emphasis.type !== "emphasis") return null;
  const [first, ...rest] = emphasis.children;
  if (first?.type !== "text" || !CAPTION.test(first.value)) return null;
  return [text(first.value.replace(CAPTION, "")), ...rest];
}

function remarkTitle() {
  return (tree, file) => {
    const index = tree.children.findIndex(
      node => node.type === "heading" && node.depth === 1,
    );
    if (index === -1) return;
    file.data.title = toText(tree.children[index]);
    tree.children.splice(index, 1);
  };
}

function remarkFigures({ figures }) {
  const processor = this;
  return (tree, file) => {
    const { uses, errors } = file.data;
    let count = 0;

    const body = node => {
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
        const source = processor.parse(spec.source).children[0]?.children ?? [];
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
        found.push(`no module at site/assets/figures/${spec.name}.js`);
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
        element(
          "guideLine",
          "li",
          {},
          processor.parse(line).children[0]?.children ?? [],
        ),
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
      if (!FIGURE_FENCES.includes(node.lang)) return;
      const number = ++count;
      const rendered = body(node);
      if (!rendered) return;
      const caption = captionOf(parent.children[index + 1]);
      const children = [...rendered.children];
      if (caption) {
        children.push(
          element("figcaption", "figcaption", {}, [
            html(`<span class="figure__num">Figure ${number}.</span> `),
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
  return tree => {
    visit(tree, "blockquote", node => {
      const [paragraph] = node.children;
      const first = paragraph?.type === "paragraph" && paragraph.children[0];
      const marker = first?.type === "text" ? CALLOUT.exec(first.value) : null;
      if (!marker || !CALLOUTS[marker[1]]) return;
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
          text(CALLOUTS[marker[1]]),
        ]),
      );
    });
  };
}

function remarkLinks({ pages, assets }) {
  return (tree, file) => {
    const { page, errors } = file.data;
    const resolve = href => {
      if (!href || href.startsWith("#") || isExternal(href)) return href;
      const [target, hash = ""] = href.split("#");
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(page.file), target),
      );
      const suffix = hash ? `#${hash}` : "";
      if (pages.has(resolved)) {
        return relativeUrl(page.url, pages.get(resolved).url) + suffix;
      }
      if (assets.has(resolved)) return relativeUrl(page.url, resolved);
      errors.push(`unresolved link: ${href}`);
      return href;
    };
    visit(tree, ["link", "image", "definition"], node => {
      if (node.type === "link" && isExternal(node.url)) {
        node.data = { hProperties: { rel: "noopener noreferrer" } };
      }
      node.url = resolve(node.url);
    });
  };
}

function rehypeHighlight({ highlighter }) {
  return tree => {
    visit(tree, "element", (node, index, parent) => {
      const [code] = node.children;
      if (node.tagName !== "pre" || code?.tagName !== "code") return;
      const name = (code.properties.className ?? [])
        .find(value => String(value).startsWith("language-"))
        ?.slice("language-".length);
      const loaded = name && highlighter.getLoadedLanguages().includes(name);
      const [pre] = highlighter.codeToHast(toText(code).replace(/\n$/, ""), {
        lang: loaded ? name : "text",
        themes: THEMES,
        defaultColor: false,
      }).children;
      const chrome = [];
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
        children: [...chrome, pre],
      };
      return SKIP;
    });
  };
}

function rehypeStructure() {
  return (tree, file) => {
    const seen = new Map();
    const { toc } = file.data;
    const children = [];
    let section = null;

    for (const node of tree.children) {
      if (node.properties?.dataFootnotes !== undefined) {
        node.children = node.children.filter(child => child.tagName !== "h2");
      }
      const level = /^h([2-6])$/.exec(node.tagName ?? "")?.[1];
      if (level) {
        const label = toText(node);
        const slug = slugify(label, seen);
        node.properties.id = slug;
        node.children.push({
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
      (section?.children ?? children).push(node);
    }
    tree.children = children;

    const backrefs = new Set();
    visit(tree, "element", (node, index, parent) => {
      if (node.properties.dataFootnoteRef !== undefined) {
        delete node.properties.ariaDescribedBy;
      }
      // A source cited n times gets one link back, to its first citation.
      if (node.properties.dataFootnoteBackref !== undefined && parent) {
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
      if (node.tagName === "table" && parent) {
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
export function fenceLanguages(markdown) {
  const languages = new Set();
  for (const match of markdown.matchAll(FENCE)) {
    const name = match[1]?.toLowerCase();
    if (name && !FIGURE_FENCES.includes(name)) languages.add(name);
  }
  return [...languages];
}

/**
 * @param {object} options
 * @param {object} options.highlighter A Shiki highlighter with the themes
 *   loaded.
 * @param {Map<string, object>} options.pages Pages by content-relative path.
 * @param {Set<string>} options.assets Content-relative asset paths.
 * @param {Set<string>} options.figures Names of the interactive figure modules.
 */
export function createMarkdown({ highlighter, pages, assets, figures }) {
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
    .use(rehypeStringify, { allowDangerousHtml: true })
    .freeze();

  return {
    /** Renders a page body; returns the HTML and what the page needs. */
    async render(page) {
      const data = {
        page,
        toc: [],
        errors: [],
        uses: { mermaid: false, chart: false, figures: new Set() },
      };
      const file = await processor.process({ value: page.body, data });
      return {
        html: String(file),
        title: file.data.title,
        toc: data.toc,
        errors: data.errors,
        uses: data.uses,
        words: page.body.split(/\s+/).filter(Boolean).length,
      };
    },
  };
}
