/**
 * The arcade: loads one interactive figure at a time into the cabinet. Without
 * scripts the same list links to each figure inside its entry.
 */
const version = new URL(import.meta.url).search;
const store = await import(`./store.js${version}`);
const { el, rebase } = await import(`./dom.js${version}`);

const stage = document.querySelector("[data-stage]");
const links = [...document.querySelectorAll("[data-figure]")];
const [figures, pages] = await Promise.all([
  store.data("figures"),
  store.pages(),
]);
const byId = new Map(figures.map(figure => [figure.id, figure]));
const byUrl = new Map(pages.map(page => [page.url, page]));
const root = document.body.dataset.root;

async function play(id, { scroll = true } = {}) {
  const figure = byId.get(id);
  if (!figure) return;
  const page = byUrl.get(figure.url);
  await import(
    new URL(
      `${root}assets/figures/${figure.name}.js${version}`,
      document.baseURI,
    ).href
  );
  const box = el("div", { class: "prose", html: figure.html });
  rebase(box, store.href(figure.url));
  const heading = el("h2", { tabindex: -1 }, page.title);
  stage.style.setProperty("--hue", page.hue);
  stage.replaceChildren(
    el(
      "header",
      {},
      heading,
      el(
        "p",
        { class: "actions" },
        el(
          "a",
          {
            class: "button",
            href: links.find(link => link.dataset.figure === id).href,
          },
          "Read the entry",
        ),
        el(
          "button",
          {
            type: "button",
            class: "button button--main",
            onclick: () => play(random()),
          },
          "Another one",
        ),
      ),
    ),
    box,
  );
  stage.hidden = false;
  for (const link of links) {
    if (link.dataset.figure === id) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
  document.dispatchEvent(new CustomEvent("grimoire:figure", { detail: box }));
  history.replaceState(null, "", `?play=${encodeURIComponent(id)}`);
  if (scroll) {
    heading.focus({ preventScroll: true });
    stage.scrollIntoView({ block: "start" });
  }
  box.addEventListener(
    "pointerdown",
    () => {
      if (id in store.state.played) return;
      store.update(state => (state.played[id] = store.today()));
    },
    { once: true },
  );
}

function random() {
  const now = new URLSearchParams(location.search).get("play");
  const fresh = figures.filter(
    ({ id }) => id !== now && !(id in store.state.played),
  );
  const from = fresh.length ? fresh : figures.filter(({ id }) => id !== now);
  return from[Math.floor(Math.random() * from.length)].id;
}

for (const link of links) {
  link.addEventListener("click", event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    play(link.dataset.figure);
  });
}
const wanted = new URLSearchParams(location.search).get("play");
await Promise.all([
  import(`./figure-tools.js${version}`),
  import(`./figure-controls.js${version}`),
]);
play(byId.has(wanted) ? wanted : random(), { scroll: false });
