/**
 * <gr-sidecar-lifecycle> — one Pod with an app container and a proxy sidecar,
 * walked through a fixed timeline. The reader picks how the proxy is declared
 * (a regular container, or a native sidecar: an init container with
 * restartPolicy: Always) and the scenario (pod start, pod shutdown, Job
 * completion), then steps through it. Each row is one moment: the state of the
 * proxy and the app, whether the app's outbound calls succeed, and the Pod.
 *
 * Model (givens of the figure, not measurements): the proxy needs 2 s to become
 * ready and about 1 s to exit; the app starts in 1 s, drains for 5 s, and a
 * Job's work takes 10 s. Calls fail whenever the proxy is not running.
 *
 * Attributes: `kind` (`regular`, `native`), `scenario` (`start`, `shutdown`,
 * `job`). Authoring contract: docs/figures.md. The controls sit in one bar at
 * the top; every row and the readout have a reserved size, so nothing shifts.
 */
const KINDS = [
  ["regular", "regular container"],
  ["native", "native sidecar"],
];
const SCENARIOS = [
  ["start", "pod start"],
  ["shutdown", "pod shutdown"],
  ["job", "Job completion"],
];
const STEPS: Record<string, string[] | Row[]> = {
  "start/regular": [
    "0 s|starting|starting|—|pending|Both are regular containers, so the kubelet starts them together, in no set order. The proxy needs 2 s to load its configuration and certificates.",
    "1 s|starting|running|FAIL|running|The app is up first and makes its first call. The pod's redirect rules send it to the proxy's port, where nothing listens yet: the call fails.",
    "2 s|ready|crashed|—|running|The app treated the failed call as fatal and exited; the kubelet restarts it. The proxy is ready now.",
    "3 s|ready|running|ok|running|The restarted app's calls go through. Ordering alone cost one failed call and one restart.",
  ],
  "start/native": [
    "0 s|starting|waiting|—|pending|The proxy is an init container with restartPolicy: Always. The kubelet starts it first and holds the app back.",
    "2 s|ready|starting|—|pending|The proxy's startup probe passes at 2 s. Only now does the kubelet start the app.",
    "3 s|ready|running|ok|running|The app's first call finds the proxy listening. No call fails.",
  ],
  "shutdown/regular": [
    "0 s|exiting|draining|ok|deleting|The pod is deleted, and both regular containers get SIGTERM together. The app starts finishing its in-flight requests, which takes 5 s.",
    "1 s|exited|draining|FAIL|deleting|The proxy has stopped, but the app is still draining. Every call it makes now has no proxy to pass through, and those requests fail.",
    "5 s|exited|exited|—|gone|The app exits on time, but the requests that needed an outbound call in its last 4 s have already failed.",
  ],
  "shutdown/native": [
    "0 s|ready|draining|ok|deleting|The pod is deleted. SIGTERM goes to the app container only; the sidecar keeps running while the app drains.",
    "5 s|exiting|exited|—|deleting|The app has stopped. Only now does the kubelet send SIGTERM to the sidecar.",
    "6 s|exited|exited|—|gone|The proxy exits and the pod is gone. Every call made while draining went through.",
  ],
  "job/regular": [
    "0 s|starting|starting|—|pending|A Job's pod starts both containers together. This app makes no call until its work begins at 2 s, so the start goes through.",
    "2 s|ready|running|ok|running|The batch work runs, and its calls pass through the proxy.",
    "12 s|ready|done|—|running|The work is done and the app exits with code 0. The proxy has no reason to exit, so the pod stays Running.",
    "1 h|ready|done|—|running|An hour later the pod is still Running and the Job has not completed. Someone has to stop the proxy by hand.",
  ],
  "job/native": [
    "0 s|starting|waiting|—|pending|The proxy starts first, as an init container with restartPolicy: Always.",
    "3 s|ready|running|ok|running|The proxy was ready at 2 s, and the app started after it. The batch work runs, and its calls go through.",
    "13 s|exiting|done|—|running|The app exits with code 0. A native sidecar does not hold the pod open: the kubelet stops it.",
    "14 s|exited|done|—|complete|The pod succeeds and the Job completes.",
  ],
};
const FIELDS = ["t", "proxy", "app", "calls", "pod", "say"] as const;
/** One moment of a run; each row above is split into these fields. */
type Row = Record<(typeof FIELDS)[number], string>;
for (const key of Object.keys(STEPS)) {
  STEPS[key] = (STEPS[key] as string[]).map(
    row =>
      Object.fromEntries(row.split("|").map((v, i) => [FIELDS[i], v])) as Row,
  );
}
const ROWS = Math.max(...Object.values(STEPS).map(list => list.length));
const UP = new Set(["ready", "running", "draining", "ok"]);
const MOVING = new Set([
  "starting",
  "waiting",
  "exiting",
  "deleting",
  "pending",
]);
const FAIL = new Set(["FAIL"]);
const mark = (value: string) =>
  FAIL.has(value)
    ? "fail"
    : UP.has(value)
      ? "up"
      : MOVING.has(value)
        ? "moving"
        : value === "—"
          ? "none"
          : "down";

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.6rem 1.25rem; align-items: start; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .group { display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
  .group > span { flex: 0 0 100%; }
  label { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.1rem 0.5rem; }
  label output { color: var(--text); font-variant-numeric: tabular-nums; }
  input { grid-column: 1 / -1; width: 100%; margin: 0; accent-color: var(--accent); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); background: var(--well); box-shadow: inset 0 -2px 0 var(--accent); }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  th { text-align: left; font-weight: 500; color: var(--muted); padding: 0 0.3rem 0.35rem; border-bottom: 1px solid var(--border-strong); }
  th:first-child, td:first-child { width: 4.5ch; }
  th:nth-child(4), td:nth-child(4) { width: 8ch; }
  td { height: 2.1em; padding: 0 0.3rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-bottom: 1px solid var(--border); box-sizing: border-box; }
  tr.on td { color: var(--text); font-weight: 700; border-top: 1px solid var(--text); border-bottom: 1px solid var(--text); }
  tr.later td { color: var(--muted); }
  .sq { display: inline-block; box-sizing: border-box; width: 9px; height: 9px; margin-right: 0.4rem; vertical-align: -1px; }
  .sq.up { background: var(--series-1); }
  .sq.moving { border: 1px solid var(--series-1); }
  .sq.down { border: 1px dashed var(--border-strong); }
  .sq.fail { background: var(--critical); }
  .sq.none { width: 0; margin: 0; }
  .verdict { margin: 0.8rem 0 0; padding-top: 0.6rem; border-top: 1px solid var(--border); color: var(--text); min-height: 1.5em; }
  @media (max-width: 34rem) { .readout { min-height: 7.5em; } .verdict { min-height: 3em; } .sq { display: none; } th:nth-child(4), td:nth-child(4) { width: 5.5ch; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <div class="group" role="group" aria-label="How the proxy is declared"><span>proxy declared as</span>
      ${KINDS.map(([id, name]) => `<button type="button" data-kind="${id}" aria-pressed="false">${name}</button>`).join("")}</div>
    <div class="group" role="group" aria-label="Scenario"><span>scenario</span>
      ${SCENARIOS.map(([id, name]) => `<button type="button" data-scenario="${id}" aria-pressed="false">${name}</button>`).join("")}</div>
    <label><span>step</span><output></output><input type="range" min="1" max="${ROWS}" step="1" value="1"></label>
  </div>
  <p class="readout" role="status"></p>
  <table aria-label="Container states at each step">
    <thead><tr><th>t</th><th>proxy</th><th>app</th><th>calls</th><th>pod</th></tr></thead>
    <tbody>${"<tr><td></td><td></td><td></td><td></td><td></td></tr>".repeat(ROWS)}</tbody>
  </table>
  <p class="verdict"></p>`;

class SidecarLifecycle extends HTMLElement {
  declare buttons: HTMLButtonElement[];
  declare range: HTMLInputElement;
  declare output: HTMLOutputElement;
  declare readout: HTMLElement;
  declare rows: HTMLTableRowElement[];
  declare verdict: HTMLElement;
  declare kind: string;
  declare scenario: string;
  declare step: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.buttons = [...root.querySelectorAll("button")];
    this.range = root.querySelector("input")!;
    this.output = root.querySelector("output")!;
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.rows = [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")];
    this.verdict = root.querySelector<HTMLElement>(".verdict")!;
    const kind = this.getAttribute("kind");
    const scenario = this.getAttribute("scenario");
    this.kind = KINDS.some(([id]) => id === kind) ? kind! : "regular";
    this.scenario = SCENARIOS.some(([id]) => id === scenario)
      ? scenario!
      : "start";
    this.step = 1;
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      if (button.dataset.kind) this.kind = button.dataset.kind;
      if (button.dataset.scenario) this.scenario = button.dataset.scenario;
      this.step = 1;
      this.render();
    });
    this.range.addEventListener("input", () => {
      this.step = Number(this.range.value);
      this.render();
    });
  }

  render() {
    const steps = STEPS[`${this.scenario}/${this.kind}`] as Row[];
    this.step = Math.max(1, Math.min(steps.length, this.step));
    this.buttons.forEach(button => {
      const on =
        button.dataset.kind === this.kind ||
        button.dataset.scenario === this.scenario;
      button.setAttribute("aria-pressed", String(on));
    });
    this.range.max = String(steps.length);
    this.range.value = String(this.step);
    const at = `${this.step} of ${steps.length}`;
    this.output.textContent = at;
    this.range.setAttribute("aria-valuetext", `step ${at}`);

    this.rows.forEach((row, i) => {
      const cells = [...row.children];
      const data = steps[i];
      row.className =
        i + 1 === this.step ? "on" : i + 1 > this.step ? "later" : "";
      if (!data) {
        cells.forEach(cell => (cell.textContent = ""));
        return;
      }
      cells[0].textContent = data.t;
      (["proxy", "app", "calls", "pod"] as const).forEach((key, k) => {
        const cell = cells[k + 1];
        cell.textContent = "";
        const sq = document.createElement("span");
        sq.className = `sq ${mark(data[key])}`;
        cell.append(sq, data[key]);
      });
    });

    const current = steps[this.step - 1];
    this.readout.textContent = `At ${current.t}: ${current.say}`;
    const failed = steps.filter(step => step.calls === "FAIL").length;
    const restarts = steps.filter(step => step.app === "crashed").length;
    const last = steps[steps.length - 1].pod;
    const ends =
      this.scenario === "job"
        ? last === "complete"
          ? "Job completes"
          : "Job never completes"
        : last === "gone"
          ? "pod removed"
          : "pod serving";
    this.verdict.textContent = `Whole run: ${failed} failed call step${failed === 1 ? "" : "s"}, ${restarts} app restart${restarts === 1 ? "" : "s"}, ${ends}.`;
  }
}

customElements.define("gr-sidecar-lifecycle", SidecarLifecycle);
