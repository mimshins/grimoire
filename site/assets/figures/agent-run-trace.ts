type Step = {
  name: string;
  depth: number;
  start: number;
  ms: number;
  input: number;
  output: number;
  meta: string;
  seen: string;
  said: string;
  note: string;
};

// One invented agent run. Every number is a given, chosen to be read.
const STEPS: Step[] = [
  {
    name: "invoke_agent support",
    depth: 0,
    start: 0,
    ms: 7300,
    input: 16500,
    output: 510,
    meta: "status ok · prompt v12",
    seen: "Can I return headphones I bought 20 days ago?",
    said: "No. The return window is 14 days.",
    note: "The whole run. It ended normally, so an error-rate chart counts it as a success.",
  },
  {
    name: "chat model-a (pick a tool)",
    depth: 1,
    start: 0,
    ms: 900,
    input: 2000,
    output: 120,
    meta: "finish: tool call · cached 1,500",
    seen: "system prompt + user question",
    said: 'call search_policy {"item": "headphones", "year": 2024}',
    note: "The model chose the year 2024. That choice is the mistake, and nothing marks it.",
  },
  {
    name: "execute_tool search_policy",
    depth: 1,
    start: 900,
    ms: 400,
    input: 0,
    output: 0,
    meta: "status ok",
    seen: '{"item": "headphones", "year": 2024}',
    said: "Policy 2024: returns within 14 days.",
    note: "The tool did what it was asked and returned an old policy.",
  },
  {
    name: "chat model-a (pick a tool)",
    depth: 1,
    start: 1300,
    ms: 1100,
    input: 3500,
    output: 90,
    meta: "finish: tool call · cached 2,000",
    seen: "history + policy text",
    said: 'call get_order {"user": "current"}',
    note: "A normal step. It builds on the old policy without checking its date.",
  },
  {
    name: "execute_tool get_order",
    depth: 1,
    start: 2400,
    ms: 2800,
    input: 0,
    output: 0,
    meta: "status ok",
    seen: '{"user": "current"}',
    said: "Every order this user ever placed, about 7,000 tokens.",
    note: "The slowest step. Its large result also makes the next model call expensive.",
  },
  {
    name: "chat model-a (answer)",
    depth: 1,
    start: 5200,
    ms: 2100,
    input: 11000,
    output: 300,
    meta: "finish: stop · cached 3,500",
    seen: "history + policy + all orders",
    said: "No. The return window is 14 days.",
    note: "The most tokens. The answer repeats the old policy faithfully.",
  },
];

const num = (n: number) => n.toLocaleString("en-US");
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const tokens = (s: Step) => s.input + s.output;
const MAX_CALL = Math.max(...STEPS.slice(1).map(tokens));

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: inherit; color: var(--text); background: none; border: 1px solid var(--border-strong); cursor: pointer; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button[aria-pressed="true"] { border-color: var(--accent); text-decoration: underline; text-underline-offset: 0.25em; }
  .controls button { padding: 0.25rem 0.6rem; }
  .row { display: grid; grid-template-columns: 17rem minmax(0, 1fr) 8ch; gap: 0.5rem; align-items: center; width: 100%; height: 2.4rem; padding: 0 0.4rem; margin-bottom: 0.2rem; border-color: transparent; text-align: left; }
  .row[aria-pressed="true"] { text-decoration: none; }
  .name { white-space: nowrap; overflow: hidden; }
  .track { position: relative; height: 0.9rem; border-left: 1px solid var(--chart-grid); }
  .bar { position: absolute; top: 0; bottom: 0; background: var(--series-1); }
  .root .bar { background: none; border: 1px solid var(--series-1); box-sizing: border-box; }
  .value { text-align: right; white-space: nowrap; }
  .stack { display: grid; margin-top: 0.8rem; padding-top: 0.8rem; border-top: 1px solid var(--border); }
  .detail { grid-area: 1 / 1; visibility: hidden; }
  .detail.on { visibility: visible; }
  dl { display: grid; grid-template-columns: 7ch minmax(0, 1fr); gap: 0.2rem 0.8rem; margin: 0; }
  dt { color: var(--muted); }
  dd { margin: 0; color: var(--text); overflow-wrap: anywhere; }
  .values { display: grid; }
  .values span { grid-area: 1 / 1; visibility: hidden; }
  .values .on { visibility: inherit; }
  .readout { margin: 0.8rem 0 0; min-height: 4.5em; color: var(--text); }
  @media (max-width: 34rem) {
    .row { grid-template-columns: minmax(0, 1fr) 7ch; height: 3.2rem; row-gap: 0.15rem; align-content: center; }
    .name { grid-column: 1 / -1; }
    .readout { min-height: 7.5em; }
  }
  @media print { .controls { display: none; } }
