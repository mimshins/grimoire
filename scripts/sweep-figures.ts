/**
 * `pnpm sweep:figures [entry…] [--shots <dir>]` — looks at figures in a real
 * browser, which the other checks cannot do. For each entry it loads the built
 * page in headless Chrome at desktop and phone width, operates every control of
 * every interactive figure, and fails when the figure contract
 * (`docs/figures.md`) is broken: a figure that changes size when operated, a
 * diagram that did not render, that the page's CSS hides, or whose text is too
 * small to read, a script error,
 * horizontal overflow, a missing status readout, or decoration the design
 * forbids. With `--shots` it also saves a picture of every figure in both
 * themes and at phone width.
 *
 * It reads `dist/`, so build first. A page is named by its slug or content path.
 * The chapters of a booklet that is not published are swept only after
 * `pnpm build --drafts`.
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { CONTENT_DIR, DIST_DIR } from "../site/lib/build.ts";
import { loadContent } from "../site/lib/content.ts";
import type { Page } from "../site/lib/types.ts";
import { openTab } from "./lib/chrome.ts";

const WIDTHS = [1280, 390];
/** The smallest text a diagram may show, in pixels. */
const READABLE = 10;
/** What a sweep finds on one page. */
type Swept = {
  id: string;
  tag: string;
  upgraded: boolean;
  operations?: number;
  heights?: number[];
  overflow?: number;
  status?: boolean;
  style?: string[];
};
/** The parts of the DevTools Protocol events that the sweep reads. */
type Thrown = {
  exceptionDetails: { text: string; exception?: { description?: string } };
};
type Logged = {
  type: string;
  args: { value?: unknown; description?: string }[];
};
/** Runs in the page: operates every interactive figure and measures it. */
async function sweepPage() {
  const wait = (ms: number) =>
    new Promise(resolve => void setTimeout(resolve, ms));
  const fire = (control: Element, type: string) =>
    control.dispatchEvent(new Event(type, { bubbles: true }));
  const page = {
    overflow: document.documentElement.scrollWidth - innerWidth,
    diagrams: [
      ...document.querySelectorAll<HTMLElement>("pre[data-diagram]"),
    ].map(pre => Boolean(pre.dataset.rendered)),
    hidden: [
      ...document.querySelectorAll(
        "pre[data-diagram] svg :is(rect, path, line, polygon, circle, text)",
      ),
    ].filter(shape => getComputedStyle(shape).visibility !== "visible").length,
    spills: [...document.querySelectorAll("pre[data-diagram] svg")].flatMap(
      (svg, index) => {
        const shapes = "rect, polygon:not(.arrowhead), circle, ellipse";
        const spilled: string[] = [];
        for (const label of svg.querySelectorAll("text, foreignObject")) {
          const box = label.getBoundingClientRect();
          if (!box.width || !label.textContent!.trim()) continue;
          let shape: Element | undefined;
          for (let g = label.parentElement; g && g !== svg && !shape;) {
            shape = [...g.children].find(child => {
              if (!child.matches(shapes) || child.contains(label)) return false;
              const r = child.getBoundingClientRect();
              return (
                r.left < box.right &&
                box.left < r.right &&
                r.top < box.bottom &&
                box.top < r.bottom
              );
            });
            g = g.parentElement;
          }
          if (!shape) continue;
          const r = shape.getBoundingClientRect();
          const out = Math.max(
            r.left - box.left,
            box.right - r.right,
            r.top - box.top,
            box.bottom - r.bottom,
          );
          if (out > 1)
            spilled.push(
              `diagram ${index + 1}: "${label.textContent!.trim()}" spills ${Math.round(out)}px`,
            );
        }
        return spilled;
      },
    ),
    text: [
      ...document.querySelectorAll<SVGSVGElement>("pre[data-diagram] svg"),
    ].map(svg => {
      const scale = svg.getScreenCTM()!.a;
      const sizes = [...svg.querySelectorAll("text, foreignObject *")]
        .filter(label => label.textContent!.trim())
        .map(label => parseFloat(getComputedStyle(label).fontSize) * scale);
      return Math.min(...sizes);
    }),
    split: [
      ...document.querySelectorAll<HTMLElement>("pre[data-diagram]"),
    ].flatMap(pre => {
      const words = (text: string) => text.match(/[\p{L}\p{N}]+/gu) ?? [];
      const written = new Set(
        words(pre.dataset.source!.replace(/<br\s*\/?>/g, " ")),
      );
      return [...pre.querySelectorAll("svg tspan")]
        .filter(line => !line.querySelector("tspan"))
        .flatMap(line => words(line.textContent!))
        .filter(word => !written.has(word));
    }),
    drawings: [...document.querySelectorAll<HTMLElement>(".drawing")]
      .filter(drawing => drawing.scrollWidth > drawing.clientWidth)
      .map(drawing => drawing.closest("figure")!.id),
    figures: [] as Swept[],
  };
  for (const figure of document.querySelectorAll(".figure--interactive")) {
    const host = figure.querySelector(".interactive > :first-child")!;
    const root = host.shadowRoot;
    const entry: Swept = {
      id: figure.id,
      tag: host.localName,
      upgraded: !!root,
    };
    page.figures.push(entry);
    if (!root) continue;
    const heights = new Set<number>();
    let overflow = 0;
    const measure = () => {
      heights.add(Math.round(host.getBoundingClientRect().height));
      overflow = Math.max(overflow, host.scrollWidth - host.clientWidth);
    };
    measure();
    let operations = 0;
    for (let pass = 0; pass < 3; pass++) {
      for (const control of root.querySelectorAll<
        HTMLButtonElement | HTMLInputElement | HTMLSelectElement
      >("button, input, select")) {
        if (control instanceof HTMLSelectElement) {
          for (const option of control.options) {
            control.value = option.value;
            fire(control, "input");
            fire(control, "change");
            operations++;
            measure();
          }
        } else if (
          control instanceof HTMLInputElement &&
          (control.type === "range" || control.type === "number")
        ) {
          const min = Number(control.min || 0);
          const max = Number(control.max || 100);
          const last = pass === 0 ? max : min;
          for (const value of [min, max, (min + max) / 2, last]) {
            control.value = String(value);
            fire(control, "input");
            fire(control, "change");
            operations++;
            measure();
          }
        } else {
          if (/reset/i.test(control.textContent) && pass < 2) continue;
          control.click();
          operations++;
          measure();
        }
      }
    }
    await wait(60);
    measure();
    const style = new Set<string>();
    for (const element of root.querySelectorAll("*")) {
      const computed = getComputedStyle(element);
      const name = `<${element.localName}>`;
      const shadow = computed.boxShadow;
      if (shadow !== "none" && !shadow.includes("inset")) {
        style.add(`${name} has a drop shadow`);
      }
      if (computed.textShadow !== "none")
        style.add(`${name} has a text shadow`);
      if (computed.filter !== "none") style.add(`${name} has a filter`);
      if (computed.backgroundImage.includes("gradient")) {
        style.add(`${name} has a gradient background`);
      }
      const typed = [...element.childNodes].some(
        node => node.nodeType === 3 && node.textContent!.trim(),
      );
      if (typed && !/mono/i.test(computed.fontFamily)) {
        style.add(`${name} is not in the mono face`);
      }
    }
    Object.assign(entry, {
      operations,
      heights: [...heights],
      overflow,
      status: Boolean(root.querySelector('[role="status"]')),
      style: [...style],
    });
  }
  return page;
}

