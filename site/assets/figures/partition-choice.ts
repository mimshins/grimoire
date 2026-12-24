/**
 * <gr-partition-choice> — two replicas of one value, a client on each side, and
 * a link the reader can cut. With the link cut, a replica either refuses what
 * it cannot answer safely (favor consistency) or answers alone and risks a
 * stale read or a conflict (favor availability). Every outcome is stated in
 * text; a broken line and a dashed outline only reinforce it.
 *
 * Attribute: `mode` (`consistency` or `availability`, the initial choice).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, no control is ever removed, and every part that changes
 * with state has a reserved size, so the figure never shifts.
 *
 * Replication is instant while the link is up: the figure isolates the
 * partition case and leaves replication lag out.
 */
const CLIENTS = ["A", "B"];
const START =
  "The link is up and both replicas hold v0. Cut the link, then write on one side and read on the other.";

/** "c" favors consistency, "a" favors availability. */
type Mode = "c" | "a";
type Tally = { ops: number; refused: number; stale: number; lost: number };

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .group { display: inline-flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); margin: 0; }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) 4.75rem minmax(0, 1fr); align-items: center; max-width: 32rem; margin-inline: auto; }
  .box { display: grid; padding: 0.45rem 0.6rem; background: var(--surface); border: 1px solid var(--border-strong); }
  .box strong { font-weight: 600; color: var(--text); }
  .box span { min-height: 1.5em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  [data-side="0"] { grid-column: 1; }
  [data-side="1"] { grid-column: 3; }
  .client { grid-row: 1; }
  .wire { grid-row: 2; justify-self: center; width: 1px; height: 1.1rem; background: var(--border-strong); }
  .replica { grid-row: 3; }
  .replica.refusing { border-style: dashed; border-color: var(--critical); }
  .refusing [data-part="state"] { color: var(--critical); }
  .behind { color: var(--attention); }
  .link { grid-row: 3; grid-column: 2; display: grid; gap: 0.25rem; justify-items: center; text-align: center; }
  .line { display: flex; justify-content: space-between; width: 100%; }
  .line i { width: 50%; border-top: 2px solid var(--text-2); }
  .cut .line i { width: 27%; border-top: 2px dashed var(--critical); }
  .readout { margin: 1.1rem 0 0.75rem; min-height: 4.5em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, auto); justify-content: start; gap: 0.25rem 1.5rem; font-variant-numeric: tabular-nums; }
  li b { display: inline-block; min-width: 2ch; font-weight: 600; color: var(--text); }
  @container (max-width: 37.5rem) { .readout { min-height: 6em; } }
  @container (max-width: 27.5rem) { .readout { min-height: 9em; } ul { grid-template-columns: repeat(2, auto); } }
  @container (max-width: 22rem) { .readout { min-height: 10.5em; } .stage { grid-template-columns: minmax(0, 1fr) 3.25rem minmax(0, 1fr); } .box { padding: 0.4rem 0.45rem; } .link span:last-child { width: min-content; } }
  @media print { .controls { display: none; } }