`);

const either = (content: string) =>
  `<span class="values"><span data-content="off">not recorded</span><span data-content="on">${content}</span></span>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <span>bars</span>
    <button type="button" data-bars="time">time</button>
    <button type="button" data-bars="tokens">tokens</button>
    <span>message content</span>
    <button type="button" data-record="off">not recorded</button>
    <button type="button" data-record="on">recorded</button>
  </div>
  <div role="group" aria-label="Spans of one agent run; open one to read it">
    ${STEPS.map((s, i) => `<button type="button" class="row${s.depth ? "" : " root"}" data-step="${i}"><span class="name" style="padding-left: ${s.depth}rem">${s.name}</span><span class="track"><span class="bar"></span></span><span class="value"></span></button>`).join("")}
  </div>
  <div class="stack">
    ${STEPS.map(
      s => `<div class="detail"><dl>
      <dt>time</dt><dd>${secs(s.ms)}, starts at ${secs(s.start)}</dd>
      <dt>tokens</dt><dd>${s.input ? `${num(s.input)} in, ${num(s.output)} out` : "none: no model call"}</dd>
      <dt>fields</dt><dd>${s.meta}</dd>
      <dt>input</dt><dd>${either(s.seen)}</dd>
      <dt>output</dt><dd>${either(s.said)}</dd>
      <dt>note</dt><dd>${either(s.note).replace("not recorded", "Without content, this span only shows that a step ran, how long it took and what it used.")}</dd>
    </dl></div>`,
    ).join("")}
  </div>
  <p class="readout" role="status"></p>`;

class AgentRunTrace extends HTMLElement {
  declare bars: "time" | "tokens";
  declare record: "off" | "on";
  declare open: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.bars = "time";
    this.record = "off";
    this.open = 0;
    this.render(
      "One agent run that gave a wrong answer, with every span marked ok. Find the slowest step and the largest one, then record content to find the mistake.",
    );

    root.addEventListener("click", event => {
      const button = (event.target as HTMLElement).closest("button");
      if (!button) return;
      const { bars, record, step } = button.dataset;
      let message: string;
      if (bars) {
        this.bars = bars as AgentRunTrace["bars"];
        message =
          bars === "time"
            ? "Bars show time. The get_order tool takes 2.8 of 7.3 seconds."
            : "Bars show tokens. The last model call takes 11,300 of 17,010 tokens, and the tools use none themselves.";
      } else if (record) {
        this.record = record as AgentRunTrace["record"];
        message =
          record === "on"
            ? "Content is recorded. Read the input and output of each step to find where the old policy came in."
            : "Content is not recorded. Time and tokens are still there, but the wrong year cannot be seen.";
      } else {
        this.open = Number(step);
        const s = STEPS[this.open]!;
        message = `Opened ${s.name}: ${secs(s.ms)}${s.input ? `, ${num(tokens(s))} tokens` : ", no model tokens"}.`;
      }
      this.render(message);
    });
  }

  render(message: string) {
    const root = this.shadowRoot!;
    const time = this.bars === "time";
    for (const b of root.querySelectorAll<HTMLElement>(".controls button")) {
      b.setAttribute(
        "aria-pressed",
        String(
          b.dataset.bars === this.bars || b.dataset.record === this.record,
        ),
      );
    }
    root.querySelectorAll<HTMLElement>(".row").forEach((row, i) => {
      const s = STEPS[i]!;
      row.setAttribute("aria-pressed", String(i === this.open));
      const bar = row.querySelector<HTMLElement>(".bar")!;
      const total = STEPS[0]!.ms;
      bar.style.left = `${time ? (s.start / total) * 100 : 0}%`;
      bar.style.width = `${(time ? s.ms / total : Math.min(1, tokens(s) / MAX_CALL)) * 100}%`;
      // The root's token total is a sum of its children, so it gets no bar.
      bar.style.visibility = !time && !s.depth ? "hidden" : "visible";
      row.querySelector(".value")!.textContent = time
        ? secs(s.ms)
        : num(tokens(s));
    });
    root
      .querySelectorAll(".detail")
      .forEach((d, i) => d.classList.toggle("on", i === this.open));
    for (const v of root.querySelectorAll<HTMLElement>("[data-content]")) {
      v.classList.toggle("on", v.dataset.content === this.record);
    }
    root.querySelector(".readout")!.textContent = message;
  }
}

customElements.define("gr-agent-run-trace", AgentRunTrace);
