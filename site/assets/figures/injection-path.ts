/**
 * <gr-injection-path> — the five steps of one indirect injection attack. Switch
 * off a capability or add a defense and see which step stops the attack. State
 * is stated in words on every step; the border style only reinforces it. The
 * model of each defense is a simplification: "stops" means the step cannot
 * happen by construction, "may stop" means it catches some attempts only.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const STEPS = [
  "A stranger's email, with a planted instruction, reaches the agent",
  "The agent reads it, so the text enters the model's context",
  "The model follows the planted instruction instead of yours",
  "The agent reads a private file that the instruction asked for",
  "The agent sends the file to the stranger",
];

/** Indexes into STEPS. */
type Defense = { at: number; hard: boolean; note: string };

const DEFENSES: Record<string, Defense> = {
  filter: {
    at: 1,
    hard: false,
    note: "The filter catches some planted text. A rewritten attempt can pass it.",
  },
  marking: {
    at: 2,
    hard: false,
    note: "Marking or training lowers how often the model obeys. It does not reach zero.",
  },
  dual: {
    at: 2,
    hard: true,
    note: "The model with tools never reads the email. The reader model can still report false text.",
  },
  confirm: {
    at: 4,
    hard: false,
    note: "A person sees the message first. This works only if they read it and refuse.",
  },
  egress: {
    at: 4,
    hard: true,
    note: "Code blocks unknown recipients and links. This holds only if no other way out exists.",
  },
};

/** Capability checkbox name to the step it makes possible. */
const CAPABILITIES: [name: string, step: number, note: string][] = [
  [
    "untrusted",
    0,
    "Only trusted senders reach the agent, so the stranger's email never arrives.",
  ],
  [
    "private",
    3,
    "The model can still be fooled, but there is nothing private to read.",
  ],
  [
    "send",
    4,
    "The model can read the file, but it has no way to send it to the stranger.",
  ],
];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1rem; padding-bottom: 0.9rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); margin: 0; }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  ol { list-style: none; margin: 0 0 0.9rem; padding: 0; display: grid; gap: 0.4rem; }
  li { display: grid; grid-template-columns: 2ch minmax(0, 1fr) 12ch; gap: 0.6rem; align-items: center; padding: 0.45rem 0.6rem; border: 1px solid var(--border-strong); color: var(--text); }
  li b { font-weight: 600; text-transform: uppercase; white-space: nowrap; }
  li[data-state="may"] { border-style: dashed; }
  li[data-state="stops"] { border: 3px double var(--accent); padding: calc(0.45rem - 2px) calc(0.6rem - 2px); }
  li[data-state="never"] { border-color: var(--border); color: var(--muted); }
  .readout { margin: 0; min-height: 10.5em; color: var(--text); }
  @media (min-width: 34rem) { .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label><input type="checkbox" name="untrusted" checked> untrusted content</label>
    <label><input type="checkbox" name="private" checked> private data</label>
    <label><input type="checkbox" name="send" checked> can send out</label>
    <label>defense <select>
      <option value="none">none</option>
      <option value="filter">input filter</option>
      <option value="marking">marked text or training</option>
      <option value="dual">separate reader model</option>
      <option value="confirm">confirm before sending</option>
      <option value="egress">block unknown destinations</option>
    </select></label>
  </div>
  <ol></ol>
  <p class="readout" role="status"></p>`;

const LABELS = {
  runs: "happens",
  may: "may stop",
  stops: "stopped",
  never: "not reached",
};

class InjectionPath extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const list = root.querySelector("ol")!;
    const readout = root.querySelector<HTMLElement>(".readout")!;
    const select = root.querySelector("select")!;

    const states = STEPS.map((text, i) => {
      const row = list.appendChild(document.createElement("li"));
      const number = row.appendChild(document.createElement("span"));
      number.textContent = `${i + 1}`;
      row.appendChild(document.createElement("span")).textContent = text;
      return row.appendChild(document.createElement("b"));
    });

    const render = () => {
      const off = CAPABILITIES.find(
        ([name]) =>
          !root.querySelector<HTMLInputElement>(`[name="${name}"]`)!.checked,
      );
      const defense = Object.hasOwn(DEFENSES, select.value)
        ? DEFENSES[select.value]
        : undefined;
      // The earliest certain stop wins: a missing capability or a hard defense.
      const stop = Math.min(
        off?.[1] ?? STEPS.length,
        defense?.hard ? defense.at : STEPS.length,
      );
      const may = defense && !defense.hard && defense.at < stop;

      states.forEach((state, i) => {
        const key =
          i === stop
            ? "stops"
            : i > stop
              ? "never"
              : may && i === defense.at
                ? "may"
                : "runs";
        state.textContent = LABELS[key];
        state.parentElement!.dataset.state = key;
      });

      let result = "The attack reaches the last step and the file leaves.";
      if (stop < STEPS.length)
        result = `The attack stops at step ${stop + 1}. ${
          defense?.hard && defense.at === stop ? defense.note : off![2]
        }`;
      if (may)
        result = `Step ${defense.at + 1} may stop it. ${defense.note} ${
          stop < STEPS.length
            ? `Step ${stop + 1} stops whatever passes.`
            : "Whatever passes reaches the last step."
        }`;
      readout.textContent = result;
    };

    root.addEventListener("change", render);
    render();
  }
}

customElements.define("gr-injection-path", InjectionPath);
