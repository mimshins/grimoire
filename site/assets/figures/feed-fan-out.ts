/**
 * <gr-feed-fan-out> — fan-out on write, fan-out on read, and the hybrid on a
 * fixed twelve-account social graph in which one account, A, is followed by
 * everyone else. The reader posts as an account or reads an account's timeline
 * and sees which rows the action touched and what it cost, a running tally,
 * and the cost of a fixed round of posts and reads under each strategy.
 *
 * Cost model, in list operations: every post is stored once in its author's
 * own list. On write, a post is also inserted into each follower's timeline
 * and a read is one list. On read, a read merges the list of every account
 * followed. The hybrid pushes for accounts under THRESHOLD followers and
 * pulls the rest at read time. Deterministic: no randomness, no timers.
 *
 * Authoring contract: docs/figures.md. Every row and readout has a reserved
 * size, so operating the figure moves nothing.
 */
type Strategy = "write" | "read" | "hybrid";
type Tally = { posts: number; reads: number; ops: number; largest: number };
/** What the last action did to an account: its mark and its words. */
type Mark = [kind: string, text: string];

const FOLLOWS: Record<string, string[]> = {
  A: ["B", "C"],
  B: ["A", "C"],
  C: ["A", "D"],
  D: ["A", "B"],
  E: ["A", "H"],
  F: ["A", "C"],
  G: ["A", "D"],
  H: ["A", "E"],
  I: ["A", "F"],
  J: ["A", "K"],
  K: ["A", "G"],
  L: ["A", "B", "C", "D", "E", "F", "G", "H"],
};
const USERS = Object.keys(FOLLOWS);
const FOLLOWERS = Object.fromEntries(
  USERS.map(u => [u, USERS.filter(v => FOLLOWS[v].includes(u))] as const),
);
const THRESHOLD = 5;
const STRATEGIES: Record<Strategy, string> = {
  write: "fan-out on write",
  read: "fan-out on read",
  hybrid: `hybrid, pull ${THRESHOLD}+ followers`,
};
const ROUND: { posts: Record<string, number> & { A: number }; reads: number } =
  {
    posts: { A: 8 },
    reads: 5,
  };

const pulled = (strategy: Strategy, u: string) =>
  strategy === "read" ||
  (strategy === "hybrid" && FOLLOWERS[u].length >= THRESHOLD);
const postTargets = (s: Strategy, u: string) =>
  pulled(s, u) ? [] : FOLLOWERS[u];
const readSources = (s: Strategy, u: string) =>
  s === "write" ? [] : FOLLOWS[u].filter(v => pulled(s, v));
const postCost = (s: Strategy, u: string) => 1 + postTargets(s, u).length;
const readCost = (s: Strategy, u: string) =>
  (s === "read" ? 0 : 1) + readSources(s, u).length;

