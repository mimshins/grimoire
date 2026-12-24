/**
 * <gr-region-failure> — three regions, one replication mode, one write. Pick the
 * mode and where the user is, fail regions, and read how long the write waits on
 * other regions, how many acknowledged writes are missing, and what share of
 * peak load the survivors can carry. Each region box states its role in words.
 *
 * Model (givens): round trips A-B 70 ms, A-C 80 ms, B-C 150 ms, 0 inside a
 * region; each region's users write 100 times a second; asynchronous
 * replication lags 1 s. Active modes provision 50% of peak per region; the
 * standby mode 100% in A and 20% in B.
 *
 * Attributes (initial values): `mode` (standby, home, active, quorum) and
 * `user` (A, B, C).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in one bar at the top and every row has a reserved size, so nothing shifts.
 */
const REGIONS = ["A", "B", "C"];
const RTT = { AB: 70, AC: 80, BC: 150 };
const NEAREST = { A: ["A", "B", "C"], B: ["B", "A", "C"], C: ["C", "A", "B"] };
const RATE = 100;
const LAG = 1;
const MODES = [
  ["standby", "Active-passive, warm standby"],
  ["home", "Home regions, asynchronous"],
  ["active", "Active-active, asynchronous"],
  ["quorum", "Synchronous quorum"],
];

type Region = keyof typeof NEAREST;
type Role = [role: string, load: string];

const rtt = (a: string, b: string) =>
  a === b ? 0 : RTT[[a, b].toSorted().join("") as keyof typeof RTT];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1rem; align-items: end; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: grid; gap: 0.2rem; }
  select { width: 17rem; max-width: 100%; }
  label + label select { width: 7rem; }
  .fails { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button[aria-pressed="true"] { border-color: var(--critical); border-style: dashed; }
  .regions { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.6rem; }
  .region { box-sizing: border-box; min-height: 9.5rem; padding: 0.5rem 0.6rem; border: 1px solid var(--border-strong); overflow-wrap: anywhere; }
  .region--down { border: 1px dashed var(--critical); }
  .region--writer { border: 2px solid var(--accent); padding: calc(0.5rem - 1px) calc(0.6rem - 1px); }
  .region b { display: block; color: var(--text); }
  .region span { display: block; min-height: 3em; }
  .region .here { color: var(--text); }
  .readout { margin: 0.9rem 0; min-height: 7.5em; color: var(--text); }
  dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.6rem 1.5rem; margin: 0; padding-top: 0.8rem; border-top: 1px solid var(--border); font-variant-numeric: tabular-nums; }
  dt { color: var(--muted); }
  dd { margin: 0; min-height: 3em; color: var(--text); }
  @media (max-width: 34rem) { .readout { min-height: 13.5em; } .region { min-height: 14rem; padding: 0.4rem; } dd { min-height: 4.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>Mode<select class="mode">${MODES.map(([id, name]) => `<option value="${id}">${name}</option>`).join("")}</select></label>
    <label>User near<select class="user">${REGIONS.map(r => `<option value="${r}">Region ${r}</option>`).join("")}</select></label>
    <div class="fails">${REGIONS.map(r => `<button type="button" data-region="${r}" aria-pressed="false">fail ${r}</button>`).join("")}<button type="button" class="reset">reset</button></div>
  </div>
  <div class="regions">${REGIONS.map(r => `<div class="region"><b>Region ${r}</b><span class="role"></span><span class="load"></span><span class="here"></span></div>`).join("")}</div>
  <p class="readout" role="status"></p>
  <dl>${["Cross-region wait per write", "Acknowledged writes missing", "Peak load the survivors carry", "Conflicting writes"].map(name => `<div><dt>${name}</dt><dd></dd></div>`).join("")}</dl>`;

function model(mode: string, user: Region, down: Set<string>) {
  const up = REGIONS.filter(r => !down.has(r));
  const entry = NEAREST[user].find(r => up.includes(r));
  const stranded = `${RATE * LAG * down.size}`;
  const share = Math.min(100, 50 * up.length);
  const roles: Record<string, Role> = {};
  if (mode === "standby") {
    const primary = ["A", "B"].find(r => up.includes(r));
    roles.A = ["primary", "serves 100%"];
    roles.B = ["warm standby", "can serve 20%"];
    roles.C = ["holds backups", "serves nothing"];
    if (primary === "B") roles.B = ["promoted to primary", "serves 20%"];
    const lost = down.has("A")
      ? primary
        ? `${RATE * 3 * LAG}: A had not shipped its last ${LAG} s`
        : "every write since the last backup"
      : "0";
    return {
      writer: primary,
      wait: primary ? rtt(user, primary) : null,
      lost,
      capacity: primary === "A" ? 100 : primary === "B" ? 20 : 0,
      conflict: "none: one primary writes",
      roles,
    };
  }
  if (mode === "quorum") {
    const leader = up.length >= 2 ? up[0] : undefined;
    for (const r of up)
      roles[r] = [
        r === leader ? "leader" : leader ? "voter" : "voter, no majority",
        "serves 50%",
      ];
    const near = leader
      ? Math.min(...up.filter(r => r !== leader).map(r => rtt(leader, r)))
      : 0;
    return {
      writer: leader,
      wait: leader ? rtt(user, leader) + near : null,
      lost: "0: a majority stored each one",
      capacity: leader ? share : 0,
      conflict: "none: one leader orders writes",
      roles,
    };
  }
  for (const r of up) {
    const extra = mode === "home" && r === entry && r !== user;
    roles[r] = [
      mode === "active"
        ? "accepts any write"
        : extra
          ? `home of ${r}'s and ${user}'s users`
          : `home of ${r}'s users`,
      "serves 50%",
    ];
  }
  return {
    writer: entry,
    wait: entry ? rtt(user, entry) : null,
    lost: down.size ? `${stranded}, until the region returns` : "0",
    capacity: share,
    conflict:
      mode === "active"
        ? "possible: two regions can change one record"
        : "none: each record has one home",
    roles,
  };
}

