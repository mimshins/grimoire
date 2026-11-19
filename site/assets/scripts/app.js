/**
 * Handbook shell behavior: theme toggle, mobile navigation, table-of-contents
 * tracking, code copy, search, and print preparation. Every feature is an
 * enhancement — the page reads fine without this file.
 */
const root = document.documentElement;
const body = document.body;
const version = new URL(import.meta.url).search;

function initTheme() {
  const toggle = document.querySelector("[data-theme-toggle]");
  const current = () =>
    root.dataset.theme ??
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  toggle?.addEventListener("click", () => {
    const next = current() === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.setItem("grimoire-theme", next);
    } catch {}
    document.dispatchEvent(new CustomEvent("grimoire:theme", { detail: next }));
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    document.dispatchEvent(
      new CustomEvent("grimoire:theme", { detail: current() }),
    );
  });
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
  const byId = new Map(
    links.map(link => [decodeURIComponent(link.hash.slice(1)), link]),
  );
  const headings = [...byId.keys()]
    .map(id => document.getElementById(id))
    .filter(Boolean);
  const update = () => {
    const line = innerHeight * 0.25;
    let active = headings[0];
    for (const heading of headings) {
      if (heading.getBoundingClientRect().top <= line) active = heading;
    }
    for (const link of links) link.removeAttribute("aria-current");
    byId.get(active.id)?.setAttribute("aria-current", "true");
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
  const dialog = document.getElementById("search");
  const input = dialog?.querySelector(".search__input");
  const results = dialog?.querySelector(".search__results");
  const empty = dialog?.querySelector(".search__empty");
  if (!dialog || !input || !results || !empty) return;
  const base = body.dataset.root ?? "./";
  let index = null;
  let selected = 0;

  const load = async () => {
    index ??= await fetch(`${base}search-index.json${version}`).then(
      response => response.json(),
      () => [],
    );
    return index;
  };

  const score = (page, terms) => {
    const title = page.title.toLowerCase();
    const names = (page.names ?? []).join(" · ").toLowerCase();
    const headings = page.headings.join(" ").toLowerCase();
    const rest =
      `${page.summary} ${page.section} ${page.tags.join(" ")}`.toLowerCase();
    let total = 0;
    for (const term of terms) {
      if (title.includes(term)) total += title.startsWith(term) ? 12 : 8;
      else if (names.includes(term)) total += 7;
      else if (headings.includes(term)) total += 4;
      else if (rest.includes(term)) total += 2;
      else return 0;
    }
    return total;
  };

  const select = next => {
    const items = [...results.children];
    if (items.length === 0) return;
    selected = (next + items.length) % items.length;
    items.forEach((item, i) =>
      item.setAttribute("aria-selected", String(i === selected)),
    );
    items[selected].scrollIntoView({ block: "nearest" });
  };

  const render = async () => {
    const pages = await load();
    const terms = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = pages
      .map(page => ({ page, score: terms.length ? score(page, terms) : 1 }))
      .filter(match => match.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);
    results.replaceChildren(
      ...matches.map(({ page }) => {
        const item = document.createElement("li");
        item.setAttribute("role", "option");
        const link = document.createElement("a");
        link.href = base + page.url;
        const title = document.createElement("strong");
        title.textContent = page.title;
        const section = document.createElement("span");
        section.textContent = page.section;
        const summary = document.createElement("p");
        summary.textContent = page.summary;
        link.append(title, section, summary);
        item.append(link);
        return item;
      }),
    );
    empty.hidden = matches.length > 0;
    select(0);
  };

  const open = () => {
    if (dialog.open) return;
    dialog.showModal();
    input.select();
    render();
  };

  document.querySelector("[data-search-open]")?.addEventListener("click", open);
  input.addEventListener("input", render);
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
  input.addEventListener("keydown", event => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      select(selected + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      results.children[selected]?.querySelector("a")?.click();
    }
  });
  document.addEventListener("keydown", event => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName);
    const slash = event.key === "/" && !typing;
    const palette =
      event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey);
    if (slash || palette) {
      event.preventDefault();
      open();
    }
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

initTheme();
initNavigation();
initContents();
initCopy();
initSearch();
initPrint();

if (document.querySelector(".figure")) import(`./figure-tools.js${version}`);
if (document.querySelector(".interactive"))
  import(`./figure-controls.js${version}`);
if ("charts" in body.dataset) import(`./charts.js${version}`);
if (body.dataset.mermaid) import(`./diagrams.js${version}`);