function round(s: Strategy) {
  let total = 0;
  let largest = 0;
  for (const u of USERS) {
    total +=
      (ROUND.posts[u] ?? 1) * postCost(s, u) + ROUND.reads * readCost(s, u);
    largest = Math.max(largest, postCost(s, u), readCost(s, u));
  }
  return { total, largest };
}
const ROUNDS = Object.fromEntries(
  (Object.keys(STRATEGIES) as Strategy[]).map(s => [s, round(s)] as const),
);
const MAX_ROUND = Math.max(...Object.values(ROUNDS).map(r => r.total));

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); color: var(--text); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; max-width: 100%; min-width: 0; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.4rem; min-height: 4.5em; color: var(--text); }
  .tally { margin: 0 0 1rem; min-height: 3em; font-variant-numeric: tabular-nums; }
  .stage { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.25rem 1.5rem; }
  h4 { margin: 0 0 0.5rem; font: 600 0.6875rem/1.4 var(--font-mono); color: var(--text); text-transform: uppercase; letter-spacing: 0.06em; }
  .user { display: grid; grid-template-columns: 0.75rem 1.25rem 6rem minmax(0, 1fr); gap: 0.4rem; align-items: center; height: 1.3rem; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .mark { width: 10px; height: 10px; box-sizing: border-box; }
  .mark.insert { background: var(--series-1); }
  .mark.source { border: 2px solid var(--series-2); }
  .mark.actor { background: var(--text); }
  .name { color: var(--text); font-weight: 600; }
  .effect { color: var(--text); overflow: hidden; text-overflow: ellipsis; }
  .strategy { display: grid; grid-template-columns: minmax(0, 1fr) 3rem; gap: 0.15rem 0.5rem; margin-bottom: 0.7rem; font-variant-numeric: tabular-nums; }
  .strategy .label { grid-column: 1 / -1; min-height: 1.5em; }
  .strategy.current .label { color: var(--text); font-weight: 600; }
  .track { height: 0.6rem; align-self: center; background: var(--chart-cell); }
  .fill { height: 100%; width: 0; background: var(--muted); }
  .strategy.current .fill { background: var(--accent); }
  .total { text-align: right; color: var(--text); }
  .note { margin: 0.75rem 0 0; }
  @media (max-width: 34rem) {
    .stage { grid-template-columns: minmax(0, 1fr); }
    .readout { min-height: 7.5em; }
    .tally { min-height: 4.5em; }
  }
  @media print { .controls { display: none; } }
`);

const options = (list: string[]) =>
  list.map(u => `<option value="${u}">${u}</option>`).join("");
const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>strategy <select data-role="strategy">${Object.entries(STRATEGIES)
      .map(([k, v]) => `<option value="${k}">${v}</option>`)
      .join("")}</select></label>
    <label>account <select data-role="account">${options(USERS)}</select></label>
    <button type="button" data-action="post">post</button>
    <button type="button" data-action="read">read timeline</button>
    <button type="button" data-action="reset">reset tally</button>
  </div>
  <p class="readout" role="status"></p>
  <p class="tally"></p>
  <div class="stage">
    <section aria-label="Accounts and what the last action touched">
      <h4>Accounts — last action</h4>
      ${USERS.map(u => `<div class="user" data-user="${u}"><span class="mark"></span><span class="name">${u}</span><span>${FOLLOWERS[u].length} follower${FOLLOWERS[u].length === 1 ? "" : "s"}</span><span class="effect"></span></div>`).join("")}
    </section>
    <section aria-label="Cost of a fixed round under each strategy">
      <h4>One fixed round</h4>
      ${Object.entries(STRATEGIES)
        .map(
          ([k, v]) =>
            `<div class="strategy" data-strategy="${k}"><span class="label">${v}</span><div class="track"><div class="fill" style="width: ${(ROUNDS[k].total / MAX_ROUND) * 100}%"></div></div><span class="total">${ROUNDS[k].total}</span><span>largest single action: ${ROUNDS[k].largest}</span></div>`,
        )
        .join("")}
      <p class="note">The round: A posts ${ROUND.posts.A} times, every other account posts once, and every account reads its timeline ${ROUND.reads} times. Totals are list operations.</p>
    </section>
  </div>`;

class FeedFanOut extends HTMLElement {
  declare parts: {
    strategy: HTMLSelectElement;
    account: HTMLSelectElement;
    readout: HTMLElement;
    tally: HTMLElement;
    rows: HTMLElement[];
    strategies: HTMLElement[];
  };
  declare strategy: Strategy;
  declare tally: Tally;
  /** By account name; accounts the last action skipped have none. */
  declare marks: Record<string, Mark>;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const select = (role: string) =>
      root.querySelector<HTMLSelectElement>(`[data-role="${role}"]`)!;
    this.parts = {
      strategy: select("strategy"),
      account: select("account"),
      readout: root.querySelector<HTMLElement>(".readout")!,
      tally: root.querySelector<HTMLElement>(".tally")!,
      rows: [...root.querySelectorAll<HTMLElement>(".user")],
      strategies: [...root.querySelectorAll<HTMLElement>(".strategy")],
    };
    const initial = this.getAttribute("strategy");
    this.strategy = Object.hasOwn(STRATEGIES, initial!)
      ? (initial as Strategy)
      : "write";
    this.parts.strategy.value = this.strategy;
    this.parts.account.value = "A";
    this.reset(
      "Pick an account, then post or read its timeline to see the cost.",
    );

    this.parts.strategy.addEventListener("change", () => {
      this.strategy = this.parts.strategy.value as Strategy;
      this.reset(
        `Strategy is now ${STRATEGIES[this.strategy]}; the tally starts again.`,
      );
    });
    root.addEventListener("click", event => {
      const action = (event.target as Element).closest("button")?.dataset
        .action;
      if (action === "post") this.post(this.parts.account.value);
      if (action === "read") this.read(this.parts.account.value);
      if (action === "reset") this.reset("Tally cleared.");
    });
  }

  reset(message: string) {
    this.tally = { posts: 0, reads: 0, ops: 0, largest: 0 };
    this.marks = {};
    this.message = message;
    this.render();
  }

  record(kind: "posts" | "reads", cost: number) {
    this.tally[kind] += 1;
    this.tally.ops += cost;
    this.tally.largest = Math.max(this.tally.largest, cost);
  }

  post(u: string) {
    const s = this.strategy;
    const targets = postTargets(s, u);
    const cost = postCost(s, u);
    this.marks = { [u]: ["actor", "posts"] };
    for (const v of targets) this.marks[v] = ["insert", "+1 timeline insert"];
    this.record("posts", cost);
    const n = FOLLOWERS[u].length;
    this.message = targets.length
      ? `${u} posted. The post was stored once and copied into the timelines of its ${n} follower${n === 1 ? "" : "s"}: ${cost} operations now, so their reads stay one list each.`
      : n === 0
        ? `${u} posted. Nobody follows ${u}, so storing the post once is the only work: 1 operation.`
        : `${u} posted and the post was stored once: 1 operation. Its ${n} follower${n === 1 ? "" : "s"} will pull it when they read${s === "hybrid" ? `, because ${u} has ${THRESHOLD} or more followers` : ""}.`;
    this.render();
  }

  read(u: string) {
    const s = this.strategy;
    const sources = readSources(s, u);
    const cost = readCost(s, u);
    this.marks = { [u]: ["actor", "reads its timeline"] };
    for (const v of sources) this.marks[v] = ["source", "list read and merged"];
    this.record("reads", cost);
    this.message =
      s === "write"
        ? `${u} read its timeline: one precomputed list, 1 operation. The work was done when each post arrived.`
        : s === "read"
          ? `${u} read its timeline: the lists of all ${sources.length} accounts it follows were read and merged, ${cost} operation${cost === 1 ? "" : "s"}, and again on every read.`
          : `${u} read its timeline: its precomputed list${sources.length ? ` plus ${sources.join(", ")}'s own list, pulled for having ${THRESHOLD}+ followers` : ` only, as it follows no account with ${THRESHOLD}+ followers`}: ${cost} operation${cost === 1 ? "" : "s"}.`;
    this.render();
  }

  render() {
    const { parts, tally, marks, strategy } = this;
    parts.readout.textContent = this.message;
    parts.tally.textContent = `Your tally under ${STRATEGIES[strategy]}: ${tally.posts} post${tally.posts === 1 ? "" : "s"}, ${tally.reads} read${tally.reads === 1 ? "" : "s"}, ${tally.ops} operation${tally.ops === 1 ? "" : "s"}; largest single action ${tally.largest}.`;
    for (const row of parts.rows) {
      const [kind, text] = marks[row.dataset.user!] ?? ["", ""];
      row.querySelector(".mark")!.className = `mark ${kind}`;
      row.querySelector(".effect")!.textContent = text;
    }
    for (const box of parts.strategies) {
      box.classList.toggle("current", box.dataset.strategy === strategy);
    }
  }
}

customElements.define("gr-feed-fan-out", FeedFanOut);
