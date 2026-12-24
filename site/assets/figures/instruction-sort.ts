/**
 * <gr-instruction-sort> — place each example line in the instruction file, a
 * check, a skill, or nowhere, and see what every call carries and what is lost.
 * Token counts and verdicts are hand-written givens, not measurements.
 *
 * Authoring contract for interactive figures: docs/figures.md. All readout
 * messages share one grid cell, so the tallest one reserves the space.
 */
const PLACES = ["file", "check", "skill", "nowhere"] as const;
type Place = (typeof PLACES)[number];

type Line = {
  text: string;
  tokens: number;
  why: Record<Place, string>;
  /** A program can actually enforce it once it sits in a check. */
  enforceable?: true;
};

const CALLS = 40;
/** Tokens a skill's listed name and description take in every call. */
const LISTED = 30;

const LINES: Line[] = [
  {
    text: "Run one test file: pnpm vitest run <path>",
    tokens: 14,
    why: {
      file: "Good fit. A short command that the agent needs often and might guess wrong.",
      check:
        "Poor fit. A check can run tests, but it does not tell the agent how to run just one.",
      skill:
        "Risk. The command arrives only if the description matches, and a skill costs more than the line.",
      nowhere:
        "Lost: the agent has to search for the command, and may run the whole suite instead.",
    },
  },
  {
    text: "Use 2-space indents and single quotes.",
    tokens: 10,
    enforceable: true,
    why: {
      file: "Works sometimes. The agent can still miss it, and every call pays for it.",
      check:
        "Good fit. A formatter applies it every time and costs no context while it passes.",
      skill:
        "Poor fit. The style applies to every edit, so loading it on demand makes no sense.",
      nowhere:
        "Lost, unless a formatter already runs. The agent will mostly copy nearby code.",
    },
  },
  {
    text: "The src/ folder holds the source code.",
    tokens: 10,
    why: {
      file: "Waste. One look at the file list shows this.",
      check: "Nothing to check. This is a fact, not a rule.",
      skill: "Waste. The description alone costs more than the line.",
      nowhere: "Good fit. Nothing is lost, because the code already says it.",
    },
  },
  {
    text: "Never edit src/generated/. Run pnpm codegen.",
    tokens: 16,
    enforceable: true,
    why: {
      file: "Works sometimes. It explains the rule, but nothing stops an edit.",
      check:
        "Good fit. A hook or test blocks the edit, and its message names pnpm codegen.",
      skill:
        "Risk. An agent that does not load the skill edits the generated file.",
      nowhere:
        "Lost: the agent edits generated code, and the next codegen run erases the work.",
    },
  },
  {
    text: "Release steps: version, changelog, tag (25 lines)",
    tokens: 300,
    why: {
      file: "Waste. All 25 lines ride in every call, and few sessions release anything.",
      check:
        "Partial. A check can verify the tag or changelog, but it cannot do the steps.",
      skill:
        "Good fit. Only the description stays loaded, and the steps arrive on release day.",
      nowhere:
        "Lost: someone has to explain the release again in every session that needs it.",
    },
  },
  {
    text: "src/legacy/ is live. Do not copy its patterns.",
    tokens: 14,
    enforceable: true,
    why: {
      file: "Good fit. The code shows the old pattern but cannot say that it is unwanted.",
      check:
        "Good if a lint rule can name the pattern. Taste and design often cannot be linted.",
      skill:
        "Risk. The warning is needed before the agent thinks to ask for it.",
      nowhere:
        "Lost: the agent treats the most common pattern in the code as the right one.",
    },
  },
  {
    text: "Write clean, maintainable code.",
    tokens: 7,
    why: {
      file: "Waste. It names no action that the agent or you could verify.",
      check: "No program can test this sentence.",
      skill: "Waste. A skill needs a task that triggers it, and this has none.",
      nowhere: "Good fit. Nothing is lost.",
    },
  },
];

