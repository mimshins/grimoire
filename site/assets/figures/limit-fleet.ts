/**
 * <gr-limit-fleet> — one second of one customer's requests, spread over four
 * gateways, under three rate limiter designs and a counter store that can fail.
 * A filled square was admitted and an outlined square was refused; every count
 * is also in text. The model is a toy: a limit of 40 a second, no refill within
 * the second, and requests that arrive one at a time.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const LIMIT = 40;
const GATEWAYS = 4;
const CELLS = 60;

const CHOICES = {
  design: [
    ["local", "a count in each gateway"],
    ["shared", "shared store"],
    ["lease", "leases"],
  ],
  spread: [
    ["4", "all 4 gateways"],
    ["2", "2 gateways"],
    ["1", "1 gateway"],
  ],
  sent: [
    ["40", "40"],
    ["32", "32"],
    ["60", "60"],
  ],
  size: [
    ["5", "5"],
    ["1", "1"],
    ["15", "15"],
  ],
  store: [
    ["up", "up"],
    ["open", "down, admit all"],
    ["closed", "down, refuse all"],
    ["fallback", "down, local fallback"],
  ],
} as const;

type Key = keyof typeof CHOICES;
const LABELS: Record<Key, string> = {
  design: "Design",
  spread: "Traffic reaches",
  sent: "Requests",
  size: "Lease size",
  store: "Store",
};

function simulate(value: Record<Key, string>) {
  const used = Number(value.spread);
  const sent = Array<number>(GATEWAYS).fill(0);
  const admitted = Array<number>(GATEWAYS).fill(0);
  const held = Array<number>(GATEWAYS).fill(0);
  const emptied = Array<boolean>(GATEWAYS).fill(false);
  const down = value.design !== "local" && value.store !== "up";
  const size = value.design === "shared" ? 1 : Number(value.size);
  let left = LIMIT;
  let calls = 0;

  for (let i = 0; i < Number(value.sent); i++) {
    const g = i % used;
    sent[g]++;
    let ok: boolean;
    if (value.design === "local") {
      ok = admitted[g] < LIMIT / GATEWAYS;
    } else if (down) {
      ok =
        value.store === "open" ||
        (value.store === "fallback" && admitted[g] < (2 * LIMIT) / GATEWAYS);
    } else {
      // A gateway that was told "nothing left" does not ask again this second.
      const skip = value.design === "lease" && emptied[g];
      if (held[g] === 0 && !skip) {
        calls++;
        held[g] = Math.min(size, left);
        left -= held[g];
        emptied[g] = held[g] === 0;
      }
      ok = held[g] > 0;
      if (ok) held[g]--;
    }
    if (ok) admitted[g]++;
  }
  return { sent, admitted, held, calls, down };
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.2rem; }
  select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  select[aria-disabled="true"] { opacity: 0.45; }
  .row { margin-bottom: 0.75rem; }
  .row p { margin: 0 0 0.25rem; min-height: 3em; color: var(--text); font-variant-numeric: tabular-nums; }
  .cells { display: grid; grid-template-columns: repeat(20, minmax(0, 0.7rem)); gap: 2px; }
  i { aspect-ratio: 1; box-sizing: border-box; visibility: hidden; }
  i.yes { visibility: visible; background: var(--series-1); }
  i.no { visibility: visible; border: 1px solid var(--text-2); }
  .total { margin: 0 0 0.5rem; min-height: 3em; color: var(--text); font-weight: 600; }
  .readout { margin: 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    ${(Object.keys(CHOICES) as Key[])
      .map(
        key =>
          `<label>${LABELS[key]}<select data-key="${key}">${CHOICES[key]
            .map(([v, text]) => `<option value="${v}">${text}</option>`)
            .join("")}</select></label>`,
      )
      .join("")}
  </div>
  ${Array.from(
    { length: GATEWAYS },
    () =>
      `<div class="row"><p></p><div class="cells" aria-hidden="true">${"<i></i>".repeat(CELLS)}</div></div>`,
  ).join("")}
  <p class="total"></p>
  <p class="readout" role="status"></p>`;

class LimitFleet extends HTMLElement {
  declare value: Record<Key, string>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.value = Object.fromEntries(
      (Object.keys(CHOICES) as Key[]).map(key => {
        const asked = this.getAttribute(key);
        const known = CHOICES[key].some(([v]) => v === asked);
        return [key, known ? asked! : CHOICES[key][0][0]];
      }),
    ) as Record<Key, string>;
    for (const select of root.querySelectorAll("select")) {
      select.value = this.value[select.dataset.key as Key];
    }
    root.addEventListener("change", event => {
      const select = event.target as HTMLSelectElement;
      this.value[select.dataset.key as Key] = select.value;
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const { design, store } = this.value;
    const { sent, admitted, held, calls, down } = simulate(this.value);

    root.querySelectorAll(".row").forEach((row, g) => {
      const unused = held[g] > 0 ? `, holds ${held[g]} unused` : "";
      row.querySelector("p")!.textContent =
        `Gateway ${g + 1}: ${sent[g]} sent, ${admitted[g]} admitted${unused}`;
      row.querySelectorAll("i").forEach((cell, i) => {
        cell.className = i < admitted[g] ? "yes" : i < sent[g] ? "no" : "";
      });
    });

    const total = admitted.reduce((a, b) => a + b, 0);
    const wanted = Math.min(Number(this.value.sent), LIMIT);
    root.querySelector(".total")!.textContent =
      `Admitted ${total}. The plan allows ${wanted}. Store calls answered: ${calls}.`;

    const verdict =
      total > wanted
        ? `The customer got ${total - wanted} requests more than the plan.`
        : total < wanted
          ? `The customer paid for ${wanted - total} requests that were refused.`
          : "The customer got exactly what the plan allows.";
    const why =
      design === "local"
        ? "Each gateway allows a quarter of the limit and never talks to the others."
        : down
          ? {
              open: "The store is down and every request is let through.",
              closed: "The store is down and every request is refused.",
              fallback:
                "The store is down, so each gateway allows twice its quarter.",
            }[store as "open" | "closed" | "fallback"]
          : design === "shared"
            ? "Every request asks the store, so the store sees all the traffic."
            : "Gateways take tokens in batches, and a batch can sit unused.";
    root.querySelector(".readout")!.textContent = `${verdict} ${why}`;

    for (const select of root.querySelectorAll("select")) {
      const key = select.dataset.key;
      const idle =
        (key === "size" && design !== "lease") ||
        (key === "store" && design === "local");
      select.setAttribute("aria-disabled", String(idle));
    }
  }
}

customElements.define("gr-limit-fleet", LimitFleet);
