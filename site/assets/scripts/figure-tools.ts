/**
 * Figure controls: a small toolbar set into the top border of every figure.
 * Any figure can fill the screen; a diagram can also be zoomed and panned
 * inside its own box, which keeps its size so the page never shifts. The
 * controls are an enhancement — without scripts a figure reads as it is.
 */
const ZOOMS = [1, 1.5, 2, 3, 4];

const isFull = (figure: Element) =>
  document.fullscreenElement === figure ||
  figure.classList.contains("figure--expanded");

function tool(text: string, label: string) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "figure__tool";
  button.textContent = text;
  button.setAttribute("aria-label", label);
  return button;
}

function disable(button: HTMLElement, off: boolean) {
  button.setAttribute("aria-disabled", String(off));
}

/** Zoom steps and drag-to-pan for a diagram's well. */
function zoomable(figure: HTMLElement, well: HTMLElement, tools: HTMLElement) {
  const out = tool("−", "Zoom out");
  const readout = document.createElement("output");
  readout.className = "figure__zoom";
  const into = tool("+", "Zoom in");
  const fit = tool("fit", "Reset zoom");
  tools.append(out, readout, into, fit);

  let step = 0;

  const apply = (next: number) => {
    const from = step;
    step = Math.max(0, Math.min(ZOOMS.length - 1, next));
    const zoom = ZOOMS[step];
    const centerX = (well.scrollLeft + well.clientWidth / 2) / well.scrollWidth;
    const centerY =
      (well.scrollTop + well.clientHeight / 2) / well.scrollHeight;

    if (step === 0) {
      delete well.dataset.zoom;
      well.style.removeProperty("--zoom");
      well.style.removeProperty("--lock");
      for (const name of ["tabindex", "role", "aria-label"]) {
        well.removeAttribute(name);
      }
    } else {
      if (from === 0 && !isFull(figure)) {
        const { height } = well.getBoundingClientRect();
        well.style.setProperty("--lock", `${height}px`);
      }
      well.dataset.zoom = String(zoom);
      well.style.setProperty("--zoom", String(zoom));
      well.tabIndex = 0;
      well.setAttribute("role", "group");
      well.setAttribute("aria-label", "Zoomed diagram. Arrow keys pan.");
      well.scrollLeft = centerX * well.scrollWidth - well.clientWidth / 2;
      well.scrollTop = centerY * well.scrollHeight - well.clientHeight / 2;
    }

    readout.textContent = `${Math.round(zoom * 100)}%`;
    disable(out, step === 0);
    disable(fit, step === 0);
    disable(into, step === ZOOMS.length - 1);
  };

  out.addEventListener("click", () => apply(step - 1));
  into.addEventListener("click", () => apply(step + 1));
  fit.addEventListener("click", () => apply(0));

  well.addEventListener("pointerdown", event => {
    if (step === 0 || event.pointerType !== "mouse" || event.button !== 0) {
      return;
    }
    const start = {
      x: event.clientX,
      y: event.clientY,
      left: well.scrollLeft,
      top: well.scrollTop,
    };
    const move = (moved: PointerEvent) => {
      well.scrollLeft = start.left - (moved.clientX - start.x);
      well.scrollTop = start.top - (moved.clientY - start.y);
    };
    const end = () => {
      delete well.dataset.panning;
      well.removeEventListener("pointermove", move);
      well.removeEventListener("pointerup", end);
      well.removeEventListener("pointercancel", end);
    };
    well.setPointerCapture(event.pointerId);
    well.dataset.panning = "";
    well.addEventListener("pointermove", move);
    well.addEventListener("pointerup", end);
    well.addEventListener("pointercancel", end);
  });

  apply(0);
  return () => apply(0);
}

const synced: (() => void)[] = [];

function sync() {
  for (const update of synced) update();
  const expanded = document.querySelector(".figure--expanded");
  document.documentElement.classList.toggle("has-expanded", Boolean(expanded));
}

function enhance(figure: HTMLElement) {
  const tools = document.createElement("div");
  tools.className = "figure__tools";
  tools.setAttribute("role", "group");
  tools.setAttribute("aria-label", "Figure controls");

  const well = figure.querySelector<HTMLElement>(":scope > .diagram");
  const resetZoom = well ? zoomable(figure, well, tools) : null;

  const full = tool("full", "Fill the screen");
  tools.append(full);
  figure.prepend(tools);

  let was = false;
  synced.push(() => {
    const now = isFull(figure);
    if (now === was) return;
    was = now;
    resetZoom?.();
    full.textContent = now ? "exit" : "full";
    full.setAttribute(
      "aria-label",
      now ? "Leave full screen" : "Fill the screen",
    );
  });

  full.addEventListener("click", async () => {
    if (document.fullscreenElement === figure) {
      await document.exitFullscreen();
    } else if (figure.classList.contains("figure--expanded")) {
      figure.classList.remove("figure--expanded");
    } else {
      try {
        await figure.requestFullscreen();
      } catch {
        // No Fullscreen API here (iPhone): fill the viewport instead.
        figure.classList.add("figure--expanded");
      }
    }
    sync();
  });
}

const enhanceAll = (root: ParentNode) =>
  root.querySelectorAll<HTMLElement>(".figure").forEach(enhance);
enhanceAll(document);
document.addEventListener("grimoire:figure", event =>
  enhanceAll((event as CustomEvent<HTMLElement>).detail),
);
document.addEventListener("fullscreenchange", sync);
document.addEventListener("keydown", event => {
  const expanded = document.querySelector(".figure--expanded");
  if (event.key !== "Escape" || !expanded) return;
  expanded.classList.remove("figure--expanded");
  sync();
});
