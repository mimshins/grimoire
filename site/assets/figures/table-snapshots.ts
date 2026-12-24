/**
 * <gr-table-snapshots> — a toy table of immutable data files and the snapshots
 * that list them. Append, delete one person's rows, compact, read an older
 * version, and expire the oldest version to see which files are freed. Filled
 * or empty text marks carry the meaning, and the readout states every result.
 *
 * Authoring contract for interactive figures: docs/figures.md. The table has a
 * row for every possible file and a column for every possible version, so the
 * figure never changes size.
 */
type DataFile = { id: number; rows: number; ana: number };
type Snapshot = { version: number; files: number[] };
type Action = "append" | "delete" | "compact" | "expire";

const MAX_FILES = 8;
const MAX_VERSIONS = 6;

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.6rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.6rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  select { width: 6rem; }
  .readout { margin: 0 0 0.9rem; min-height: 10.5em; color: var(--text); }
  table { width: 100%; max-width: 34rem; table-layout: fixed; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.15rem 0; height: 1.5rem; text-align: center; font-weight: 400; white-space: nowrap; border: 1px solid var(--border); }
  th:first-child { width: 37%; text-align: left; padding-left: 0.3rem; }
  thead th { color: var(--text); font-weight: 600; }
  .read { border-left: 2px solid var(--accent); border-right: 2px solid var(--accent); background: var(--surface-2); color: var(--text); }
  thead .read { border-top: 2px solid var(--accent); }
  tbody td { color: var(--text); }
  @media (max-width: 34rem) { :host { font-size: 0.6875rem; } th:first-child { width: 43%; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="append">append</button>
    <button type="button" data-action="delete">delete Ana</button>
    <button type="button" data-action="compact">compact</button>
    <button type="button" data-action="expire">expire oldest</button>
    <label>read <select></select></label>
  </div>
  <p class="readout" role="status"></p>
  <table aria-label="Which data files each version lists">
    <thead></thead>
    <tbody></tbody>
  </table>`;

const names = (ids: number[]) =>
  ids.length ? ids.map(id => `f${id}`).join(", ") : "no file";

class TableSnapshots extends HTMLElement {
  /** Data files that exist in storage, oldest first. */
  declare files: DataFile[];
  /** Retained snapshots, oldest first. The last one is current. */
  declare snapshots: Snapshot[];
  declare nextFile: number;
  declare reading: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.files = [
      { id: 1, rows: 3, ana: 1 },
      { id: 2, rows: 2, ana: 1 },
    ];
    this.snapshots = [
      { version: 1, files: [1] },
      { version: 2, files: [1, 2] },
    ];
    this.nextFile = 3;
    this.reading = 2;
    this.message = "Version 2 is current.";
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.act(button.dataset.action as Action);
    });
    root.addEventListener("change", event => {
      this.reading = Number((event.target as HTMLSelectElement).value);
      this.message = "Old versions read the files they list, and nothing else.";
      this.render();
    });
  }

  file(id: number) {
    return this.files.find(file => file.id === id)!;
  }

  current() {
    return this.snapshots.at(-1)!;
  }

  can(action: Action) {
    if (action === "expire") return this.snapshots.length > 1;
    if (this.snapshots.length >= MAX_VERSIONS) return false;
    const live = this.current().files.map(id => this.file(id));
    const room = MAX_FILES - this.files.length;
    // The last slot stays free for compaction, or a full table could never move.
    if (action === "append") return room >= 2;
    if (action === "compact") return live.length > 1 && room >= 1;
    const touched = live.filter(file => file.ana > 0).length;
    return touched > 0 && room >= touched;
  }

  write(rows: number, ana: number) {
    const id = this.nextFile++;
    this.files.push({ id, rows, ana });
    return id;
  }

  act(action: Action) {
    if (action === "expire") {
      const [old, ...kept] = this.snapshots;
      const listed = new Set(kept.flatMap(snapshot => snapshot.files));
      const freed = old.files.filter(id => !listed.has(id));
      this.snapshots = kept;
      this.files = this.files.filter(file => !freed.includes(file.id));
      this.message = `Expired v${old.version}. Freed ${names(freed)}.`;
    } else {
      const before = this.current();
      const version = before.version + 1;
      let files: number[];
      if (action === "append") {
        const id = this.write(2, 0);
        files = [...before.files, id];
        this.message = `v${version} adds f${id} and keeps every other file.`;
      } else if (action === "delete") {
        const old = before.files.filter(id => this.file(id).ana > 0);
        const rewritten = old.map(id =>
          this.write(this.file(id).rows - this.file(id).ana, 0),
        );
        files = [...before.files.filter(id => !old.includes(id)), ...rewritten];
        this.message = `v${version} rewrites ${names(old)} without Ana, as ${names(rewritten)}.`;
      } else {
        const sum = (key: "rows" | "ana") =>
          before.files.reduce((total, id) => total + this.file(id)[key], 0);
        const id = this.write(sum("rows"), sum("ana"));
        files = [id];
        this.message = `v${version} holds the same rows in one file, f${id}.`;
      }
      this.snapshots.push({ version, files });
    }
    this.reading = this.current().version;
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const read = this.snapshots.find(s => s.version === this.reading)!;
    const sum = (key: "rows" | "ana") =>
      read.files.reduce((total, id) => total + this.file(id)[key], 0);
    const holding = this.files.filter(file => file.ana > 0).map(f => f.id);
    const full = !this.can("append");

    root.querySelector(".readout")!.textContent = [
      this.message,
      `Reading v${read.version} returns ${sum("rows")} rows, ${sum("ana")} of them Ana's, from ${names(read.files)}.`,
      holding.length
        ? `Storage still holds Ana's rows in ${names(holding)}.`
        : "No stored file holds Ana's rows now.",
      full ? "No room to append, so compact or expire a version." : "",
    ].join(" ");

    const columns = Array.from(
      { length: MAX_VERSIONS },
      (_, i) => this.snapshots[i],
    );
    const mark = (snapshot: Snapshot | undefined) =>
      snapshot?.version === read.version ? ' class="read"' : "";
    root.querySelector("thead")!.innerHTML =
      `<tr><th scope="col">file in storage</th>${columns
        .map(
          s =>
            `<th scope="col"${mark(s)}>${s ? `v${s.version}` : "&nbsp;"}</th>`,
        )
        .join("")}</tr>`;
    root.querySelector("tbody")!.innerHTML = Array.from(
      { length: MAX_FILES },
      (_, row) => {
        const file = this.files[row];
        const label = file
          ? `f${file.id}: ${file.rows} rows${file.ana ? `, ${file.ana} Ana` : ""}`
          : "empty";
        const cells = columns
          .map(s => {
            const listed = file && s?.files.includes(file.id);
            const text = listed
              ? '<span aria-label="listed">■</span>'
              : s && file
                ? '<span aria-label="not listed">·</span>'
                : "";
            return `<td${mark(s)}>${text}</td>`;
          })
          .join("");
        return `<tr><th scope="row">${label}</th>${cells}</tr>`;
      },
    ).join("");

    root.querySelector("select")!.innerHTML = this.snapshots
      .map(
        s =>
          `<option value="${s.version}"${s.version === read.version ? " selected" : ""}>v${s.version}</option>`,
      )
      .join("");
    for (const button of root.querySelectorAll("button")) {
      button.setAttribute(
        "aria-disabled",
        String(!this.can(button.dataset.action as Action)),
      );
    }
  }
}

customElements.define("gr-table-snapshots", TableSnapshots);
