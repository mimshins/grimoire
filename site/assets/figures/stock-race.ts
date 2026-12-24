/**
 * <gr-stock-race> — three clients each try to take one unit from a stock of
 * two. The reader picks how they change the counter — read then write, one
 * atomic conditional decrement, or compare-and-set with retry — and steps
 * through one fixed schedule in which every client that can act does so in
 * turn. The log shows who did what at each step, the list shows what each
 * client holds and how often it retried, and the verdict says in words whether
 * the counter still matches the units sold.
 *
 * Attributes: `method` (`rtw`, `atomic`, or `cas`) and `step` (how many steps
 * are already played when the figure opens). Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; the log always has eleven rows (the longest run) and
 * every readout reserves its tallest message, so the figure never shifts.
 */
type Method = keyof typeof METHODS;
/** An element that is handed a number to show. */
type TextSink = { textContent: string | number };
type Client = {
  state: string;
  retries: number;
  done?: boolean;
  /** The count it last read, until it has to read again. */
  read?: number;
  /** The version that came with that read. */
  seen?: number;
};
/** What one turn did; the opening frame has none of it. */
type Turn = { who?: number; text?: string; say?: string; bad?: boolean };

const STOCK = 2;
const NAMES = ["A", "B", "C"];
const ROWS = 11;
const METHODS = {
  rtw: "read, then write",
  atomic: "atomic decrement",
  cas: "compare-and-set, retry",
};

function schedule(method: Method) {
  const store = { stock: STOCK, version: 1, sold: 0 };
  const clients: Client[] = NAMES.map(() => ({
    state: "has not acted",
    retries: 0,
  }));
  const label = () =>
    method === "cas" ? `${store.stock} v${store.version}` : `${store.stock}`;
  const frame = (step: Turn) => ({
    ...step,
    store: label(),
    stock: store.stock,
    sold: store.sold,
    clients: clients.map(({ state, retries }) => ({ state, retries })),
  });
  const sell = (client: Client, value: number) => {
    store.stock = value;
    store.sold++;
    client.state = "bought a unit";
    client.done = true;
  };
  const frames = [frame({})];
  for (let active = true; active;) {
    active = false;
    clients.forEach((client, who) => {
      if (client.done) return;
      active = true;
      const name = `Client ${NAMES[who]}`;
      const next = client.read! - 1;
      let text;
      let say;
      let bad = false;
      if (method === "atomic" && store.stock > 0) {
        text = "n−1 if n>0: sold";
        say = `${name}: the store checks and decrements in one step, so ${store.stock} becomes ${store.stock - 1}. No other client can act in between.`;
        sell(client, store.stock - 1);
      } else if (method === "atomic") {
        text = "n−1 if n>0: refused";
        say = `${name}: the store finds 0 and changes nothing, so the answer is "sold out".`;
        client.state = "turned away";
        client.done = true;
      } else if (client.read === undefined) {
        client.read = store.stock;
        client.seen = store.version;
        client.done = client.read === 0;
        client.state = client.done
          ? "saw 0 and stopped"
          : `holds a read of ${client.read}`;
        text = `reads ${label()}${client.done ? ": stops" : ""}`;
        say = client.done
          ? `${name} reads 0 and stops: sold out.`
          : method === "cas"
            ? `${name} reads ${client.read} and remembers version v${client.seen}.`
            : `${name} reads ${client.read}. Nothing stops the counter from changing before it writes.`;
      } else if (method === "rtw") {
        bad = store.stock !== client.read;
        text = `writes ${next}: sold${bad ? ", stale" : ""}`;
        say = bad
          ? `${name} writes ${next}, computed from its old read of ${client.read}. The counter already said ${store.stock}, so a sale disappears from it: a lost update.`
          : `${name} writes ${next}, its read minus one, and counts a sale.`;
        sell(client, next);
      } else if (store.version === client.seen) {
        text = `writes ${next} if v${client.seen}: sold`;
        say = `${name} writes ${next} on condition that the version is still v${client.seen}. It is, so the write lands and the version becomes v${client.seen! + 1}.`;
        store.version++;
        sell(client, next);
      } else {
        text = `writes ${next} if v${client.seen}: refused`;
        say = `${name} asks to write ${next} if the version is still v${client.seen}. It is v${store.version} now, so the store refuses and the client reads again.`;
        client.read = undefined;
        client.retries++;
        client.state = "refused, reads again";
      }
      frames.push(frame({ who, text, say, bad }));
    });
  }
  return frames;
}

