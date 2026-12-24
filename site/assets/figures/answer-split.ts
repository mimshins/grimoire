/**
 * <gr-answer-split> — one short invented document, cut into fixed-size chunks.
 * The reader moves chunk size and overlap and sees whether any chunk holds the
 * whole answer. Words stand in for tokens.
 *
 * Attributes: `size` (8–24, even), `overlap` (0 to half the size, even).
 *
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top; there is a row for every possible chunk and the readout
 * reserves its tallest message, so the figure never shifts.
 */
const BEFORE =
  "Plans renew on the first day of each billing period. You can cancel at any time from the account page. A cancelled plan stays active until the period ends.";
const ANSWER = "You can refund an annual plan within 30 days.";
const AFTER =
  "Monthly plans are never refunded. Credits from a referral have no cash value. Contact support to change the billing email.";

const WORDS = `${BEFORE} ${ANSWER} ${AFTER}`.split(" ");
const FIRST = BEFORE.split(" ").length;
const END = FIRST + ANSWER.split(" ").length;
// Smallest size with the largest overlap gives the most chunks.
const MAX_ROWS = Math.ceil((WORDS.length - 8) / 4) + 1;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); font-variant-numeric: tabular-nums; }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; }
  input { width: 8rem; margin: 0; accent-color: var(--accent); cursor: pointer; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  output { min-width: 3ch; color: var(--text); font-weight: 600; }
  .readout { margin: 0 0 1rem; min-height: 4.5em; color: var(--text); }
  .text { margin: 0 0 1rem; line-height: 1.9; }
  .text span { border-left: 2px solid transparent; padding-left: 0.1rem; }
  .text span.start { border-left-color: var(--series-2); }
  .text span.answer { color: var(--text); font-weight: 600; text-decoration: underline; text-underline-offset: 0.25em; }
  ol { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: 7.5rem 1fr 5rem; gap: 0.5rem; align-items: center; height: 1.4rem; margin: 0; white-space: nowrap; }
  .track { position: relative; height: 0.8rem; }
  .track b { position: absolute; top: -0.3rem; bottom: -0.3rem; border-inline: 1px dashed var(--text-2); }
  .track i { position: absolute; top: 0; bottom: 0; box-sizing: border-box; border: 1px solid var(--series-1); }
  li.whole { color: var(--text); font-weight: 600; }
  li.whole .track i { background: var(--series-1); }
  li.part .track i { border-style: dashed; border-width: 2px; }
  li.empty { visibility: hidden; }
  @media (max-width: 34rem) { input { width: 6.5rem; } li { grid-template-columns: 6.6rem 1fr 3.2rem; gap: 0.3rem; font-size: 0.6875rem; } .readout { min-height: 7.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>chunk size <input data-name="size" type="range" min="8" max="24" step="2"><output></output></label>
    <label>overlap <input data-name="overlap" type="range" min="0" step="2"><output></output></label>
  </div>
  <p class="readout" role="status"></p>
  <p class="text"></p>
  <ol aria-label="Chunks and the words each one covers"></ol>`;

const percent = (word: number) => `${(word / WORDS.length) * 100}%`;

class AnswerSplit extends HTMLElement {
  declare size: HTMLInputElement;
  declare overlap: HTMLInputElement;
  declare readout: HTMLElement;
  declare spans: HTMLElement[];
  declare rows: HTMLElement[];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    [this.size, this.overlap] = root.querySelectorAll("input");
    this.readout = root.querySelector<HTMLElement>(".readout")!;

    const text = root.querySelector(".text")!;
    text.innerHTML = WORDS.map(
      (word, i) =>
        `<span${i >= FIRST && i < END ? ' class="answer"' : ""}>${word}</span>`,
    ).join(" ");
    this.spans = [...text.querySelectorAll("span")];

    const list = root.querySelector("ol")!;
    list.innerHTML =
      `<li><span></span><span class="track"><b style="left:${percent(FIRST)};width:${percent(END - FIRST)}"></b><i></i></span><span></span></li>`.repeat(
        MAX_ROWS,
      );
    this.rows = [...list.querySelectorAll("li")];

    this.size.value = String(this.read("size", 16));
    this.overlap.max = String(this.half());
    this.overlap.value = String(this.read("overlap", 0));
    root.addEventListener("input", () => this.render());
    this.render();
  }

  read(name: string, fallback: number) {
    const asked = Number.parseInt(this.getAttribute(name) ?? "", 10);
    return Number.isFinite(asked) ? asked : fallback;
  }

  /** The largest even overlap that is at most half the chunk size. */
  half() {
    return Math.floor(Number(this.size.value) / 4) * 2;
  }

  render() {
    this.overlap.max = String(this.half());
    const size = Number(this.size.value);
    const overlap = Number(this.overlap.value);
    this.size.nextElementSibling!.textContent = String(size);
    this.overlap.nextElementSibling!.textContent = String(overlap);

    const chunks: [number, number][] = [];
    for (let start = 0; ; start += size - overlap) {
      chunks.push([start, Math.min(start + size, WORDS.length)]);
      if (start + size >= WORDS.length) break;
    }

    const whole: number[] = [];
    const part: number[] = [];
    for (const [i, row] of this.rows.entries()) {
      const chunk = chunks[i];
      row.className = "empty";
      if (!chunk) continue;
      const [start, end] = chunk;
      const holds = start <= FIRST && end >= END;
      const touches = start < END && end > FIRST;
      row.className = holds ? "whole" : touches ? "part" : "";
      if (holds) whole.push(i + 1);
      else if (touches) part.push(i + 1);
      const [label, track, verdict] = row.children;
      label.textContent = `${i + 1}: ${start + 1}–${end}`;
      const bar = track.querySelector("i")!;
      bar.style.left = percent(start);
      bar.style.width = percent(end - start);
      verdict.textContent = holds ? "whole" : touches ? "part" : "none";
    }

    const starts = new Set(chunks.map(([start]) => start));
    for (const [i, span] of this.spans.entries())
      span.classList.toggle("start", starts.has(i));

    const stored = chunks.reduce((sum, [a, b]) => sum + b - a, 0);
    const found = whole.length
      ? `Chunk ${whole.join(" and ")} holds the whole answer.`
      : `The answer is split: chunks ${part.join(" and ")} each hold only part of it.`;
    this.readout.textContent = `${found} The index has ${chunks.length} chunks and stores ${stored} words for a ${WORDS.length}-word document.`;
  }
}

customElements.define("gr-answer-split", AnswerSplit);
