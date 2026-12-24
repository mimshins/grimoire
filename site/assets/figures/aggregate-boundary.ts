/**
 * <gr-aggregate-boundary> — four edits to a conference programme are in flight
 * at once, each having read the same state. The reader chooses where the
 * aggregate boundary runs and which edits are sent, and sees which writes
 * collide on a version number, what each retry finds, and whether the seat
 * limit of session A survives.
 *
 * Attribute: `boundary` (`programme`, `session`, or `registration`). Authoring
 * contract for interactive figures: docs/figures.md. The edit table always has
 * four rows and the boundary list five, and the readout reserves its tallest
 * message, so the figure never shifts.
 */
type SessionId = keyof typeof START;
type Boundary = keyof typeof BOUNDARIES;
type Edit = { who: string; text: string; session: SessionId; seat: boolean };
/** `conflict` lasts only until the refused writer has retried. */
type Outcome = keyof typeof OUTCOME | "conflict";
type Row = { edit: Edit; name: string; state: Outcome };

const SEATS = 30;
const START = { A: 29, B: 12 };
const BOUNDARIES = {
  programme: "whole programme",
  session: "one session",
  registration: "one registration",
};
const EDITS: Edit[] = [
  { who: "Ana", text: "registers for A", session: "A", seat: true },
  { who: "Ben", text: "registers for A", session: "A", seat: true },
  { who: "Cy", text: "registers for B", session: "B", seat: true },
  { who: "Dee", text: "retitles B", session: "B", seat: false },
];
const SLOTS = 5;

function target(boundary: Boundary, edit: Edit) {
  if (boundary === "programme") return "Programme";
  if (boundary === "registration" && edit.seat) {
    return `Registration ${edit.who}`;
  }
  return `Session ${edit.session}`;
}

function play(boundary: Boundary, sent: Set<string>) {
  const taken = { ...START };
  const writes = new Map<string, number>();
  const commit = (name: string, edit: Edit) => {
    writes.set(name, (writes.get(name) ?? 0) + 1);
    if (edit.seat) taken[edit.session]++;
  };
  const rows: Row[] = EDITS.map(edit => ({
    edit,
    name: target(boundary, edit),
    state: sent.has(edit.who) ? "commits" : "idle",
  }));
  for (const row of rows) {
    if (row.state === "idle") continue;
    if (writes.has(row.name)) row.state = "conflict";
    else commit(row.name, row.edit);
  }
  // Refused writers reload and decide again, one at a time.
  for (const row of rows) {
    if (row.state !== "conflict") continue;
    if (row.edit.seat && taken[row.edit.session] >= SEATS) row.state = "full";
    else {
      row.state = "retried";
      commit(row.name, row.edit);
    }
  }
  return { rows, taken, writes };
}

const OUTCOME = {
  idle: "not sent",
  commits: "✓ commits",
  retried: "↻ conflict, retry commits",
  full: "↻ conflict, retry: A full",
};

