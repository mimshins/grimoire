/** Paths: how much of each is done, and the entry to read next. */
const version = new URL(import.meta.url).search;
const store = await import(`./store.js${version}`);

function show() {
  for (const path of document.querySelectorAll("[data-path]")) {
    const steps = [...path.querySelectorAll("li[data-entry]")];
    const next = steps.find(step => !(step.dataset.entry in store.state.read));
    const done = steps.filter(step => step.dataset.entry in store.state.read);
    for (const step of steps) step.toggleAttribute("data-next", step === next);
    const count = path.querySelector("[data-path-count]");
    const action = path.querySelector("[data-path-next]");
    count.textContent = done.length
      ? `${done.length} of ${steps.length} read`
      : `${steps.length} entries`;
    action.href = (next ?? steps[0]).querySelector("a").href;
    action.textContent = !next
      ? "Done. Read again"
      : done.length
        ? "Continue"
        : "Start";
  }
}

document.addEventListener("grimoire:progress", show);
show();