const RUNS = Object.fromEntries(
  (Object.keys(METHODS) as Method[]).map(
    method => [method, schedule(method)] as const,
  ),
);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  fieldset { display: flex; flex-wrap: wrap; gap: 0.3rem 0.8rem; margin: 0; padding: 0; border: 0; }
  legend { float: left; padding: 0; margin-right: 0.8rem; color: var(--muted); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .stage { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  ol, ul { list-style: none; margin: 0; padding: 0; }
  .head, ol li { display: grid; grid-template-columns: 1.4rem repeat(3, 1rem) minmax(0, 1fr) 2.6rem; gap: 0 0.4rem; align-items: center; height: 1.75rem; white-space: nowrap; overflow: hidden; border-bottom: 1px solid var(--border); font-variant-numeric: tabular-nums; }
  .head, ul b { font-weight: 500; font-size: 0.6875rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  .head { border-bottom-color: var(--border-strong); }
  .lane { text-align: center; }
  ol li > :first-child, ol li > :last-child, .head > :first-child, .head > :last-child { text-align: right; }
  ol li > :first-child, ol li.todo { color: var(--muted); }
  ol li.now { color: var(--text); font-weight: 600; }
  ol li.bad .text { color: var(--critical); }
  ul { display: grid; gap: 0.5rem; font-variant-numeric: tabular-nums; }
  ul li { min-height: 3em; }
  ul li:last-child { min-height: 4.5em; }
  ul b { display: block; }
  ul span { color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const lanes = (fill: boolean) =>
  NAMES.map(name => `<span class="lane">${fill ? name : ""}</span>`).join("");
const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <fieldset>
      <legend>method:</legend>
      ${Object.entries(METHODS)
        .map(
          ([value, text], i) =>
            `<label><input type="radio" name="method" value="${value}"${i === 0 ? " checked" : ""}> ${text}</label>`,
        )
        .join("")}
    </fieldset>
    <button type="button" data-action="step">step</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <div class="stage">
    <div>
      <div class="head" aria-hidden="true"><span>#</span>${lanes(true)}<span>step</span><span>count</span></div>
      <ol aria-label="Steps so far">${`<li><span></span>${lanes(false)}<span class="text"></span><span></span></li>`.repeat(ROWS)}</ol>
    </div>
    <ul>
      ${NAMES.map(name => `<li><b>client ${name}</b><span></span></li>`).join("")}
      <li><b>store</b><span></span></li>
      <li><b>verdict</b><span></span></li>
    </ul>
  </div>`;

class StockRace extends HTMLElement {
  declare parts: {
    step: HTMLButtonElement;
    readout: HTMLElement;
    rows: HTMLLIElement[];
    tally: HTMLSpanElement[];
  };
  declare method: Method;
  /** How many steps have been played. */
  declare at: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      step: root.querySelector<HTMLButtonElement>('[data-action="step"]')!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      rows: [...root.querySelectorAll<HTMLLIElement>("ol li")],
      tally: [...root.querySelectorAll<HTMLSpanElement>("ul span")],
    };
    const method = this.getAttribute("method");
    const opening = Object.hasOwn(METHODS, method!)
      ? (method as Method)
      : "rtw";
    root.querySelector<HTMLInputElement>(`input[value="${opening}"]`)!.checked =
      true;
    this.restart(opening, Number(this.getAttribute("step") ?? 0));

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      if (button.dataset.action === "reset") return this.restart(this.method);
      this.at++;
      this.message = RUNS[this.method][this.at].say!;
      this.render();
    });
    root.addEventListener("change", event =>
      this.restart((event.target as HTMLInputElement).value as Method),
    );
  }

  restart(method: Method, at = 0) {
    const frames = RUNS[method];
    this.method = method;
    this.at = Math.max(0, Math.min(frames.length - 1, Math.trunc(at) || 0));
    this.message = this.at
      ? frames[this.at].say!
      : `${METHODS[method]}: three clients each want one unit, and the store holds ${STOCK}. Press step.`;
    this.render();
  }

  render() {
    const frames = RUNS[this.method];
    const { store, stock, sold, clients } = frames[this.at];
    const done = this.at === frames.length - 1;
    const { step, readout, rows, tally } = this.parts;
    rows.forEach((row, i) => {
      const shown = i < this.at ? frames[i + 1] : null;
      const cells = row.children;
      row.className = !shown
        ? "todo"
        : `${i === this.at - 1 ? "now" : ""}${shown.bad ? " bad" : ""}`;
      (cells[0] as TextSink).textContent = i + 1;
      NAMES.forEach((name, lane) => {
        cells[lane + 1].textContent = !shown
          ? ""
          : shown.who === lane
            ? name
            : "·";
      });
      cells[4].textContent = shown ? shown.text! : "";
      cells[5].textContent = shown ? shown.store : "";
    });
    clients.forEach(({ state, retries }, i) => {
      tally[i].textContent =
        `${state} · ${retries} ${retries === 1 ? "retry" : "retries"}`;
    });
    tally[3].textContent = `counter ${store} · ${sold} of ${STOCK} units sold`;
    const away = clients.filter(({ state }) => /away|stopped/.test(state));
    tally[4].textContent =
      sold > STOCK
        ? `oversold by ${sold - STOCK}: ${sold} sold of ${STOCK}, and the counter says ${stock}`
        : stock !== STOCK - sold
          ? `wrong: ${sold} sold of ${STOCK}, but the counter says ${stock}`
          : done
            ? `correct: ${sold} sold, counter ${stock}, ${away.length} client turned away`
            : `consistent so far: ${sold} sold, counter ${stock}`;
    readout.textContent = this.message;
    step.setAttribute("aria-disabled", String(done));
  }
}

customElements.define("gr-stock-race", StockRace);
