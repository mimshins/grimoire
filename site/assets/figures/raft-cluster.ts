/**
 * <gr-raft-cluster> — five Raft nodes drawn as five log rows. The reader picks
 * a node, then proposes a write to it, fires its election timeout, crashes or
 * restarts it, or cuts it off, and sees every node's role, term, and log.
 * Meaning is in text and border shape first: a committed entry has a solid
 * border, an uncommitted one a dashed border; color only reinforces it.
 *
 * The model is deterministic and runs every action to completion: messages are
 * instant, a leader repairs a follower's log in one step, and nothing times out
 * by itself. Authoring contract: docs/figures.md. The controls sit in one bar
 * at the top and every changing part has a reserved size.
 */
const SIZE = 5;
const SLOTS = 8;
const MAJORITY = 3;
const START = { up: true, cut: false, term: 1, vote: "S1", commit: 2 };

type Server = {
  up: boolean;
  cut: boolean;
  term: number;
  /** Name of the node it voted for in this term. */
  vote: string | null;
  commit: number;
  name: string;
  role: "leader" | "follower" | "candidate";
  /** The term of each entry. */
  log: number[];
};
type Action = "write" | "timeout" | "power" | "link" | "reset";

const lastTerm = (node: Server) => node.log.at(-1) ?? 0;
const upToDate = (a: Server, b: Server) =>
  lastTerm(a) > lastTerm(b) ||
  (lastTerm(a) === lastTerm(b) && a.log.length >= b.log.length);
const linked = (a: Server, b: Server) =>
  a !== b && a.up && b.up && !a.cut && !b.cut;
const reach = (nodes: Server[], node: Server) =>
  nodes.filter(other => linked(node, other));