`);

const side = (index: number) => `
    <div class="box client" data-side="${index}"><strong>Client ${CLIENTS[index]}</strong><span data-part="last"></span></div>
    <div class="wire" data-side="${index}"></div>
    <div class="box replica" data-side="${index}"><strong>Replica ${index + 1}</strong><span data-part="role"></span><span data-part="value"></span><span data-part="state"></span><span data-part="fresh"></span></div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <span class="group" role="radiogroup" aria-label="What a cut-off replica does">
      <label><input type="radio" name="mode" value="c"> favor consistency</label>
      <label><input type="radio" name="mode" value="a"> favor availability</label>
    </span>
    <label><input type="checkbox"> cut the link</label>
    <span class="group">
      <button type="button" data-op="write" data-client="0">A: write</button>
      <button type="button" data-op="read" data-client="0">A: read</button>
      <button type="button" data-op="write" data-client="1">B: write</button>
      <button type="button" data-op="read" data-client="1">B: read</button>
    </span>
    <button type="button" data-op="reset">reset</button>
  </div>
  <div class="stage">${side(0)}
    <div class="link"><span class="line"><i></i><i></i></span><span data-part="link"></span></div>${side(1)}
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Totals since the last reset">
    <li>requests <b data-count="ops"></b></li>
    <li>refused <b data-count="refused"></b></li>
    <li>stale reads <b data-count="stale"></b></li>
    <li>lost writes <b data-count="lost"></b></li>
  </ul>`;

class PartitionChoice extends HTMLElement {
  declare parts: {
    stage: HTMLElement;
    cut: HTMLInputElement;
    modes: HTMLInputElement[];
    replicas: HTMLElement[];
    link: HTMLElement;
    readout: HTMLElement;
    counts: HTMLElement[];
    last: HTMLElement[];
    role: HTMLElement[];
    value: HTMLElement[];
    state: HTMLElement[];
    fresh: HTMLElement[];
  };
  declare mode: Mode;
  declare cut: boolean;
  /** The version each replica holds. */
  declare values: number[];
  /** Which replicas took a write while the link was cut. */
  declare wrote: boolean[];
  /** The last acknowledged version. */
  declare seq: number;
  declare last: string[];
  declare tally: Tally;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const all = <E extends Element = HTMLElement>(selector: string) => [
      ...root.querySelectorAll<E>(selector),
    ];
    this.parts = {
      stage: root.querySelector<HTMLElement>(".stage")!,
      cut: root.querySelector<HTMLInputElement>('input[type="checkbox"]')!,
      modes: all<HTMLInputElement>('input[type="radio"]'),
      replicas: all(".replica"),
      link: root.querySelector<HTMLElement>('[data-part="link"]')!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      counts: all("[data-count]"),
    } as PartitionChoice["parts"];
    for (const name of ["last", "role", "value", "state", "fresh"] as const) {
      this.parts[name] = all(`[data-part="${name}"]`);
    }
    this.mode = this.getAttribute("mode") === "availability" ? "a" : "c";
    this.cut = false;
    this.start(START);

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      if (button.dataset.op === "reset") {
        this.cut = false;
        this.start(`Reset. ${START}`);
      } else {
        this.request(button.dataset.op!, Number(button.dataset.client));
      }
    });
    root.addEventListener("change", event => {
      if ((event.target as HTMLInputElement).type === "checkbox") {
        this.setCut((event.target as HTMLInputElement).checked);
      } else {
        this.mode = (event.target as HTMLInputElement).value as Mode;
        this.start(
          this.mode === "c"
            ? "Now favoring consistency: replica 1 is the primary, and a replica that cannot reach it refuses requests. Values and totals are reset."
            : "Now favoring availability: each replica answers with what it has, even alone. Values and totals are reset.",
        );
      }
    });
  }

  start(message: string) {
    this.values = [0, 0];
    this.wrote = [false, false];
    this.seq = 0;
    this.last = ["no request yet", "no request yet"];
    this.tally = { ops: 0, refused: 0, stale: 0, lost: 0 };
    this.message = message;
    this.render();
  }

  request(op: string, index: number) {
    const who = `Client ${CLIENTS[index]}`;
    const here = `Replica ${index + 1}`;
    const there = `replica ${2 - index}`;
    this.tally.ops++;
    if (this.cut && this.mode === "c" && index === 1) {
      this.tally.refused++;
      this.last[index] = `${op} refused`;
      this.message =
        op === "write"
          ? `${who}'s write was refused. ${here} cannot reach the primary, and accepting the write alone would let the two sides disagree. Consistency kept, availability lost.`
          : `${who}'s read was refused. ${here} cannot tell whether the primary has accepted a newer write, so it gives no answer rather than a possibly stale one.`;
    } else if (op === "write") {
      const version = ++this.seq;
      const before = this.values[1 - index];
      this.values[index] = version;
      if (this.cut) this.wrote[index] = true;
      else this.values[1 - index] = version;
      this.last[index] = `wrote v${version}: ok`;
      if (!this.cut) {
        this.message = `${who} wrote v${version}. The link is up, so both replicas stored it before the write was acknowledged. Neither mode gives anything up.`;
      } else if (this.mode === "c") {
        this.message = `${who} wrote v${version}. ${here} is the primary, so it accepts the write alone. The other replica still holds v${before}, which is why it must not answer.`;
      } else {
        this.message = `${who} wrote v${version}. ${here} accepted it alone, and ${there} still holds v${before}. Both sides answer, and now they disagree.`;
      }
    } else {
      const version = this.values[index];
      const stale = version !== this.seq;
      if (stale) this.tally.stale++;
      this.last[index] = `read v${version}: ${stale ? "stale" : "ok"}`;
      this.message = stale
        ? `${who} read v${version}, but v${this.seq} was already acknowledged on the other side. The read succeeded and it is stale: availability kept, consistency lost.`
        : `${who} read v${version}, the latest write.`;
    }
    this.render();
  }

  setCut(cut: boolean) {
    this.cut = cut;
    const [first, second] = this.values;
    const keep = Math.max(first, second);
    if (cut) {
      this.message =
        this.mode === "c"
          ? "The link is cut. Each client still reaches its own replica, but replica 2 can no longer check with the primary, so it will refuse."
          : "The link is cut. Each client still reaches its own replica, and both replicas will keep answering on their own.";
    } else if (first === second) {
      this.message =
        "The link is back. No write was accepted meanwhile, so the replicas already agree.";
    } else if (this.mode === "c") {
      this.message = `The link is back. Replica 2 copied v${keep} from the primary and serves again. No answer was ever wrong; the price was the refused requests.`;
    } else if (this.wrote[0] && this.wrote[1]) {
      this.tally.lost++;
      this.message = `The link is back, with a conflict: replica 1 held v${first} and replica 2 held v${second}, each written without seeing the other. This figure keeps the later write, v${keep}, so v${Math.min(first, second)} is lost although its client was told it succeeded.`;
    } else {
      this.message = `The link is back. Replica ${first < second ? 1 : 2} caught up to v${keep}, so the replicas converge again. That is eventual consistency: the reads in between could be stale.`;
    }
    if (!cut) {
      this.values = [keep, keep];
      this.wrote = [false, false];
    }
    this.render();
  }

  render() {
    const { stage, cut, modes, replicas, link, readout, counts } = this.parts;
    stage.classList.toggle("cut", this.cut);
    cut.checked = this.cut;
    for (const radio of modes) radio.checked = radio.value === this.mode;
    replicas.forEach((replica, index) => {
      const refusing = this.cut && this.mode === "c" && index === 1;
      const behind = this.values[index] !== this.seq;
      const alone = this.cut && this.mode === "a";
      replica.classList.toggle("refusing", refusing);
      this.parts.last[index].textContent = this.last[index];
      this.parts.role[index].textContent =
        this.mode === "a" ? "equal peer" : index ? "secondary" : "primary";
      this.parts.value[index].textContent = `x = v${this.values[index]}`;
      this.parts.state[index].textContent = refusing
        ? "refusing"
        : alone
          ? "serving alone"
          : "serving";
      this.parts.fresh[index].textContent = behind
        ? `missing v${this.seq}`
        : "up to date";
      this.parts.fresh[index].classList.toggle("behind", behind);
    });
    link.textContent = this.cut ? "link cut" : "link up";
    readout.textContent = this.message;
    for (const count of counts) {
      const kind = count.dataset.count as keyof Tally;
      count.textContent = String(this.tally[kind]);
    }
  }
}

customElements.define("gr-partition-choice", PartitionChoice);