class RegionFailure extends HTMLElement {
  declare mode: HTMLSelectElement;
  declare user: HTMLSelectElement;
  declare buttons: HTMLButtonElement[];
  declare boxes: HTMLElement[];
  declare readout: HTMLElement;
  declare facts: HTMLElement[];
  /** The failed regions. */
  declare down: Set<string>;
  declare initial: [mode: string, user: string];

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.mode = root.querySelector<HTMLSelectElement>(".mode")!;
    this.user = root.querySelector<HTMLSelectElement>(".user")!;
    this.buttons = [
      ...root.querySelectorAll<HTMLButtonElement>("button[data-region]"),
    ];
    this.boxes = [...root.querySelectorAll<HTMLElement>(".region")];
    this.readout = root.querySelector<HTMLElement>(".readout")!;
    this.facts = [...root.querySelectorAll("dd")];
    this.down = new Set();
    const mode = this.getAttribute("mode");
    const user = this.getAttribute("user");
    this.initial = [
      MODES.some(([id]) => id === mode) ? mode! : "standby",
      REGIONS.includes(user!) ? user! : "C",
    ];
    this.reset("Fail a region and watch the numbers.");

    this.mode.addEventListener("change", () =>
      this.render(`Mode: ${this.mode.selectedOptions[0].text}.`),
    );
    this.user.addEventListener("change", () =>
      this.render(`The user is now near region ${this.user.value}.`),
    );
    for (const button of this.buttons)
      button.addEventListener("click", () => {
        const region = button.dataset.region!;
        const failed = !this.down.delete(region);
        if (failed) this.down.add(region);
        this.render(`Region ${region} ${failed ? "failed" : "is back"}.`);
      });
    root.querySelector(".reset")!.addEventListener("click", () => {
      this.reset("Back to the starting settings.");
    });
  }

  reset(lead: string) {
    [this.mode.value, this.user.value] = this.initial;
    this.down.clear();
    this.render(lead);
  }

  render(lead: string) {
    const user = this.user.value as Region;
    const state = model(this.mode.value, user, this.down);
    this.boxes.forEach((box, i) => {
      const region = REGIONS[i];
      const failed = this.down.has(region);
      box.classList.toggle("region--down", failed);
      box.classList.toggle("region--writer", region === state.writer);
      const [role, load] = failed
        ? ["FAILED", "serves nothing"]
        : state.roles[region];
      box.querySelector(".role")!.textContent = role;
      box.querySelector(".load")!.textContent = load;
      box.querySelector(".here")!.textContent = [
        region === user ? "● user here" : "",
        region === state.writer ? "→ takes the write" : "",
      ]
        .filter(Boolean)
        .join(" ");
      this.buttons[i].setAttribute("aria-pressed", String(failed));
    });
    const refused = state.wait === null;
    [
      refused ? "write refused" : `${state.wait} ms`,
      state.lost,
      `${state.capacity}%`,
      state.conflict,
    ].forEach((text, i) => (this.facts[i].textContent = text));
    this.readout.textContent = refused
      ? `${lead} No region can safely take the write, so it is refused.`
      : `${lead} A write from near ${user} goes to region ${state.writer} and waits ${state.wait} ms on other regions.`;
  }
}

customElements.define("gr-region-failure", RegionFailure);