const list = (nodes: Server[]) => nodes.map(node => node.name).join(", ");
const repeat = (count: number, cell: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => cell(i)).join("");

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  .pick { display: inline-flex; gap: 0.75rem; }
  label { display: inline-flex; gap: 0.3rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); margin: 0; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  [data-action="power"] { min-width: 5.5rem; }
  [data-action="link"] { min-width: 7rem; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.3rem; font-variant-numeric: tabular-nums; }
  li { display: grid; grid-template-columns: 1ch 2ch 9ch 4ch 3ch minmax(0, 1fr); gap: 1ch; align-items: center; }
  .log { display: grid; grid-template-columns: repeat(${SLOTS}, minmax(0, 2rem)); gap: 3px; text-align: center; }
  .head { color: var(--muted); }
  .slot { box-sizing: border-box; height: 1.7rem; display: grid; place-items: center; border: 1px solid var(--border); color: var(--text); }
  .committed { border: 2px solid var(--series-1); background: var(--surface-2); }
  .pending { border: 2px dashed var(--series-2); }
  .mark { visibility: hidden; color: var(--text); }
  .picked .mark { visibility: visible; }
  .picked .name, .leader .role { color: var(--text); font-weight: 700; }
  .down { color: var(--muted); }
  .down .log { opacity: 0.45; }
  .summary { margin: 0.9rem 0 0.4rem; min-height: 1.5em; color: var(--muted); }
  .readout { margin: 0; min-height: 4.5em; color: var(--text); }
  @media (max-width: 34rem) { .summary { min-height: 3em; } .readout { min-height: 9em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <span class="pick" role="radiogroup" aria-label="Node to act on">${repeat(SIZE, i => `<label><input type="radio" name="node" value="${i}"> S${i + 1}</label>`)}</span>
    <button type="button" data-action="write">write</button>
    <button type="button" data-action="timeout">time out</button>
    <button type="button" data-action="power">crash</button>
    <button type="button" data-action="link">cut off</button>
    <button type="button" data-action="reset">reset</button>
  </div>
  <ol aria-label="Cluster state, one row per node">
    <li class="head"><span></span><span></span><span>role</span><span>term</span><span></span><span class="log">${repeat(SLOTS, i => `<span>${i + 1}</span>`)}</span></li>
    ${repeat(SIZE, i => `<li><span class="mark">▸</span><span class="name">S${i + 1}</span><span class="role"></span><span></span><span></span><span class="log">${repeat(SLOTS, () => "<span></span>")}</span></li>`)}
  </ol>
  <p class="summary"></p>
  <p class="readout" role="status"></p>`;

class RaftCluster extends HTMLElement {
  declare parts: {
    radios: HTMLInputElement[];
    buttons: Record<string, HTMLButtonElement>;
    rows: HTMLElement[];
    summary: HTMLElement;
    readout: HTMLElement;
  };
  declare nodes: Server[];
  /** Index of the node the buttons act on. */
  declare pick: number;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const all = <T extends Element = HTMLElement>(selector: string) => [
      ...root.querySelectorAll<T>(selector),
    ];
    this.parts = {
      radios: all<HTMLInputElement>("input"),
      buttons: Object.fromEntries(
        all<HTMLButtonElement>("button").map(b => [b.dataset.action, b]),
      ),
      rows: all("li:not(.head)"),
      summary: root.querySelector<HTMLElement>(".summary")!,
      readout: root.querySelector<HTMLElement>(".readout")!,
    };
    this.message = this.reset();
    this.render();

    root.addEventListener("change", event => {
      this.pick = Number((event.target as HTMLInputElement).value);
      this.render();
    });
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      this.message = this[button.dataset.action as Action](
        this.nodes[this.pick],
      );
      this.render();
    });
  }

  reset() {
    this.nodes = Array.from({ length: SIZE }, (_, i): Server => ({
      ...START,
      name: `S${i + 1}`,
      role: i ? "follower" : "leader",
      log: [1, 1],
    }));
    this.pick = 0;
    return "S1 leads term 1 and two entries are committed on every node. Pick a node, then act on it.";
  }

  sync(leader: Server) {
    const peers = reach(this.nodes, leader);
    const newer = peers.find(peer => peer.term > leader.term);
    if (newer) {
      Object.assign(leader, { term: newer.term, role: "follower", vote: null });
      const text = `${newer.name} answered with term ${newer.term}, so ${leader.name} stepped down. There is no leader: time a node out.`;
      return { text };
    }
    const before = leader.commit;
    const holders = peers.length + 1;
    const ownTerm = lastTerm(leader) === leader.term;
    if (holders >= MAJORITY && ownTerm) leader.commit = leader.log.length;
    for (const peer of peers) {
      if (peer.term < leader.term) peer.vote = null;
      Object.assign(peer, { term: leader.term, role: "follower" });
      const agrees = leader.log.every((term, i) => peer.log[i] === term);
      if (!agrees) peer.log = [...leader.log];
      peer.commit = Math.max(peer.commit, leader.commit);
    }
    return { peers, holders, committed: leader.commit > before };
  }

  settle(node: Server) {
    if (!node.up || node.cut) return "";
    const leader = this.nodes
      .filter(other => other.up && !other.cut && other.role === "leader")
      .toSorted((a, b) => b.term - a.term)[0];
    if (!leader) return " No leader is reachable: time a node out.";
    const { text, committed } = this.sync(leader);
    if (text) return ` ${text}`;
    const gain = committed ? ", and its newest entry now commits" : "";
    return ` ${leader.name}, leader of term ${leader.term}, brought every log it can reach in line with its own${gain}.`;
  }

  write(node: Server) {
    node.log.push(node.term);
    const { text, peers, holders, committed } = this.sync(node);
    if (text) return text;
    const start = `${node.name} appended entry ${node.log.length} in term ${node.term}`;
    return committed
      ? `${start} and ${list(peers!)} stored it. It is on ${holders} of ${SIZE} nodes, a majority, so it is committed, along with every entry before it.`
      : `${start}, but it is on only ${holders} of ${SIZE} nodes. It needs ${MAJORITY} to commit, so it stays uncommitted and a later leader may overwrite it.`;
  }

  timeout(node: Server) {
    Object.assign(node, { term: node.term + 1, role: "candidate" });
    node.vote = node.name;
    const peers = reach(this.nodes, node);
    const start = `${node.name} timed out and asked for votes in term ${node.term}`;
    const ahead = peers.find(peer => peer.term > node.term);
    if (ahead) {
      Object.assign(node, { term: ahead.term, role: "follower", vote: null });
      return `${start}, but ${ahead.name} is already in term ${ahead.term}. ${node.name} adopted that term and is a follower again: time it out once more.`;
    }
    const granted = peers.filter(peer => {
      if (peer.term < node.term) {
        Object.assign(peer, { term: node.term, role: "follower", vote: null });
      }
      if (peer.vote !== null || !upToDate(node, peer)) return false;
      peer.vote = node.name;
      return true;
    });
    const votes = granted.length + 1;
    if (votes >= MAJORITY) {
      node.role = "leader";
      this.sync(node);
      const old = node.log.length > node.commit;
      return `${start}. ${votes} of ${SIZE} nodes voted for it, so it leads term ${node.term}.${old ? ` Its entries from older terms stay uncommitted until a write from term ${node.term} commits.` : ""}`;
    }
    const behind = peers.filter(peer => !upToDate(node, peer));
    const why = node.cut
      ? "It is cut off, so no one heard it."
      : behind.length
        ? `${list(behind)} refused: their logs are more up to date.`
        : "Too few nodes are reachable and free to vote.";
    return `${start}. It has ${votes} of the ${MAJORITY} votes it needs. ${why} It stays a candidate.`;
  }

  power(node: Server) {
    node.up = !node.up;
    if (node.up) {
      node.role = "follower";
      return `${node.name} restarted as a follower with the term and log it kept on disk.${this.settle(node)}`;
    }
    const alive = this.nodes.filter(other => other.up && !other.cut).length;
    return `${node.name} crashed. Its term and log stay on disk. ${alive} of ${SIZE} nodes can still reach each other${alive < MAJORITY ? ", no majority: no election can be won and nothing can commit" : ""}.`;
  }

  link(node: Server) {
    node.cut = !node.cut;
    if (!node.cut) return `${node.name} is reconnected.${this.settle(node)}`;
    const stale = node.up && node.role === "leader";
    return `${node.name} is cut off from every other node.${stale ? ` It still believes it leads term ${node.term}.` : ""}`;
  }

  render() {
    const { radios, buttons, rows, summary, readout } = this.parts;
    this.nodes.forEach((node, i) => {
      const role = node.up ? node.role : "down";
      const [, , roleCell, term, net, log] = rows[i].children;
      radios[i].checked = i === this.pick;
      rows[i].className = `${role}${i === this.pick ? " picked" : ""}`;
      roleCell!.textContent = role;
      (term as { textContent: string | number | null }).textContent = node.term;
      net!.textContent = node.cut ? "cut" : "";
      [...log!.children].forEach((slot, j) => {
        const state = j < node.commit ? "committed" : "pending";
        (slot as { textContent: string | number | null }).textContent =
          node.log[j] ?? "";
        slot.className = `slot ${j < node.log.length ? state : ""}`;
      });
    });
    const leader = this.nodes
      .filter(node => node.up && node.role === "leader")
      .toSorted((a, b) => b.term - a.term)[0];
    const commit = Math.max(...this.nodes.map(node => node.commit));
    summary.textContent = `${leader ? `leader ${leader.name} (term ${leader.term})` : "no leader"} · commit index ${commit}`;
    readout.textContent = this.message;
    const picked = this.nodes[this.pick];
    const leads = picked.up && picked.role === "leader";
    const full = picked.log.length >= SLOTS;
    buttons.write.setAttribute("aria-disabled", String(!leads || full));
    buttons.timeout.setAttribute("aria-disabled", String(!picked.up || leads));
    buttons.power.textContent = picked.up ? "crash" : "restart";
    buttons.link.textContent = picked.cut ? "reconnect" : "cut off";
  }
}

customElements.define("gr-raft-cluster", RaftCluster);
