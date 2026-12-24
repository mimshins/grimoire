/**
 * <gr-query-parse> — how a database reads one query built two ways. Pick an
 * input, then join it into the SQL text or send it beside the text, and read
 * each token's role. The tokenizer knows only what these inputs need: words,
 * quoted strings, `--` comments, and a few symbols. It is not a SQL parser.
 *
 * Authoring contract for interactive figures: docs/figures.md. The grid always
 * holds the same number of cells, so the figure never shifts.
 */
type Token = { text: string; role: Role; input: boolean };
type Role = "code" | "data" | "ignored" | "error";

const INPUTS = ["ada", "O'Brien", "' OR '1'='1", "ada' --"];
const HEAD = "SELECT * FROM users WHERE name = ";
const TAIL = " AND active = true";
const CELLS = 16;

/** `from` and `to` bound the characters that came from the input. */
function tokenize(sql: string, from: number, to: number): Token[] {
  const pattern = /--.*|'(?:[^']|'')*'|'.*|\$1|\w+|[=*]/g;
  return Array.from(sql.matchAll(pattern), ({ 0: text, index }) => {
    let role: Role = "code";
    if (text.startsWith("--")) role = "ignored";
    else if (/^'(?:[^']|'')*'$/.test(text)) role = "data";
    else if (text.startsWith("'")) role = "error";
    return { text, role, input: index < to && index + text.length > from };
  });
}

function read(value: string, bound: boolean) {
  if (bound) {
    const sql = `${HEAD}$1${TAIL}`;
    const tokens = tokenize(sql, HEAD.length, HEAD.length + 2);
    tokens.find(token => token.text === "$1")!.role = "data";
    return { sql, tokens };
  }
  const sql = `${HEAD}'${value}'${TAIL}`;
  const from = HEAD.length + 1;
  return { sql, tokens: tokenize(sql, from, from + value.length) };
}

const MESSAGES: Record<string, string> = {
  ada: "Joined, this input stays inside its quotes. The query does what the programmer meant, so a test with this input passes.",
  "O'Brien":
    "Joined, the quote in the name ends the string early. The database rejects the statement, although nobody attacked.",
  "' OR '1'='1":
    "Joined, part of the input is now code. The OR makes the query return every active user, whatever their name.",
  "ada' --":
    "Joined, two dashes turn the rest into a comment. The check for active accounts is gone.",
};

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.5rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border: 2px solid var(--accent); padding: calc(0.35rem - 1px) calc(0.7rem - 1px); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  p { margin: 0; }
  .sent { min-height: 6em; color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
  ol { list-style: none; margin: 0.75rem 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr)); gap: 0.35rem; }
  li { box-sizing: border-box; height: 7em; overflow: hidden; padding: 0.25rem 0.4rem; border: 1px solid var(--border); display: flex; flex-direction: column; justify-content: space-between; }
  li.input { border: 2px dashed var(--border-strong); }
  li.bad { border: 2px solid var(--critical); }
  li.empty { visibility: hidden; }
  b { font-weight: 600; color: var(--text); overflow-wrap: anywhere; }
  .readout { min-height: 6em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-mode="join">join strings</button>
    <button type="button" data-mode="bind">bind parameter</button>
    <label>input <select></select></label>
  </div>
  <p class="sent"></p>
  <ol aria-label="Tokens in the order the database reads them"></ol>
  <p class="readout" role="status"></p>`;

class QueryParse extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = root.querySelector("select")!;
    select.append(...INPUTS.map(value => new Option(value, value)));
    const sent = root.querySelector<HTMLElement>(".sent")!;
    const list = root.querySelector("ol")!;
    const readout = root.querySelector<HTMLElement>(".readout")!;
    const buttons = [...root.querySelectorAll("button")];
    let bound = false;

    const render = () => {
      const value = select.value;
      const { sql, tokens } = read(value, bound);
      const beside = bound
        ? `value of $1, sent apart: ${value}`
        : "values sent apart: none";
      sent.textContent = `text the database parses:\n${sql}\n${beside}`;
      // Every input is set as text, never as markup: the lesson applies here too.
      list.replaceChildren(
        ...Array.from({ length: CELLS }, (_, i) => {
          const item = document.createElement("li");
          const token = tokens[i];
          if (!token) {
            item.className = "empty";
            return item;
          }
          const bad =
            token.role === "error" || (token.input && token.role !== "data");
          item.className = bad ? "bad" : token.input ? "input" : "";
          const text = document.createElement("b");
          text.textContent = token.text;
          const role = document.createElement("span");
          role.textContent = token.input
            ? `${token.role}, from input`
            : token.role;
          item.append(text, role);
          return item;
        }),
      );
      readout.textContent = bound
        ? `Bound, the database parses the same statement for every input. It looks for an active user named exactly ${value}.`
        : MESSAGES[value];
      for (const button of buttons) {
        const on = (button.dataset.mode === "bind") === bound;
        button.setAttribute("aria-pressed", String(on));
      }
    };

    for (const button of buttons) {
      button.addEventListener("click", () => {
        bound = button.dataset.mode === "bind";
        render();
      });
    }
    select.addEventListener("change", render);
    render();
  }
}

customElements.define("gr-query-parse", QueryParse);
