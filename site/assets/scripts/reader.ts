/**
 * Reading tools on an entry: resume, the review and try-it-first views, graded
 * self-check answers, link previews, and inking the sigil at the end.
 */

import { el } from "./dom.ts";
import { grade } from "./progress-model.ts";
import { sigilRows, sigilSvg } from "./sigil.ts";
import * as store from "./store.ts";

const root = document.documentElement;
const { url, type } = document.body.dataset as { url: string; type: string };
const title = document.querySelector("h1")!.textContent;
const calm = matchMedia("(prefers-reduced-motion: reduce)");

function initResume() {
  const { last } = store.state;
  const target =
    !(url in store.state.read) &&
    last?.url === url &&
    last.slug &&
    document.getElementById(last.slug);
  if (target && !location.hash) {
    const jump = el(
      "a",
      { class: "resume", href: `#${last.slug}` },
      `Continue at “${last.section}”`,
    );
    jump.addEventListener("click", () => jump.remove());
    document.querySelector(".page__head")!.append(jump);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const remember = () => {
    const here = document.querySelector<HTMLAnchorElement>(
      '.toc a[aria-current="true"]',
    );
    if (!here || scrollY < innerHeight) return;
    store.update(
      state => {
        state.last = {
          url,
          title,
          slug: decodeURIComponent(here.hash.slice(1)),
          section: here.textContent,
        };
      },
      { active: false },
    );
  };
  addEventListener(
    "scroll",
    () => {
      clearTimeout(timer);
      timer = setTimeout(remember, 800);
    },
    { passive: true },
  );
}

const HIDDEN = [
  "three-solutions",
  "comparison",
  "recommendation",
  "interview-follow-ups",
  "self-check",
];

function initViews() {
  const bar = document.querySelector<HTMLElement>("[data-views]")!;
  const buttons = [
    ["read", "Read", "The whole entry"],
    ["review", "Review", "Only the summary, figures, tables, and questions"],
    ...(type === "problem"
      ? [["try", "Try it first", "Hide the solutions and start a clock"]]
      : []),
  ].map(([view, label, hint]) =>
    el(
      "button",
      {
        type: "button",
        "data-view-set": view,
        title: hint,
        onclick: () => set(view),
      },
      label,
    ),
  );
  const clock = el("output", { class: "views__clock" });
  let started = 0;
  let ticking: ReturnType<typeof setTimeout> | undefined;
  const tick = () => {
    const seconds = Math.floor((Date.now() - started) / 1000);
    clock.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} of 35:00`;
  };
  const covers = HIDDEN.map(name =>
    document.querySelector(`[data-sec="${name}"]`),
  ).filter(section => section !== null);

  function set(view: string) {
    const next = root.dataset.view === view ? "read" : view;
    root.dataset.view = next;
    for (const button of buttons) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.viewSet === next),
      );
    }
    clearInterval(ticking);
    clock.hidden = next !== "try";
    for (const section of covers) {
      section.toggleAttribute("data-covered", next === "try");
    }
    if (next === "try") {
      started = Date.now();
      tick();
      ticking = setInterval(tick, 1000);
    }
    document.dispatchEvent(new Event("scroll"));
  }

  if (type === "problem") {
    for (const section of covers) {
      const heading = section.querySelector("h2")!;
      heading.after(
        el(
          "button",
          {
            type: "button",
            class: "button cover",
            onclick: () => section.removeAttribute("data-covered"),
          },
          "Show this part",
        ),
      );
    }
  }
  bar.append(...buttons, clock);
  bar.hidden = false;
  const kept = ".figure, .table-wrap, .callout";
  for (const heading of document.querySelectorAll(".prose h3")) {
    let node = heading.nextElementSibling;
    while (node && !node.matches(`h2, h3, ${kept}`)) {
      node = node.nextElementSibling;
    }
    heading.toggleAttribute("data-bare", !node?.matches(kept));
  }
  root.dataset.view = "read";
  buttons[0].setAttribute("aria-pressed", "true");
  clock.hidden = true;
}

async function initSelfCheck() {
  const section = document.querySelector('[data-sec="self-check"]');
  const items = [...(section?.querySelectorAll("details") ?? [])];
  if (items.length === 0) return;
  const cards = (await store.data("cards")).filter(card => card.url === url);
  const score = el("p", { class: "self-score", role: "status" });
  const show = () => {
    const known = cards.filter(
      card => store.state.cards[card.id]?.known,
    ).length;
    const seen = cards.filter(card => store.state.cards[card.id]).length;
    score.textContent = seen ? `${known} of ${cards.length} known` : "";
  };
  items.forEach((details, index) => {
    const card = cards[index];
    if (!card) return;
    const answer = (known: boolean) => {
      store.update(state => {
        state.cards[card.id] = grade(
          state.cards[card.id],
          known,
          store.today(),
        );
      });
      details.dataset.graded = known ? "known" : "missed";
      details.open = false;
      show();
      const next = items.slice(index + 1).find(item => !item.dataset.graded);
      next?.querySelector("summary")!.focus({ preventScroll: true });
    };
    details.append(
      el(
        "p",
        { class: "grade" },
        el(
          "button",
          { type: "button", class: "button", onclick: () => answer(false) },
          "Not yet",
        ),
        el(
          "button",
          {
            type: "button",
            class: "button button--main",
            onclick: () => answer(true),
          },
          "I knew it",
        ),
      ),
    );
    const known = store.state.cards[card.id]?.known;
    if (known !== undefined)
      details.dataset.graded = known ? "known" : "missed";
  });
  section!.append(score);
  show();
}

function drawSigil(host: HTMLElement) {
  const cells = sigilRows(url).flatMap((row, y) =>
    [...row].flatMap((cell, x) => (cell === "#" ? [[x, y]] : [])),
  );
  const order = cells.toSorted(
    ([ax, ay], [bx, by]) =>
      Math.hypot(ax - 4, ay - 4) - Math.hypot(bx - 4, by - 4),
  );
  host.innerHTML = `<svg class="sigil" viewBox="0 0 9 9" shape-rendering="crispEdges" aria-hidden="true">${order
    .map(
      ([x, y], i) =>
        `<rect x="${x}" y="${y}" width="1" height="1" style="--i:${i}"/>`,
    )
    .join("")}</svg>`;
}

function initInk() {
  const box = document.querySelector<HTMLElement>("[data-ink]")!;
  const art = el("span", { class: "finish__sigil", "data-entry": url });
  const text = el("p", { role: "status" });
  const button = el("button", { type: "button", class: "button button--main" });
  drawSigil(art);
  const show = async (fresh?: boolean) => {
    const read = url in store.state.read;
    const count = Object.keys(store.state.read).length;
    button.textContent = read ? "Mark as not read" : "Mark as read";
    button.classList.toggle("button--main", !read);
    text.textContent = read
      ? `Read. This sigil is lit on the map, one of ${count}.`
      : "Done with this one? Light its sigil on the map.";
    box.toggleAttribute("data-fresh", Boolean(fresh) && !calm.matches);
  };
  button.addEventListener("click", () => {
    const read = url in store.state.read;
    store.update(
      state => {
        if (read) delete state.read[url];
        else state.read[url] = store.today();
      },
      { active: !read },
    );
    show(!read);
  });
  document.querySelector('[data-sec="self-check"]')?.after(box);
  box.append(art, el("div", {}, text, button));
  box.hidden = false;
  store.paint(box);
  show();
}

function initPreviews() {
  if (!matchMedia("(hover: hover)").matches) return;
  const card = el("div", {
    class: "preview",
    role: "tooltip",
    id: "preview",
    hidden: true,
  });
  document.body.append(card);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let from: Element | null = null;
  const hide = () => {
    clearTimeout(timer);
    card.hidden = true;
    from?.removeAttribute("aria-describedby");
    from = null;
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(hide, 180);
  };
  const show = async (link: HTMLAnchorElement) => {
    const base = new URL(store.href(""), location.href).href;
    const [path, hash] = link.href.split("#");
    if (!path.startsWith(base)) return;
    const page = (await store.pages()).find(
      item => item.kind === "entry" && item.url === path.slice(base.length),
    );
    if (!page || page.url === url) return;
    const heading = page.headings.find(item => item.slug === hash)?.text;
    card.style.setProperty("--hue", String(page.hue));
    card.replaceChildren(
      el("span", { "data-entry": page.url, html: sigilSvg(page.url) }),
      el("strong", {}, page.title),
      el("p", {}, page.summary),
      el(
        "small",
        {},
        [heading && `§ ${heading}`, `${page.minutes} min`, page.section]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    store.paint(card);
    card.hidden = false;
    const box = link.getClientRects()[0];
    const size = card.getBoundingClientRect();
    const below = box.bottom + size.height + 12 < innerHeight;
    card.style.left = `${Math.max(12, Math.min(box.left, innerWidth - size.width - 12))}px`;
    card.style.top = `${below ? box.bottom + 8 : Math.max(12, box.top - size.height - 8)}px`;
    from = link;
    link.setAttribute("aria-describedby", "preview");
  };
  const enter = (event: Event) => {
    const link = (event.target as Element).closest?.<HTMLAnchorElement>(
      ".prose a[href], .page__requires a",
    );
    if (!link || (link.hash === "" && link.origin !== location.origin)) return;
    if (link === from) {
      clearTimeout(timer);
      return;
    }
    hide();
    timer = setTimeout(() => show(link), event.type === "focusin" ? 0 : 280);
  };
  const article = document.querySelector<HTMLElement>(".page")!;
  article.addEventListener("mouseover", enter);
  article.addEventListener("focusin", enter);
  article.addEventListener("mouseout", later);
  article.addEventListener("focusout", hide);
  card.addEventListener("mouseenter", () => clearTimeout(timer));
  card.addEventListener("mouseleave", later);
  addEventListener("scroll", hide, { passive: true });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") hide();
  });
}

initResume();
initViews();
initInk();
initPreviews();
initSelfCheck();
for (const figure of document.querySelectorAll(".interactive")) {
  figure.addEventListener(
    "pointerdown",
    () => {
      const id = `${url}#${figure.closest("figure")!.id}`;
      if (id in store.state.played) return;
      store.update(state => (state.played[id] = store.today()));
    },
    { once: true },
  );
}
