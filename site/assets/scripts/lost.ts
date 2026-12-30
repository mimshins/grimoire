/**
 * The page for a missing address: the sigil of the address that was asked for,
 * a retry that backs off the way a client should, and the closest real entries.
 */
import { el } from "./dom.ts";
import { addressOf, closest, WAITS } from "./lost-model.ts";
import { sigilPath, sigilSvg } from "./sigil.ts";
import * as store from "./store.ts";

const find = <Found extends Element = HTMLElement>(selector: string) =>
  document.querySelector<Found>(selector)!;

const address = addressOf(location.pathname, store.href(""));
const zero = find<SVGGElement>(".lost__zero");
const log = find("[data-lost-log]");
const status = find("[data-lost-status]");
const retry = find("[data-lost-retry]");

zero.querySelector("path")!.setAttribute("d", sigilPath(address));
log.prepend(el("li", {}, el("span", {}, `GET /${address.slice(0, -1)}`)));

const sleep = (seconds: number) =>
  new Promise(resolve => void setTimeout(resolve, seconds * 1000));

async function ask() {
  try {
    const { ok, status: code } = await fetch(location.href, {
      method: "HEAD",
      cache: "no-store",
    });
    return ok ? "found" : String(code);
  } catch {
    return "no answer";
  }
}

let tries = 0;
let waiting = false;
retry.addEventListener("click", async () => {
  if (waiting || tries === WAITS.length) return;
  waiting = true;
  retry.setAttribute("aria-disabled", "true");
  const wait = WAITS[tries++];
  for (let left = wait; left > 0; left--) {
    status.textContent = `Retrying in ${left} s`;
    await sleep(1);
  }
  zero.classList.add("lost__zero--try");
  const [answer] = await Promise.all([ask(), sleep(0.6)]);
  zero.classList.remove("lost__zero--try");
  if (answer === "found") {
    location.reload();
    return;
  }
  log.append(
    el(
      "li",
      {},
      el("span", {}, `retry ${tries}, after ${wait} s`),
      el("b", {}, answer),
    ),
  );
  waiting = false;
  if (tries < WAITS.length) {
    status.textContent = "Still nothing.";
    retry.removeAttribute("aria-disabled");
    return;
  }
  status.textContent = "Breaker open. No more retries.";
  find("[data-lost]").dataset.open = "";
});
retry.hidden = false;

const pages = await store.pages();
const near = closest(
  address,
  pages.filter(page => page.kind === "entry"),
);
if (near.length) {
  const section = find("[data-lost-near]");
  section.querySelector("ul")!.append(
    ...near.map(page =>
      el(
        "li",
        {},
        el(
          "a",
          {
            class: "card",
            href: store.href(page.url),
            "data-entry": page.url,
            style: `--hue:${page.hue}`,
            html: sigilSvg(page.url),
          },
          el("strong", {}, page.title),
          el("span", {}, page.section),
        ),
      ),
    ),
  );
  store.paint(section);
  section.hidden = false;
}