const format = (n: number) => n.toLocaleString("en-US");

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .controls span { flex-basis: 100%; }
  button { font: inherit; color: var(--text); background: var(--surface); border: 1px solid var(--border); padding: 0.3rem 0.7rem; cursor: pointer; }
  button[aria-pressed="true"] { border-color: var(--text); box-shadow: inset 0 -4px 0 var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  ul { list-style: none; margin: 0 0 1rem; padding: 0; display: grid; gap: 0.3rem; }
  li button { display: grid; grid-template-columns: 1rem minmax(0, 1fr) 6.5rem; gap: 0.5rem; width: 100%; text-align: left; align-items: center; }
  li button[aria-pressed="true"] { box-shadow: inset 4px 0 0 var(--accent); }
  .mark { visibility: hidden; }
  [aria-pressed="true"] .mark { visibility: visible; }
  .place { text-align: right; }
  dl { display: grid; grid-template-columns: minmax(0, 1fr) 6rem; gap: 0.2rem 0.6rem; margin: 0; font-variant-numeric: tabular-nums; }
  dd { margin: 0; text-align: right; color: var(--text); }
  .readout { display: grid; margin: 0.9rem 0 0; color: var(--text); }
  .readout > * { grid-area: 1 / 1; margin: 0; }
  .readout > span { visibility: hidden; }
  @media print { .controls { display: none; } }
`);

const message = (line: Line, place: Place) =>
  `“${line.text}” is in: ${place}. ${line.why[place]}`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <span>Put the marked line in:</span>
    ${PLACES.map(p => `<button type="button" data-place="${p}">${p}</button>`).join("")}
    <button type="button" data-reset>reset</button>
  </div>
  <ul aria-label="Example lines"></ul>
  <dl>
    <dt>Tokens sent with every call</dt><dd></dd>
    <dt>Over a session of ${CALLS} calls</dt><dd></dd>
    <dt>Lines a program enforces</dt><dd></dd>
  </dl>
  <div class="readout"><p role="status"></p></div>`;

class InstructionSort extends HTMLElement {
  private places: Place[] = LINES.map(() => "file");
  private current = 0;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const list = root.querySelector("ul")!;
    for (const [i, line] of LINES.entries()) {
      const item = document.createElement("li");
      item.innerHTML = `<button type="button" data-line="${i}"><span class="mark" aria-hidden="true">▶</span><span class="text"></span><span class="place"></span></button>`;
      item.querySelector(".text")!.textContent = line.text;
      list.append(item);
    }
    const readout = root.querySelector(".readout")!;
    for (const line of LINES) {
      for (const place of PLACES) {
        const span = document.createElement("span");
        span.textContent = message(line, place);
        span.setAttribute("aria-hidden", "true");
        readout.append(span);
      }
    }

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const { line, place } = button.dataset;
      if (line !== undefined) this.current = Number(line);
      else if (place !== undefined) this.places[this.current] = place as Place;
      else {
        this.places = LINES.map(() => "file");
        this.current = 0;
      }
      this.render();
    });
    this.render();
  }

  private render() {
    const root = this.shadowRoot!;
    root.querySelectorAll<HTMLElement>("[data-line]").forEach((button, i) => {
      button.setAttribute("aria-pressed", String(i === this.current));
      button.querySelector(".place")!.textContent = this.places[i];
    });
    root.querySelectorAll<HTMLElement>("[data-place]").forEach(button => {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.place === this.places[this.current]),
      );
    });

    const perCall = LINES.reduce((sum, line, i) => {
      const place = this.places[i];
      return (
        sum + (place === "file" ? line.tokens : place === "skill" ? LISTED : 0)
      );
    }, 0);
    const [call, session, enforced] = root.querySelectorAll("dd");
    call.textContent = format(perCall);
    session.textContent = format(perCall * CALLS);
    enforced.textContent = String(
      LINES.filter((line, i) => line.enforceable && this.places[i] === "check")
        .length,
    );

    root.querySelector('[role="status"]')!.textContent = message(
      LINES[this.current],
      this.places[this.current],
    );
  }
}

customElements.define("gr-instruction-sort", InstructionSort);
