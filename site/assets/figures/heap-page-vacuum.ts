/**
 * <gr-heap-page-vacuum> — one heap page of a four-row table, as twelve tuple
 * slots. An update or delete stamps xmax on the current version and overwrites
 * nothing; vacuum frees the versions whose xmax is older than the open
 * snapshot and keeps the rest. Each slot states its row, xmin, xmax, and status
 * in text; border style only reinforces the status.
 *
 * The model: every action is its own committed transaction, IDs count up from
 * 100, and there is one page, no index, and no in-page pruning. Authoring
 * contract: docs/figures.md. The controls sit in a bar at the top, and all
 * twelve slots are always drawn, so the figure never shifts.
 */
const ROWS = ["A", "B", "C", "D"];
const SLOTS = 12;
const FIRST_XID = 100;

type Tuple = {
  row: string;
  version: number;
  xmin: number;
  xmax: number | null;
};
type State = {
  /** The page's slots; `null` is a free one. */
  slots: (Tuple | null)[];
  next: number;
  /** The xid the open snapshot began at. */
  snapshot: number | null;
  message: string;
};
type Action = "update" | "delete" | "snapshot" | "vacuum" | "reset";

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

function initial(): State {
  const slots = Array.from({ length: SLOTS }, (_, i) =>
    i < ROWS.length
      ? { row: ROWS[i], version: 1, xmin: FIRST_XID + i, xmax: null }
      : null,
  );
  return {
    slots,
    next: FIRST_XID + ROWS.length,
    snapshot: null,
    message: "Four rows, one version each. Update one to see where it goes.",
  };
}

function statusOf(tuple: Tuple | null, snapshot: number | null) {
  if (!tuple) return "free";
  if (tuple.xmax === null) return "live";
  return snapshot !== null && tuple.xmax >= snapshot ? "held" : "dead";
}

