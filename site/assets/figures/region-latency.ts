/**
 * <gr-region-latency> — three regions, one replica each, with fixed round-trip
 * times. The reader places the leader and cuts one region off, and reads what a
 * linearizable operation and a local read cost from each region. Latencies and
 * refusals are text in a table; dashed lines and outlines only reinforce them.
 *
 * Attributes: `leader` (a region name), `cut` (a region name, or `none`).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and the table always has one row per region, so the
 * figure never shifts.
 *
 * The arithmetic mirrors scripts/experiments/cap-and-consistency.ts: a
 * linearizable operation costs the local hop, the round trip to the leader, and
 * the leader's round trip to its nearest reachable follower.
 */
type Region = "Europe" | "US East" | "Asia";

const REGIONS: Region[] = ["Europe", "US East", "Asia"];
const LOCAL = 2;
const RTT: Record<string, number> = {
  "Europe|US East": 90,
  "Asia|Europe": 160,
  "Asia|US East": 220,
};
const AT: Record<Region, [number, number]> = {
  Europe: [112, 30],
  "US East": [40, 146],
  Asia: [184, 146],
};
const LABEL_AT: Record<string, [number, number]> = {
  "Europe|US East": [52, 84],
  "Asia|Europe": [172, 84],
  "Asia|US East": [112, 162],
};

const pairKey = (a: Region, b: Region) => [a, b].toSorted().join("|");
const rtt = (a: Region, b: Region) => (a === b ? 0 : RTT[pairKey(a, b)]);
const actingLeader = (leader: Region, cut: Region | null) =>
  leader === cut ? REGIONS.find(region => region !== cut)! : leader;
const followersOf = (leader: Region, cut: Region | null) =>
  REGIONS.filter(region => region !== leader && region !== cut).toSorted(
    (a, b) => rtt(leader, a) - rtt(leader, b),
  );

function linearizable(client: Region, leader: Region, cut: Region | null) {
  if (client === cut) return null;
  const acting = actingLeader(leader, cut);
  return LOCAL + rtt(client, acting) + rtt(acting, followersOf(acting, cut)[0]);
}

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; container-type: inline-size; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .group { display: inline-flex; flex-wrap: wrap; gap: 0.4rem 0.75rem; align-items: center; }
  .tag { color: var(--muted); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); margin: 0; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: minmax(0, 15rem) minmax(0, 1fr); gap: 1.5rem; align-items: center; }
  svg { display: block; width: 100%; height: auto; overflow: visible; }
  .path { stroke: var(--text-2); stroke-width: 1.5; }
  .path--cut { stroke: var(--critical); stroke-dasharray: 3 5; }
  .region { fill: var(--surface); stroke: var(--border-strong); stroke-width: 1; shape-rendering: crispEdges; }
  .region--leader { stroke: var(--accent); stroke-width: 3; }
  .region--cut { stroke: var(--critical); stroke-dasharray: 4 3; }
  text { fill: var(--text); font: 600 10px var(--font-mono); text-anchor: middle; dominant-baseline: central; }
  .note { fill: var(--text-2); font-weight: 400; }
  .ms { fill: var(--text-2); font-weight: 400; paint-order: stroke; stroke: var(--surface); stroke-width: 4; }
  .readout { margin: 0 0 0.9rem; min-height: 10.5em; color: var(--text); }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.3rem 0.4rem 0.3rem 0; text-align: left; font-weight: 400; border-bottom: 1px solid var(--border); white-space: nowrap; }
  thead th { color: var(--muted); }
  tbody th { color: var(--text); font-weight: 600; }
  td span { display: inline-block; padding: 0 0.25rem; border: 1px solid transparent; }
  td .changed { border-color: var(--text); color: var(--text); }
  @container (max-width: 36rem) { .stage { grid-template-columns: minmax(0, 1fr); } svg { max-width: 15rem; margin-inline: auto; } .readout { min-height: 7.5em; } }
  @container (max-width: 26rem) { .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } }
`);

const radios = (name: string, values: string[]) =>
  values
    .map(
      value =>
        `<label><input type="radio" name="${name}" value="${value}"> ${value}</label>`,
    )
    .join("");

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <span class="group" role="radiogroup" aria-label="Region that holds the leader"><span class="tag">leader in</span>${radios("leader", REGIONS)}</span>
    <span class="group" role="radiogroup" aria-label="Region cut off from the other two"><span class="tag">cut off</span>${radios("cut", ["none", ...REGIONS])}</span>
  </div>
  <div class="stage">
    <svg viewBox="0 0 224 184" role="img"></svg>
    <div>
      <p class="readout" role="status"></p>
      <table>
        <thead><tr><th scope="col">client in</th><th scope="col">linearizable</th><th scope="col">local read</th></tr></thead>
        <tbody>${REGIONS.map(region => `<tr><th scope="row">${region}</th><td><span></span></td><td><span></span></td></tr>`).join("")}</tbody>
      </table>
    </div>
  </div>`;

