/**
 * <gr-optimistic-toggle> — one task toggled while requests are still waiting.
 * The reader decides how the oldest request ends and compares two screens
 * against the server: one restores a snapshot, one replays pending changes.
 * Both screens see the same clicks and the same requests.
 */
const MAX = 4;

type Request = { id: number; done: boolean; snapshot: boolean };

const word = (done: boolean) => (done ? "done" : "not done");
const box = (done: boolean) => (done ? "[x] done" : "[ ] not done");

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; margin: 0; }
  dl > div { border: 1px solid var(--border-strong); padding: 0.5rem 0.6rem; }
  dt { color: var(--muted); min-height: 3em; }
  dd { margin: 0; color: var(--text); white-space: nowrap; }
  dd.verdict { color: var(--text-2); white-space: normal; min-height: 3em; margin-top: 0.25rem; }
  dd.verdict.wrong { color: var(--text); font-weight: 700; }
  ol { list-style: none; margin: 0.9rem 0; padding: 0; }
  li { min-height: 3em; border-bottom: 1px solid var(--border); padding: 0.2rem 0; }
  li.off { color: var(--muted); }
  .readout { margin: 0; min-height: 4.5em; color: var(--text); }
  @media (max-width: 34rem) {
    dl { grid-template-columns: minmax(0, 1fr); }
    dt { min-height: 0; }
    dd.verdict { min-height: 1.5em; }
    .readout { min-height: 7.5em; }
  }
  @media print { .controls { display: none; } }
`);

const card = (key: string, title: string) =>
  `<div><dt>${title}</dt><dd data-value="${key}"></dd><dd class="verdict" data-verdict="${key}"></dd></div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="toggle">toggle the task</button>
    <button type="button" data-action="ok">oldest succeeds</button>
    <button type="button" data-action="fail">oldest fails</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <dl>
    ${card("server", "Server")}
    ${card("snapshot", "Snapshot screen")}
    ${card("replay", "Replay screen")}
  </dl>
  <ol aria-label="Requests in flight, oldest first">${"<li></li>".repeat(MAX)}</ol>
  <p class="readout" role="status"></p>`;

class OptimisticToggle extends HTMLElement {
  declare server: boolean;
  /** What the snapshot-rollback screen shows. */
  declare screen: boolean;
  declare pending: Request[];
  declare sent: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.reset();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const action = button.dataset.action;
      if (action === "toggle") this.toggle();
      else if (action === "reset") this.reset();
      else this.settle(action === "ok");
    });
  }

  /** The pending layer's screen: the server value with pending changes replayed. */
  replay() {
    return this.pending.at(-1)?.done ?? this.server;
  }

  reset() {
    this.server = false;
    this.screen = false;
    this.pending = [];
    this.sent = 0;
    this.render("The task is not done, and nothing is waiting.");
  }

  toggle() {
    const done = !this.replay();
    this.sent += 1;
    this.pending.push({ id: this.sent, done, snapshot: this.screen });
    this.screen = done;
    this.render(
      `Request ${this.sent} asks for ${word(done)}, and both screens show it at once.`,
    );
  }

  settle(ok: boolean) {
    const request = this.pending.shift()!;
    let message = `Request ${request.id} succeeded, so the server now says ${word(request.done)}.`;
    if (ok) {
      this.server = request.done;
    } else {
      this.screen = request.snapshot;
      message = `Request ${request.id} failed. The snapshot screen restores ${word(request.snapshot)}, and the replay screen drops the change.`;
    }
    if (!this.pending.length) {
      message +=
        this.screen === this.server
          ? " Nothing is waiting, and both screens match the server."
          : " Nothing is waiting, but the snapshot screen is wrong.";
    }
    this.render(message);
  }

  render(message: string) {
    const root = this.shadowRoot!;
    const values = {
      server: this.server,
      snapshot: this.screen,
      replay: this.replay(),
    };
    for (const [key, value] of Object.entries(values)) {
      const wrong =
        key !== "server" && value !== this.server && !this.pending.length;
      let verdict = "matches the server";
      if (key === "server") verdict = "the truth";
      else if (wrong) verdict = "WRONG: nothing is waiting";
      else if (value !== this.server)
        verdict =
          key === "replay"
            ? "ahead of the server"
            : "differs, requests waiting";
      root.querySelector(`[data-value="${key}"]`)!.textContent = box(value);
      const line = root.querySelector(`[data-verdict="${key}"]`)!;
      line.textContent = verdict;
      line.classList.toggle("wrong", wrong);
    }
    root.querySelectorAll("li").forEach((row, i) => {
      const request = this.pending[i];
      row.className = request ? "" : "off";
      row.textContent = request
        ? `Request ${request.id} asks: ${word(request.done)}. Snapshot saved: ${word(request.snapshot)}.`
        : "empty slot";
    });
    root.querySelector(".readout")!.textContent = message;
    const off = {
      toggle: this.pending.length >= MAX,
      ok: !this.pending.length,
      fail: !this.pending.length,
    };
    for (const [action, disabled] of Object.entries(off)) {
      root
        .querySelector(`[data-action="${action}"]`)!
        .setAttribute("aria-disabled", String(disabled));
    }
  }
}

customElements.define("gr-optimistic-toggle", OptimisticToggle);
