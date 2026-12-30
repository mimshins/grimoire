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
  const set = (open: boolean) => {
    nav.toggleAttribute("data-open", open);
    toggle.setAttribute("aria-expanded", String(open));
  };
  toggle.addEventListener("click", () => set(!nav.hasAttribute("data-open")));
  nav.addEventListener("click", event => {
    if ((event.target as Element).closest("a")) set(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") set(false);
  });
  const here = nav.querySelector<HTMLElement>('[aria-current="page"]');
  if (here) nav.scrollTop = here.offsetTop - nav.clientHeight / 2;
}

function initContents() {
  const links = [...document.querySelectorAll<HTMLAnchorElement>(".toc a")];
  if (links.length === 0) return;
  const bar = document.querySelector<HTMLElement>("[data-toc-toggle]");
  const label = bar?.querySelector("[data-toc-here]");
  const panel = document.getElementById("toc")!;
  const set = (open: boolean) => {
    panel.toggleAttribute("data-open", open);
    bar!.setAttribute("aria-expanded", String(open));
  };
  if (bar) {
    bar.addEventListener("click", () => set(!panel.hasAttribute("data-open")));
    panel.addEventListener("click", event => {
      if ((event.target as Element).closest("a")) set(false);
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
    .filter(heading => heading !== null);
  const line = document.querySelector<HTMLElement>(".read-line");
  const prose = document.querySelector(".prose")!;
  const tail = document.querySelector(
    '[data-sec="related"], [data-sec="sources"]',
  );
  const update = () => {
    const mark = innerHeight * 0.25;
    let active: HTMLElement | null = null;
    for (const heading of headings) {
      if (heading.offsetParent && heading.getBoundingClientRect().top <= mark) {
        active = heading;
      }
    }
    for (const link of links) link.removeAttribute("aria-current");
    const current = byId.get((active ?? headings[0]).id);
    current?.setAttribute("aria-current", "true");
    if (label)
      label.textContent = active ? current!.textContent : "On this page";
    if (line) {
      const start = prose.getBoundingClientRect().top;
      const end = tail
        ? tail.getBoundingClientRect().top
        : prose.getBoundingClientRect().bottom;
      const done = (innerHeight * 0.7 - start) / Math.max(1, end - start);
      line.style.setProperty("--done", String(Math.min(1, Math.max(0, done))));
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
  for (const button of document.querySelectorAll<HTMLElement>(".code__copy")) {
    button.hidden = false;
    button.addEventListener("click", async () => {
      const code = button.parentElement!.querySelector("pre")!;
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = "Copied";
      setTimeout(() => (button.textContent = "Copy"), 1500);
    });
  }
}

function initSearch() {
  const load = () => import("./search.ts");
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
      (await import("./search.ts")).open();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((target as Element).tagName)) return;
    if (document.querySelector("dialog[open]")) return;
    if (key === "/") {
      event.preventDefault();
      (await import("./search.ts")).open();
    } else if (key === "?") panel?.togglePopover();
    else if (key === "[")
      document.querySelector<HTMLElement>(".pager__link--prev")?.click();
    else if (key === "]")
      document.querySelector<HTMLElement>(".pager__link--next")?.click();
    else if (key === "r")
      document.querySelector<HTMLElement>('[data-view-set="review"]')?.click();
  });
}

function initPrint() {
  let opened: HTMLDetailsElement[] = [];
  addEventListener("beforeprint", () => {
    opened = [
      ...document.querySelectorAll<HTMLDetailsElement>("details:not([open])"),
    ];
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

if (document.querySelector(".figure")) import("./figure-tools.ts");
if (document.querySelector(".interactive")) import("./figure-controls.ts");
if ("charts" in body.dataset) import("./charts.ts");
if (body.dataset.mermaid) import("./diagrams.ts");

const MODULES: Record<string, (() => Promise<unknown>)[]> = {
  home: [
    () => import("./map.ts"),
    () => import("./paths.ts"),
    () => import("./home.ts"),
  ],
  entry: [() => import("./reader.ts"), () => import("./annotate.ts")],
  chapter: [() => import("./annotate.ts")],
  map: [() => import("./map.ts")],
  library: [() => import("./library.ts")],
  paths: [() => import("./paths.ts")],
  practice: [() => import("./practice.ts")],
  arcade: [() => import("./arcade.ts")],
  notes: [() => import("./notes.ts")],
  progress: [() => import("./progress.ts")],
  lost: [() => import("./lost.ts")],
};
import("./store.ts");
for (const load of MODULES[body.dataset.page!] ?? []) load();