class RegionLatency extends HTMLElement {
  declare parts: {
    inputs: HTMLInputElement[];
    svg: SVGSVGElement;
    readout: HTMLElement;
    rows: HTMLSpanElement[][];
  };
  declare leader: Region;
  /** The region the partition cuts off, if any. */
  declare cut: Region | null;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.parts = {
      inputs: [...root.querySelectorAll("input")],
      svg: root.querySelector("svg")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
      rows: [...root.querySelectorAll("tbody tr")].map(row => [
        ...row.querySelectorAll("span"),
      ]),
    };
    const known = <T extends Region | null>(
      value: string | null,
      fallback: T,
    ) => (REGIONS.includes(value as Region) ? (value as Region) : fallback);
    this.leader = known(this.getAttribute("leader"), "Europe");
    this.cut = known(this.getAttribute("cut"), null);
    this.render();

    root.addEventListener("change", event => {
      const { name, value } = event.target as HTMLInputElement;
      if (name === "leader") this.leader = value as Region;
      else this.cut = known(value, null);
      this.render();
    });
  }

  describe(times: (number | null)[]) {
    const { leader, cut } = this;
    const acting = actingLeader(leader, cut);
    const [nearest] = followersOf(acting, cut);
    if (!cut) {
      const worst = Math.max(...(times as number[]));
      return `Leader in ${leader}, no partition. A linearizable operation goes to the leader and waits for its nearest follower, ${nearest}: ${times[REGIONS.indexOf(leader)]} ms from ${leader}, up to ${worst} ms from ${REGIONS[times.indexOf(worst)]}. A local read takes ${LOCAL} ms anywhere.`;
    }
    if (cut === leader) {
      return `${cut} held the leader and is cut off, so it is refused. ${acting} and ${nearest} still form a majority and elect a new leader, ${acting} here; nothing linearizable is served until they do. Its only follower is ${rtt(acting, nearest)} ms away.`;
    }
    const slower = followersOf(leader, null)[0] === cut;
    return `${cut} is cut off and cannot reach a majority: its linearizable operations are refused, and its local reads answer from data frozen at the cut. ${slower ? `The leader now waits for ${nearest} instead, so ${leader} and ${nearest} are slower too` : `The leader was already waiting for ${nearest}, so ${leader} and ${nearest} are no slower`}.`;
  }

  render() {
    const { leader, cut } = this;
    const acting = actingLeader(leader, cut);
    const times = REGIONS.map(client => linearizable(client, leader, cut));
    const paths = Object.keys(RTT)
      .map(key => {
        const [a, b] = key.split("|") as [Region, Region];
        const broken = a === cut || b === cut ? " path--cut" : "";
        const [x, y] = LABEL_AT[key];
        return `<line class="path${broken}" x1="${AT[a][0]}" y1="${AT[a][1]}" x2="${AT[b][0]}" y2="${AT[b][1]}"/><text class="ms" x="${x}" y="${y}">${RTT[key]} ms</text>`;
      })
      .join("");
    const regions = REGIONS.map(region => {
      const [x, y] = AT[region];
      const kind =
        region === cut
          ? " region--cut"
          : region === acting
            ? " region--leader"
            : "";
      const note =
        region === cut ? "cut off" : region === acting ? "leader" : "follower";
      return `<rect class="region${kind}" x="${x - 30}" y="${y - 12}" width="60" height="24"/><text x="${x}" y="${y}">${region}</text><text class="note" x="${x}" y="${y < 92 ? y - 22 : y + 22}">${note}</text>`;
    }).join("");

    const { inputs, svg, readout, rows } = this.parts;
    for (const input of inputs) {
      input.checked =
        input.value === (input.name === "leader" ? leader : (cut ?? "none"));
    }
    svg.setAttribute(
      "aria-label",
      `Three regions: Europe, US East, and Asia. The leader is in ${acting}; ${cut ? `${cut} is cut off` : "no region is cut off"}.`,
    );
    svg.innerHTML = paths + regions;
    readout.textContent = this.describe(times);
    rows.forEach(([strong, local], index) => {
      const region = REGIONS[index];
      const value = times[index];
      strong.textContent = value === null ? "refused" : `${value} ms`;
      strong.classList.toggle(
        "changed",
        value !== linearizable(region, leader, null),
      );
      local.textContent = region === cut ? `${LOCAL} ms, stale` : `${LOCAL} ms`;
      local.classList.toggle("changed", region === cut);
    });
  }
}

customElements.define("gr-region-latency", RegionLatency);
