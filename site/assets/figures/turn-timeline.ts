/**
 * <gr-turn-timeline> — one turn of a voice agent, stage by stage. The reader
 * changes the silence threshold, the stage times, and streaming, and sees the
 * delay the caller hears and how many mid-sentence pauses would end a turn
 * early. All times and pauses are invented givens, the same ones as
 * scripts/experiments/voice-agents.ts.
 *
 * Attributes: `silence` (initial threshold in ms, 200–1500).
 * Authoring contract for interactive figures: docs/figures.md.
 */
const UP = 50;
const DOWN = 100;
const WRITE_SENTENCE = 300;
const WRITE_REPLY = 1200;
/** Without streaming, transcript and synthesis each take this much longer. */
const WHOLE = 4;
const SCALE = 7000;
const PAUSE_SCALE = 1600;
const PAUSES = [
  120, 150, 180, 200, 220, 250, 280, 300, 320, 350, 380, 420, 450, 500, 550,
  650, 700, 900, 1100, 1400,
];
const ROWS = [
  "network up",
  "silence wait",
  "transcript",
  "model: first word",
  "model: writing",
  "speech: first audio",
  "network down",
];
const CHOICES = {
  stt: [100, 150, 300],
  llm: [200, 400, 800, 1500],
  tts: [75, 150, 300],
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  input[type="range"] { width: 8rem; }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { display: inline-block; min-width: 7ch; font-variant-numeric: tabular-nums; color: var(--text); }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .row { display: grid; grid-template-columns: 11rem minmax(0, 1fr) 4.5rem; gap: 0 0.75rem; align-items: center; margin-bottom: 0.3rem; }
  .ms { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .track, .pauses { position: relative; height: 12px; background: var(--surface-2); }
  .bar { position: absolute; top: 0; bottom: 0; background: var(--series-1); }
  .bar--wait { background: var(--series-2); }
  .rest { position: absolute; top: 0; bottom: 0; box-sizing: border-box; border: 1px dashed var(--border-strong); }
  .line { position: absolute; top: -3px; bottom: -3px; width: 2px; background: var(--text); }
  .total .track { height: 16px; }
  .total .bar { background: var(--text-2); }
  .human { position: absolute; top: -3px; bottom: -3px; left: ${(200 / SCALE) * 100}%; border-left: 2px dashed var(--accent); }
  .key { margin: 0.4rem 0 1.2rem; }
  h4 { margin: 0 0 0.5rem; font: 500 0.75rem var(--font-mono); color: var(--text); }
  .pauses { height: 24px; margin-inline: 5px; }
  .pause { position: absolute; top: 3px; width: 8px; height: 8px; margin-left: -4px; box-sizing: border-box; border: 1px solid var(--text-2); }
  .pause:nth-child(even) { top: 13px; }
  .pause--cut { border: 0; height: 8px; line-height: 8px; color: var(--text); text-align: center; font-weight: 700; }
  .axis { display: flex; justify-content: space-between; margin-top: 0.25rem; }
  @media (max-width: 34rem) {
    .row { grid-template-columns: minmax(0, 1fr) auto; }
    .row .name { grid-column: 1; }
    .row .ms { grid-column: 2; grid-row: 1; }
    .row .track { grid-column: 1 / -1; grid-row: 2; }
  }
  @media print { .controls { display: none; } }
`);

const select = (name: keyof typeof CHOICES, text: string, initial: number) =>
  `<label>${text} <select data-name="${name}">${CHOICES[name]
    .map(
      ms =>
        `<option value="${ms}"${ms === initial ? " selected" : ""}>${ms} ms</option>`,
    )
    .join("")}</select></label>`;

const row = (name: string, extra = "") =>
  `<div class="row ${extra}"><span class="name">${name}</span><span class="track"></span><span class="ms"></span></div>`;

class TurnTimeline extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    const asked = Math.round(Number(this.getAttribute("silence")));
    const initial =
      asked >= 200 && asked <= 1500 ? Math.round(asked / 50) * 50 : 500;

    root.innerHTML = `
      <div class="controls" role="group" aria-label="Figure controls">
        <label><input type="checkbox" data-name="streaming" checked> streaming</label>
        <label>silence threshold <input type="range" data-name="silence" min="200" max="1500" step="50" value="${initial}"> <output></output></label>
        ${select("stt", "transcript", 150)}
        ${select("llm", "model first word", 400)}
        ${select("tts", "first audio", 150)}
      </div>
      <p class="readout" role="status"></p>
      <div class="stages">${ROWS.map(name => row(name)).join("")}${row("caller waits", "total")}</div>
      <p class="key">Time runs left to right, 0 to ${SCALE / 1000} s from the caller's last word. The dashed line marks 200 ms.</p>
      <h4>longest mid-sentence pause in each of 20 turns</h4>
      <div class="pauses">${PAUSES.map(ms => `<span class="pause" style="left: ${(ms / PAUSE_SCALE) * 100}%" data-ms="${ms}"></span>`).join("")}<span class="line"></span></div>
      <div class="axis"><span>0 ms</span><span>800 ms</span><span>1600 ms</span></div>
      <p class="key">The upright line is the threshold. × is a turn cut off early, □ is a turn that survives.</p>`;

    const get = <T extends Element>(query: string) =>
      root.querySelector<T>(query)!;
    const value = (name: string) =>
      Number(get<HTMLInputElement>(`[data-name="${name}"]`).value);
    const rows = [...root.querySelectorAll<HTMLElement>(".row")];
    const marks = [...root.querySelectorAll<HTMLElement>(".pause")];
    const percent = (ms: number) => `${(ms / SCALE) * 100}%`;

    const render = () => {
      const streaming = get<HTMLInputElement>(
        '[data-name="streaming"]',
      ).checked;
      const silence = value("silence");
      const factor = streaming ? 1 : WHOLE;
      const times = [
        UP,
        silence,
        value("stt") * factor,
        value("llm"),
        streaming ? WRITE_SENTENCE : WRITE_REPLY,
        value("tts") * factor,
        DOWN,
      ];
      let at = 0;
      times.forEach((ms, i) => {
        const writing = i === 4 && streaming;
        rows[i].querySelector(".track")!.innerHTML =
          `<span class="bar${i === 1 ? " bar--wait" : ""}" style="left: ${percent(at)}; width: ${percent(ms)}"></span>` +
          (writing
            ? `<span class="rest" style="left: ${percent(at + ms)}; width: ${percent(WRITE_REPLY - ms)}"></span>`
            : "");
        rows[i].querySelector(".ms")!.textContent = `${ms} ms`;
        at += ms;
      });
      const total = rows.at(-1)!;
      total.querySelector(".track")!.innerHTML =
        `<span class="bar" style="left: 0; width: ${percent(at)}"></span><span class="human"></span>`;
      total.querySelector(".ms")!.textContent = `${at} ms`;

      const cut = PAUSES.filter(ms => ms >= silence).length;
      for (const mark of marks) {
        const isCut = Number(mark.dataset.ms) >= silence;
        mark.classList.toggle("pause--cut", isCut);
        mark.textContent = isCut ? "×" : "";
      }
      get<HTMLElement>(".line").style.left =
        `${(silence / PAUSE_SCALE) * 100}%`;
      get("output").textContent = `${silence} ms`;
      get(".readout").textContent =
        `The caller hears the first sound after ${at} ms. A ${silence} ms threshold ends ${cut} of 20 turns too early.` +
        (streaming
          ? " The rest of the reply is written while the first sentence plays (dashed)."
          : " Each stage waits for the whole output of the one before.");
    };

    root.addEventListener("input", render);
    root.addEventListener("change", render);
    render();
  }
}

customElements.define("gr-turn-timeline", TurnTimeline);