const seenBy = (tuple: Tuple, snapshot: number | null) =>
  snapshot !== null &&
  tuple.xmin < snapshot &&
  (tuple.xmax === null || tuple.xmax >= snapshot);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button, select { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  select { padding-inline: 0.4rem; }
  option { font-family: var(--font-mono); }
  button:hover:not([aria-disabled="true"]), select:hover { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .snap { min-width: 16ch; text-align: left; }
  .page { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; font-size: 0.6875rem; line-height: 1.45; font-variant-numeric: tabular-nums; }
  .slot { box-sizing: border-box; display: grid; grid-template-rows: repeat(5, 1.45em); padding: 0.3em 0.45em; border: 2px dashed var(--border); color: var(--muted); overflow: hidden; white-space: nowrap; }
  .top { display: flex; justify-content: space-between; gap: 0.3em; }
  .slot b { font-weight: 600; }
  .key { flex: none; box-sizing: border-box; width: 10px; height: 10px; border: 2px dashed var(--border); }
  .slot--live, .key--live { border: 2px solid var(--text-2); }
  .slot--live, .slot--held { color: var(--text); }
  .slot--dead, .key--dead { border: 2px dashed var(--border-strong); }
  .slot--held, .key--held { border: 2px solid var(--attention); }
  .notes { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 1.5rem; margin-top: 1rem; }
  .readout { margin: 0; min-height: 9em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; align-content: start; width: 32ch; font-variant-numeric: tabular-nums; }
  li { display: flex; gap: 0.5rem; align-items: center; }
  .xids { margin-top: 0.4rem; color: var(--muted); white-space: nowrap; }
  @container (max-width: 34rem) { .notes { grid-template-columns: minmax(0, 1fr); gap: 0.75rem; } ul { order: -1; width: auto; } }
  @media print { .controls { display: none; } }
`);

const SLOT = `<div class="slot"><span class="top"><span class="no"></span><span class="seen"></span></span><b></b><span class="xmin"></span><span class="xmax"></span><span class="state"></span></div>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>row <select aria-label="Row to change">${ROWS.map(row => `<option>${row}</option>`).join("")}</select></label>
    <button type="button" data-action="update">update</button>
    <button type="button" data-action="delete">delete</button>
    <button type="button" class="snap" data-action="snapshot"></button>
    <button type="button" data-action="vacuum">run vacuum</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <div class="page" role="group" aria-label="Heap page with twelve tuple slots">${SLOT.repeat(SLOTS)}</div>
  <div class="notes">
    <p class="readout" role="status"></p>
    <ul aria-label="Slots by status">
      <li><span class="key key--live"></span><span data-count="live"></span></li>
      <li><span class="key key--dead"></span><span data-count="dead"></span></li>
      <li><span class="key key--held"></span><span data-count="held"></span></li>
      <li><span class="key"></span><span data-count="free"></span></li>
      <li class="xids"></li>
    </ul>
  </div>`;

class HeapPageVacuum extends HTMLElement {
  declare parts: {
    select: HTMLSelectElement;
    update: HTMLButtonElement;
    remove: HTMLButtonElement;
    snapshot: HTMLButtonElement;
    slots: HTMLElement[];
    readout: HTMLElement;
    xids: HTMLElement;
    counts: Record<string, HTMLElement>;
  };
  declare state: State;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const find = <E extends Element = HTMLElement>(selector: string) =>
      root.querySelector<E>(selector)!;
    this.parts = {
      select: find<HTMLSelectElement>("select"),
      update: find<HTMLButtonElement>('[data-action="update"]'),
      remove: find<HTMLButtonElement>('[data-action="delete"]'),
      snapshot: find<HTMLButtonElement>('[data-action="snapshot"]'),
      slots: [...root.querySelectorAll<HTMLElement>(".slot")],
      readout: find(".readout"),
      xids: find(".xids"),
      counts: Object.fromEntries(
        [...root.querySelectorAll<HTMLElement>("[data-count]")].map(node => [
          node.dataset.count!,
          node,
        ]),
      ),
    };
    this.state = initial();
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this[button.dataset.action as Action]();
      this.render();
    });
    this.parts.select.addEventListener("change", () => {
      const row = this.parts.select.value;
      const at = this.liveSlot(row);
      this.state.message =
        at < 0
          ? `Row ${row} is deleted: it has no live version to update or delete.`
          : `Row ${row} selected: its live version is in slot ${at + 1}.`;
      this.render();
    });
  }

  liveSlot(row: string) {
    return this.state.slots.findIndex(
      tuple => tuple?.row === row && tuple.xmax === null,
    );
  }

  update() {
    const state = this.state;
    const row = this.parts.select.value;
    const old = this.liveSlot(row);
    const free = state.slots.indexOf(null);
    const xid = state.next++;
    const version = state.slots[old]!.version + 1;
    state.slots[old]!.xmax = xid;
    state.slots[free] = { row, version, xmin: xid, xmax: null };
    const full = state.slots.includes(null)
      ? ""
      : " The page is now full: the next new version needs another page, so the table grows.";
    state.message = `Transaction ${xid} updated row ${row}: it wrote version ${version} into slot ${free + 1} and stamped xmax ${xid} on the old version in slot ${old + 1}. Nothing was overwritten.${full}`;
  }

  delete() {
    const state = this.state;
    const row = this.parts.select.value;
    const old = this.liveSlot(row);
    const xid = state.next++;
    state.slots[old]!.xmax = xid;
    state.message = `Transaction ${xid} deleted row ${row}: it only stamped xmax ${xid} on the version in slot ${old + 1}. The bytes stay on the page.`;
  }

  snapshot() {
    const state = this.state;
    const opening = state.snapshot === null;
    state.snapshot = opening ? state.next : null;
    state.message = opening
      ? `A snapshot opened at xid ${state.next}. It sees the versions marked "seen", and it must keep seeing them for as long as it stays open.`
      : "The snapshot closed. No transaction needs the dead versions now, but they stay on the page until vacuum runs.";
  }

  vacuum() {
    const state = this.state;
    const statuses = state.slots.map(tuple => statusOf(tuple, state.snapshot));
    const removed = statuses.filter(status => status === "dead").length;
    const held = statuses.filter(status => status === "held").length;
    state.slots = state.slots.map((tuple, i) =>
      statuses[i] === "dead" ? null : tuple,
    );
    const freed =
      removed > 0
        ? `Vacuum removed ${plural(removed, "dead version")} and their slots are free for reuse; the page is the same size.`
        : "Vacuum removed nothing.";
    const kept =
      held > 0
        ? ` It kept ${plural(held, "dead version")} stamped at or after xid ${state.snapshot}, where the open snapshot began.`
        : removed > 0
          ? ""
          : " There are no dead versions on the page.";
    state.message = freed + kept;
  }

  reset() {
    this.state = initial();
    this.parts.select.value = ROWS[0];
  }

  render() {
    const { slots, snapshot, next, message } = this.state;
    const parts = this.parts;
    const counts = { live: 0, dead: 0, held: 0, free: 0 };
    slots.forEach((tuple, i) => {
      const status = statusOf(tuple, snapshot);
      counts[status]++;
      const cell = parts.slots[i];
      cell.className = `slot slot--${status}`;
      const [top, id, xmin, xmax, state] = cell.children;
      top.children[0].textContent = String(i + 1);
      top.children[1].textContent =
        tuple && seenBy(tuple, snapshot) ? "seen" : "";
      id.textContent = tuple ? `${tuple.row} v${tuple.version}` : "";
      xmin.textContent = tuple ? `xmin ${tuple.xmin}` : "";
      xmax.textContent = tuple ? `xmax ${tuple.xmax ?? "—"}` : "";
      state.textContent = status;
    });
    const row = parts.select.value;
    const hasLive = this.liveSlot(row) >= 0;
    parts.update.setAttribute(
      "aria-disabled",
      String(!hasLive || counts.free === 0),
    );
    parts.remove.setAttribute("aria-disabled", String(!hasLive));
    parts.snapshot.textContent =
      snapshot === null ? "open snapshot" : "close snapshot";
    parts.readout.textContent = message;
    parts.counts.live.textContent = `live: ${counts.live}`;
    parts.counts.dead.textContent = `dead, vacuum can remove: ${counts.dead}`;
    parts.counts.held.textContent = `dead, held by snapshot: ${counts.held}`;
    parts.counts.free.textContent = `free: ${counts.free}`;
    parts.xids.textContent = `next xid ${next} · ${snapshot === null ? "no snapshot" : `snapshot at ${snapshot}`}`;
  }
}

customElements.define("gr-heap-page-vacuum", HeapPageVacuum);
