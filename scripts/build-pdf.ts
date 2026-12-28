/**
 * `pnpm build:pdf` — prints every booklet in `dist/` to a PDF beside its pages.
 * It prints twice or more: the first copy says which page each heading is on,
 * and the last one carries those numbers in its contents, its index, and its
 * references. It fails on a diagram that did not draw or a link that leads
 * nowhere, so a broken book is never published.
 *
 * It reads `dist/`, so build first; `pnpm build --drafts` includes the booklets
 * that are not published yet.
 */
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";

import { pdfUrl, printUrl } from "../site/lib/booklet.ts";
import { CONTENT_DIR, DIST_DIR } from "../site/lib/build.ts";
import { loadContent } from "../site/lib/content.ts";
import type { Page } from "../site/lib/types.ts";
import { openTab, type Tab } from "./lib/chrome.ts";
import { pagesOf } from "./lib/pdf.ts";

const MAX_PRINTS = 5;

/** Runs in the page: opens what is folded, and reports what did not draw. */
function prepare() {
  for (const details of document.querySelectorAll("details")) {
    details.open = true;
  }
  return [...document.querySelectorAll<HTMLElement>("pre[data-diagram]")]
    .filter(pre => !pre.dataset.rendered)
    .map(pre => pre.textContent.trim().split("\n")[0]);
}

/** Runs in the page: writes the page numbers in; returns the ids it lacks. */
function fill(places: Record<string, number>) {
  const missing: string[] = [];
  for (const slot of document.querySelectorAll<HTMLElement>("[data-page-of]")) {
    const number = places[slot.dataset.pageOf!];
    if (number) slot.textContent = String(number);
    else missing.push(slot.dataset.pageOf!);
  }
  return missing;
}

async function print(tab: Tab, booklet: Page) {
  await tab.open(printUrl(booklet), 60);
  const undrawn = await tab.evaluate(prepare);
  if (undrawn.length) {
    throw new Error(`these diagrams did not draw: ${undrawn.join(", ")}`);
  }
  let before = "";
  for (let prints = 0; prints < MAX_PRINTS; prints++) {
    const { data } = await tab.send<{ data: string }>("Page.printToPDF", {
      preferCSSPageSize: true,
      printBackground: true,
      generateDocumentOutline: true,
      generateTaggedPDF: true,
    });
    const pdf = Buffer.from(data, "base64");
    const { places, count } = pagesOf(pdf);
    const now = JSON.stringify([...places]);
    if (now === before) return { pdf, count };
    before = now;
    const missing = await tab.evaluate(fill, Object.fromEntries(places));
    if (missing.length) {
      throw new Error(`no heading in the booklet for: ${missing.join(", ")}`);
    }
  }
  throw new Error(`the page numbers did not settle in ${MAX_PRINTS} prints`);
}

const { booklets } = await loadContent(CONTENT_DIR);
const built = booklets.filter(booklet =>
  existsSync(path.join(DIST_DIR, printUrl(booklet), "index.html")),
);
if (built.length) {
  const tab = await openTab();
  try {
    for (const booklet of built) {
      const { pdf, count } = await print(tab, booklet).catch(error => {
        throw new Error(`content/${booklet.file}: ${error.message}`);
      });
      await writeFile(path.join(DIST_DIR, pdfUrl(booklet)), pdf);
      console.log(`printed dist/${pdfUrl(booklet)}: ${count} pages`);
    }
  } finally {
    await tab.close();
  }
} else {
  console.log("no booklet in dist/ to print");
}
