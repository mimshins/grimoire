/**
 * <gr-flip-steps> — a real FLIP, one step per button. Four boxes in normal
 * layout are reordered in the DOM, measured with getBoundingClientRect, pushed
 * back with a transform, and played. Under reduced motion, "play" removes the
 * transform at once. Authoring contract: docs/figures.md.
 */
const NAMES = ["A", "B", "C", "D"];
/** Which old position each new position takes on a reorder. */
const SHUFFLE = [2, 0, 3, 1];
const PLAY_MS = 1500;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: minmax(3.5rem, 9rem) minmax(0, 1fr); gap: 1rem; align-items: start; }
  ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  li { box-sizing: border-box; height: 40px; display: grid; place-items: center; border: 1px solid var(--border-strong); background: var(--surface-2); color: var(--text); font-weight: 600; }
  li.shifted { border: 2px dashed var(--accent); }
  table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.3rem 0.15rem; text-align: right; font-weight: 400; border-bottom: 1px solid var(--border); }
  th:first-child { text-align: left; }
  thead th { color: var(--muted); }
  .readout { margin: 0.9rem 0 0; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-step="first">1 first</button>
    <button type="button" data-step="last">2 last</button>
    <button type="button" data-step="invert">3 invert</button>
    <button type="button" data-step="play">4 play</button>
    <button type="button" data-step="reset">reset</button>
  </div>
  <div class="stage">
    <ol aria-label="Boxes, in layout order">${NAMES.map(name => `<li>${name}</li>`).join("")}</ol>
    <table>
      <thead><tr><th scope="col">Box</th><th scope="col">First</th><th scope="col">Last</th><th scope="col">Invert</th></tr></thead>
      <tbody>${NAMES.map(name => `<tr><th scope="row">${name}</th><td></td><td></td><td></td></tr>`).join("")}</tbody>
    </table>
  </div>
  <p class="readout" role="status"></p>`;

type Step = "first" | "last" | "invert" | "play";

class FlipSteps extends HTMLElement {
  declare list: HTMLOListElement;
  /** The boxes by name, whatever their order in the list. */
  declare boxes: HTMLLIElement[];
  declare first: number[];
  declare last: number[];
  /** The step that the reader can take now. */
  declare next: Step;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.list = root.querySelector("ol")!;
    this.boxes = [...this.list.querySelectorAll("li")];
    this.reset();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const step = button.dataset.step as Step | "reset";
      if (step === "reset") this.reset();
      else this[`take_${step}`]();
    });
  }

  reset() {
    this.settle();
    this.list.append(...this.boxes);
    this.first = [];
    this.last = [];
    this.next = "first";
    this.show("Press “1 first” to record where each box is now.");
  }

  /** Where each box is drawn, transforms included, from the top of the list. */
  measure() {
    const origin = this.list.getBoundingClientRect().top;
    return this.boxes.map(box =>
      Math.round(box.getBoundingClientRect().top - origin),
    );
  }

  /** Drops running animations and transforms, so only layout is left. */
  settle() {
    for (const box of this.boxes) {
      for (const animation of box.getAnimations()) animation.cancel();
      box.style.transform = "";
      box.classList.remove("shifted");
    }
  }

  take_first() {
    const running = this.boxes.flatMap(box => box.getAnimations());
    const midway = running.some(animation => animation.playState === "running");
    for (const animation of running) {
      animation.pause();
      // pause() waits for the next frame. Setting the time holds it now.
      const held = animation.currentTime;
      animation.currentTime = held;
    }
    this.first = this.measure();
    this.last = [];
    this.next = "last";
    this.show(
      midway
        ? "First: measured in mid-flight, so these are the positions you see, not the layout ones."
        : "First: every box is measured where it is drawn now.",
    );
  }

  take_last() {
    this.settle();
    const current = [...this.list.children] as HTMLLIElement[];
    this.list.append(...SHUFFLE.map(from => current[from]!));
    this.last = this.measure();
    this.next = "invert";
    this.show(
      "Last: the DOM order changed and layout moved the boxes at once. They are measured again.",
    );
  }

  take_invert() {
    this.boxes.forEach((box, i) => {
      const delta = this.first[i]! - this.last[i]!;
      box.style.transform = `translateY(${delta}px)`;
      box.classList.toggle("shifted", delta !== 0);
    });
    this.next = "play";
    this.show(
      "Invert: a transform of First minus Last draws each box at its old place. Layout still has the new order.",
    );
  }

  take_play() {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const box of this.boxes) {
      const from = box.style.transform;
      box.style.transform = "";
      box.classList.remove("shifted");
      if (from && !reduced) {
        box.animate([{ transform: from }, { transform: "translateY(0px)" }], {
          duration: PLAY_MS,
          easing: "ease-out",
        });
      }
    }
    this.next = "first";
    this.show(
      reduced
        ? "Play: your system asks for reduced motion, so the transforms are removed at once. No box travels."
        : "Play: each transform animates to zero. Press “1 first” while the boxes move to interrupt them.",
    );
  }

  show(message: string) {
    const root = this.shadowRoot!;
    root.querySelectorAll("tbody tr").forEach((row, i) => {
      const [first, last, invert] = row.querySelectorAll("td");
      const a = this.first[i];
      const b = this.last[i];
      first!.textContent = a === undefined ? "–" : `${a}`;
      last!.textContent = b === undefined ? "–" : `${b}`;
      invert!.textContent =
        a === undefined || b === undefined
          ? "–"
          : `${a - b > 0 ? "+" : ""}${a - b}`;
    });
    for (const button of root.querySelectorAll<HTMLButtonElement>("button")) {
      const step = button.dataset.step;
      button.setAttribute(
        "aria-disabled",
        String(step !== "reset" && step !== this.next),
      );
    }
    root.querySelector(".readout")!.textContent = message;
  }
}

customElements.define("gr-flip-steps", FlipSteps);