function aggregates(
  boundary: Boundary,
  { rows, taken, writes }: ReturnType<typeof play>,
) {
  const version = (name: string) => `v${1 + (writes.get(name) ?? 0)}`;
  const seats = (id: SessionId) => `${id} ${taken[id]}/${SEATS}`;
  if (boundary === "programme") {
    return [
      ["Programme", `${seats("A")}, ${seats("B")}`, version("Programme")],
    ];
  }
  const sessions = (["A", "B"] as const).map(id => [
    `Session ${id}`,
    boundary === "session" ? seats(id) : "title, seat limit",
    version(`Session ${id}`),
  ]);
  if (boundary === "session") return sessions;
  const registrations = rows
    .filter(row => row.edit.seat && row.state !== "idle")
    .map(row => [row.name, `for session ${row.edit.session}`, "new"]);
  return [...sessions, ...registrations];
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-direction: column; gap: 0.6rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  fieldset { display: flex; flex-wrap: wrap; gap: 0.3rem 1rem; margin: 0; padding: 0; border: 0; }
  legend { float: left; padding: 0; margin-right: 0.8rem; min-width: 8ch; color: var(--muted); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { margin: 0; accent-color: var(--accent); }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  h4 { margin: 0 0 0.4rem; font: 500 0.6875rem var(--font-mono); letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
  ul { list-style: none; margin: 0 0 1.1rem; padding: 0; }
  .edits li { display: grid; grid-template-columns: 21ch 24ch minmax(0, 1fr); gap: 0 0.8rem; align-items: center; min-height: 1.9rem; border-bottom: 1px solid var(--border); }
  .edits li.idle { color: var(--muted); }
  .edits b { font-weight: 500; color: var(--text); }
  .edits li.idle b { color: var(--muted); }
  .boxes li { display: grid; grid-template-columns: 17ch minmax(0, 1fr) 4ch; gap: 0 0.8rem; align-items: center; height: 1.9rem; margin-bottom: 0.3rem; padding: 0 0.6rem; border: 1px solid var(--border-strong); white-space: nowrap; overflow: hidden; }
  .boxes li.empty { visibility: hidden; }
  .rule { margin: 0; padding: 0.4rem 0.6rem; border: 2px solid var(--border-strong); color: var(--text); }
  .rule.broken { border: 2px dashed var(--critical); }
  @media (max-width: 36rem) {
    .edits li { grid-template-columns: minmax(0, 1fr); height: 4.8rem; align-content: center; }
    .boxes li { grid-template-columns: 17ch 4ch; justify-content: space-between; height: 3.4rem; align-content: center; }
    .boxes li span:nth-child(2) { grid-row: 2; grid-column: 1 / -1; }
  }
  @media print { .controls { display: none; } }
`);

const choice = (type: string, name: string, value: string, text: string) =>
  `<label><input type="${type}" name="${name}" value="${value}"> ${text}</label>`;

const TEMPLATE = `
  <div class="controls">
    <fieldset><legend>Boundary</legend>${Object.entries(BOUNDARIES)
      .map(([value, text]) => choice("radio", "boundary", value, text))
      .join("")}</fieldset>
    <fieldset><legend>Sent</legend>${EDITS.map(({ who }) =>
      choice("checkbox", "sent", who, who),
    ).join("")}</fieldset>
  </div>
  <p class="readout" role="status"></p>
  <h4>Edits, all read before any write</h4>
  <ul class="edits"></ul>
  <h4>Aggregates after the writes</h4>
  <ul class="boxes"></ul>
  <p class="rule"></p>
`;

class AggregateBoundary extends HTMLElement {
  declare boundary: Boundary;
  /** Who sends their edit. */
  declare sent: Set<string>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const initial = this.getAttribute("boundary");
    this.boundary = Object.hasOwn(BOUNDARIES, initial!)
      ? (initial as Boundary)
      : "programme";
    this.sent = new Set(EDITS.map(edit => edit.who));
    for (const input of root.querySelectorAll("input")) {
      input.checked =
        input.type === "checkbox" || input.value === this.boundary;
    }
    this.render();

    root.addEventListener("change", ({ target: input }: Event) => {
      if ((input as HTMLInputElement).name === "boundary")
        this.boundary = (input as HTMLInputElement).value as Boundary;
      else if ((input as HTMLInputElement).checked)
        this.sent.add((input as HTMLInputElement).value);
      else this.sent.delete((input as HTMLInputElement).value);
      this.render();
    });
  }

  render() {
    const root = this.shadowRoot!;
    const result = play(this.boundary, this.sent);
    const conflicts = result.rows.filter(
      row => row.state === "retried" || row.state === "full",
    ).length;
    const over = result.taken.A - SEATS;

    root.querySelector(".edits")!.innerHTML = result.rows
      .map(
        ({ edit, name, state }) =>
          `<li class="${state === "idle" ? "idle" : ""}"><span><b>${edit.who}</b> ${edit.text}</span><span>writes ${name}</span><span>${OUTCOME[state as keyof typeof OUTCOME]}</span></li>`,
      )
      .join("");

    const boxes = aggregates(this.boundary, result);
    root.querySelector(".boxes")!.innerHTML = Array.from(
      { length: SLOTS },
      (_, i) =>
        boxes[i]
          ? `<li>${boxes[i].map(text => `<span>${text}</span>`).join("")}</li>`
          : `<li class="empty" aria-hidden="true"><span>-</span></li>`,
    ).join("");

    const rule = root.querySelector(".rule")!;
    rule.classList.toggle("broken", over > 0);
    rule.textContent =
      over > 0
        ? `✗ Broken: session A has ${result.taken.A} registrations for ${SEATS} seats.`
        : `✓ Holds: session A has ${result.taken.A} registrations for ${SEATS} seats.`;

    const sent = this.sent.size;
    const collide =
      conflicts === 0
        ? "no write is refused"
        : `${conflicts} ${conflicts === 1 ? "write is" : "writes are"} refused and retried`;
    const verdict = over > 0 ? "oversold" : "within its seat limit";
    root.querySelector(".readout")!.textContent =
      `Boundary: ${BOUNDARIES[this.boundary]}. ${sent} of 4 edits sent, ${collide}, and session A ends ${verdict}.`;
  }
}

customElements.define("gr-aggregate-boundary", AggregateBoundary);