/** Runs in the page: where every figure is, for the screenshots. */
function figureBoxes() {
  return [...document.querySelectorAll(".figure")].map(figure => {
    const box = figure.getBoundingClientRect();
    return {
      id: figure.id,
      x: Math.max(0, box.left - 8),
      y: box.top + scrollY - 8,
      width: box.width + 16,
      height: box.height + 16,
    };
  });
}

function parseArguments(argv: string[]) {
  const names: string[] = [];
  let shots: string | null = null;
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === "--shots") shots = path.resolve(argv[++index] ?? "");
    else names.push(argv[index]);
  }
  return { names, shots };
}

async function main() {
  const { names, shots } = parseArguments(process.argv.slice(2));
  const content = await loadContent(CONTENT_DIR);
  const entries = content.order.filter(
    page =>
      page.kind === "entry" ||
      (page.kind === "chapter" &&
        existsSync(path.join(DIST_DIR, page.url, "index.html"))),
  );
  const wanted = names.length
    ? names.map(name => {
        const key = name.replace(/^content\//, "").replace(/\.md$/, "");
        const found = entries.find(
          page => page.file === `${key}.md` || page.file.endsWith(`/${key}.md`),
        );
        if (!found) throw new Error(`no entry named ${name}`);
        return found;
      })
    : entries;
  const tab = await openTab();
  const { send, evaluate } = tab;
  const failures: string[] = [];
  let figures = 0;

  try {
    const errors: string[] = [];
    tab.on((method, params) => {
      if (method === "Runtime.exceptionThrown") {
        const details = (params as Thrown).exceptionDetails;
        errors.push(details.exception?.description ?? details.text);
      }
      if (method === "Runtime.consoleAPICalled") {
        const { type, args } = params as Logged;
        if (type !== "error") return;
        errors.push(args.map(arg => arg.value ?? arg.description).join(" "));
      }
    });
    const open = async (page: Page, width: number, theme: string) => {
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        deviceScaleFactor: 1,
        mobile: width < 600,
      });
      await send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-color-scheme", value: theme }],
      });
      await tab.open(page.url);
    };
    const shoot = async (page: Page, width: number, theme: string) => {
      // Two booklets can have a chapter of the same name.
      const slug = page.file
        .replace(/\.md$/, "")
        .split("/")
        .slice(-2)
        .join("-");
      for (const box of await evaluate(figureBoxes)) {
        const { id, ...clip } = box;
        const { data } = await send<{ data: string }>(
          "Page.captureScreenshot",
          {
            format: "png",
            captureBeyondViewport: true,
            clip: { ...clip, scale: 1 },
          },
        );
        await writeFile(
          path.join(shots!, `${slug}-${id}-${width}-${theme}.png`),
          Buffer.from(data, "base64"),
        );
      }
    };

    if (shots) await mkdir(shots, { recursive: true });
    for (const page of wanted) {
      const fail = (message: string) =>
        failures.push(`${page.file}: ${message}`);
      for (const width of WIDTHS) {
        errors.length = 0;
        await open(page, width, "light");
        if (shots) await shoot(page, width, "light");
        const report = await evaluate(sweepPage);
        const at = `at ${width}px`;
        if (width === WIDTHS[0]) figures += report.figures.length;
        if (report.overflow > 0) {
          fail(`the page scrolls sideways by ${report.overflow}px ${at}`);
        }
        report.diagrams.forEach((rendered, index) => {
          if (!rendered) fail(`diagram ${index + 1} did not render ${at}`);
        });
        report.text.forEach((size, index) => {
          if (size < READABLE) {
            fail(
              `diagram ${index + 1} has text of ${size.toFixed(1)}px ${at}, under ${READABLE}px`,
            );
          }
        });
        if (report.split.length) {
          fail(
            `a diagram splits a word (${[...new Set(report.split)].join(", ")}) ${at}`,
          );
        }
        if (report.hidden) {
          fail(`the page's CSS hides ${report.hidden} diagram shape(s) ${at}`);
        }
        for (const spill of report.spills)
          fail(`${spill} out of its box ${at}`);
        for (const id of report.drawings) {
          fail(`${id}, a drawing in text, scrolls sideways ${at}`);
        }
        for (const figure of report.figures) {
          const name = `${figure.id} <${figure.tag}>`;
          if (!figure.upgraded) {
            fail(`${name} never started ${at}`);
            continue;
          }
          if (figure.heights!.length > 1) {
            const range = `${Math.min(...figure.heights!)}–${Math.max(...figure.heights!)}px`;
            fail(`${name} changes height when operated (${range}) ${at}`);
          }
          if (figure.overflow! > 1) {
            fail(`${name} overflows sideways by ${figure.overflow}px ${at}`);
          }
          if (!figure.status) fail(`${name} has no role="status" readout`);
          if (width === WIDTHS[0]) {
            for (const issue of figure.style!) fail(`${name}: ${issue}`);
          }
        }
        for (const error of new Set(errors))
          fail(`script error ${at}: ${error}`);
      }
      if (shots) {
        await open(page, WIDTHS[0], "dark");
        await shoot(page, WIDTHS[0], "dark");
      }
    }
  } finally {
    await tab.close();
  }

  for (const failure of failures) console.log(failure);
  const summary = `swept ${wanted.length} entr${wanted.length === 1 ? "y" : "ies"}, ${figures} interactive figure(s) at ${WIDTHS.join(" and ")}px: ${failures.length} problem(s)`;
  console.log(summary);
  if (shots) console.log(`pictures in ${shots}`);
  process.exitCode = failures.length ? 1 : 0;
}

main().catch(error => {
  console.error(`sweep-figures: ${error.message}`);
  process.exitCode = 1;
});
