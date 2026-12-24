/**
 * Handbook shell behavior: reading settings, navigation, contents tracking,
 * code copy, keys, print preparation, and loading the module of the page. Every
 * feature is an enhancement: the page reads fine without this file.
 */
const root = document.documentElement;
const body = document.body;

function initSettings() {
  const panel = document.getElementById("settings");
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const announce = () =>
    document.dispatchEvent(
      new CustomEvent("grimoire:theme", {
        detail: root.dataset.theme ?? (dark.matches ? "dark" : "light"),
      }),
    );
  for (const input of panel?.querySelectorAll("input") ?? []) {
    const { name } = input;
    input.checked = input.value === (root.dataset[name] ?? "");
    input.addEventListener("change", () => {
      if (input.value) root.dataset[name] = input.value;
      else delete root.dataset[name];
      try {
        localStorage.setItem(`grimoire-${name}`, input.value);
      } catch {}
      if (name === "theme") announce();
    });
  }
  dark.addEventListener("change", announce);
}

function initNavigation() {
  const toggle = document.querySelector("[data-nav-toggle]");
  const nav = document.getElementById("nav");
  if (!toggle || !nav) return;
  const set = open => {
    nav.toggleAttribute("data-open", open);
    toggle.setAttribute("aria-expanded", String(open));
  };
  toggle.addEventListener("click", () => set(!nav.hasAttribute("data-open")));
  nav.addEventListener("click", event => {
    if (event.target.closest("a")) set(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") set(false);
  });
  const here = nav.querySelector('[aria-current="page"]');
  if (here) nav.scrollTop = here.offsetTop - nav.clientHeight / 2;
}

function initContents() {
  const links = [...document.querySelectorAll(".toc a")];
  if (links.length === 0) return;
  const bar = document.querySelector("[data-toc-toggle]");
  const label = bar?.querySelector("[data-toc-here]");
  const panel = document.getElementById("toc");
  const set = open => {
    panel.toggleAttribute("data-open", open);
    bar.setAttribute("aria-expanded", String(open));
  };
  if (bar) {
    bar.hidden = false;
    bar.addEventListener("click", () => set(!panel.hasAttribute("data-open")));
    panel.addEventListener("click", event => {
      if (event.target.closest("a")) set(false);
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") set(false);
    });
  }
  const byId = new Map(
    links.map(link => [decodeURIComponent(link.hash.slice(1)), link]),
  );
  const headings = [...byId.keys()]
    .map(id => document.getElementById(id))
    .filter(Boolean);
  const line = document.querySelector(".read-line");
  const prose = document.querySelector(".prose");
  const tail = document.querySelector(
    '[data-sec="related"], [data-sec="sources"]',
  );
  const update = () => {
    const mark = innerHeight * 0.25;
    let active = null;
    for (const heading of headings) {
      if (heading.offsetParent && heading.getBoundingClientRect().top <= mark) {
        active = heading;
      }
    }
    for (const link of links) link.removeAttribute("aria-current");
    const current = byId.get((active ?? headings[0]).id);
    current?.setAttribute("aria-current", "true");
    if (label)
      label.textContent = active ? current.textContent : "On this page";
    if (line) {
      const start = prose.getBoundingClientRect().top;
      const end = tail
        ? tail.getBoundingClientRect().top
        : prose.getBoundingClientRect().bottom;
      const done = (innerHeight * 0.7 - start) / Math.max(1, end - start);
      line.style.setProperty("--done", Math.min(1, Math.max(0, done)));
    }
  };
  let queued = false;
  addEventListener(
    "scroll",
    () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        update();
      });
    },
    { passive: true },
  );
  update();
}

function initCopy() {
  if (!navigator.clipboard) return;
  for (const button of document.querySelectorAll(".code__copy")) {
    button.hidden = false;
    button.addEventListener("click", async () => {
      const code = button.parentElement.querySelector("pre");
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = "Copied";
      setTimeout(() => (button.textContent = "Copy"), 1500);
    });
  }
}

function initSearch() {
  const load = () => import("./search.js");
  for (const button of document.querySelectorAll("[data-search-open]")) {
    button.addEventListener("click", async () => (await load()).open());
  }
}

function initKeys() {
  const panel = document.getElementById("settings");
  document.addEventListener("keydown", async event => {
    const { key, target } = event;
    if (key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      (await import("./search.js")).open();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    if (document.querySelector("dialog[open]")) return;
    if (key === "/") {
      event.preventDefault();
      (await import("./search.js")).open();
    } else if (key === "?") panel?.togglePopover();
    else if (key === "[") document.querySelector(".pager__link--prev")?.click();
    else if (key === "]") document.querySelector(".pager__link--next")?.click();
    else if (key === "r")
      document.querySelector('[data-view-set="review"]')?.click();
  });
}

function initPrint() {
  let opened = [];
  addEventListener("beforeprint", () => {
    opened = [...document.querySelectorAll("details:not([open])")];
    for (const details of opened) details.open = true;
  });
  addEventListener("afterprint", () => {
    for (const details of opened) details.open = false;
    opened = [];
  });
}

initSettings();
initNavigation();
initContents();
initCopy();
initSearch();
initKeys();
initPrint();

if (document.querySelector(".figure")) import("./figure-tools.js");
if (document.querySelector(".interactive")) import("./figure-controls.js");
if ("charts" in body.dataset) import("./charts.js");
if (body.dataset.mermaid) import("./diagrams.js");

const MODULES = {
  home: [
    () => import("./map.js"),
    () => import("./paths.js"),
    () => import("./home.js"),
  ],
  entry: [() => import("./reader.js"), () => import("./annotate.js")],
  map: [() => import("./map.js")],
  library: [() => import("./library.js")],
  paths: [() => import("./paths.js")],
  practice: [() => import("./practice.js")],
  arcade: [() => import("./arcade.js")],
  notes: [() => import("./notes.js")],
  progress: [() => import("./progress.js")],
};
import("./store.js");
for (const load of MODULES[body.dataset.page] ?? []) load();
