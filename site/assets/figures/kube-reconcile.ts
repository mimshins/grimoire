/**
 * <gr-kube-reconcile> — a toy cluster of three nodes. Change the replica count
 * or kill a node, then step the control loops one action at a time until the
 * cluster matches the file. With the control plane down, no step does anything.
 *
 * Attributes: `replicas` (initial replica count, 1–12).
 * Authoring contract for interactive figures: docs/figures.md. The controls sit
 * in a bar at the top, and every part that changes with state has a reserved
 * size, so the figure never shifts.
 */
const NODES = ["A", "B", "C"];
const SLOTS = 4;
const MAX_REPLICAS = NODES.length * SLOTS;

type Pod = { id: number; node: string | null; running: boolean };
/** `alive` is the machine itself. `ready` is what the control plane believes. */
type Node = { name: string; alive: boolean; ready: boolean };

const plural = (count: number) => (count === 1 ? "1 pod" : `${count} pods`);

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  [data-kill] { min-width: 10.5ch; }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  input { accent-color: var(--accent); }
  .summary { margin: 0 0 0.75rem; min-height: 3em; color: var(--text); font-variant-numeric: tabular-nums; }
  .nodes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; }
  .box { border: 1px solid var(--border-strong); padding: 0.4rem; }
  .box.down { border-style: dashed; }
  h4 { margin: 0; font: 600 0.75rem var(--font-mono); color: var(--text); }
  .state { margin: 0 0 0.4rem; min-height: 3em; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; }
  li { height: 1.9rem; display: flex; align-items: center; justify-content: center; border: 1px dotted var(--border); white-space: nowrap; overflow: hidden; }
  li.running { border: 1px solid var(--series-1); border-left-width: 6px; color: var(--text); }
  li.starting { border: 1px dashed var(--series-2); color: var(--text); }
  li.pending { border: 1px dashed var(--series-2); color: var(--text); }
  .waiting { margin-top: 0.75rem; }
  .waiting ul { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .readout { margin: 0.75rem 0 0; min-height: 7.5em; color: var(--text); }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-action="step">step ▸</button>
    <button type="button" data-action="less">− replica</button>
    <button type="button" data-action="more">+ replica</button>
    ${NODES.map(name => `<button type="button" data-kill="${name}"></button>`).join("")}
    <label><input type="checkbox"> control plane down</label>
  </div>
  <p class="summary"></p>
  <div class="nodes">
    ${NODES.map(name => `<div class="box" data-node="${name}"><h4>node ${name}</h4><p class="state"></p><ul aria-label="Pods on node ${name}"></ul></div>`).join("")}
  </div>
  <div class="waiting">
    <h4>no node yet</h4>
    <ul aria-label="Pods with no node"></ul>
  </div>
  <p class="readout" role="status"></p>`;

class KubeReconcile extends HTMLElement {
  declare nodes: Node[];
  declare pods: Pod[];
  declare replicas: number;
  declare nextId: number;
  declare down: boolean;
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const asked = Math.round(Number(this.getAttribute("replicas"))) || 6;
    this.replicas = Math.max(1, Math.min(MAX_REPLICAS, asked));
    this.nodes = NODES.map(name => ({ name, alive: true, ready: true }));
    this.pods = Array.from({ length: this.replicas }, (_, i) => ({
      id: i + 1,
      node: NODES[i % NODES.length],
      running: true,
    }));
    this.nextId = this.replicas + 1;
    this.down = false;
    this.message =
      "The cluster matches the file. Kill a node or change the replica count, then press step.";
    this.render();

    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const { action, kill } = button.dataset;
      if (kill) this.toggle(kill);
      else if (action === "step") this.message = this.step();
      else {
        this.replicas += action === "more" ? 1 : -1;
        this.message = `The file now asks for ${this.replicas} replicas. No pod changes until a controller acts.`;
      }
      this.render();
    });
    root.addEventListener("change", event => {
      this.down = (event.target as HTMLInputElement).checked;
      this.message = this.down
        ? "The control plane is down. Pods on live nodes keep running, and nobody can edit the file."
        : "The control plane is back. Its controllers read the state again.";
      this.render();
    });
  }

  toggle(name: string) {
    const node = this.nodes.find(candidate => candidate.name === name)!;
    node.alive = !node.alive;
    // A power cut stops the containers, and a restarted kubelet must ask the API server what to run.
    if (!node.alive) for (const pod of this.on(name)) pod.running = false;
    this.message = node.alive
      ? `Node ${name} is powered on again. Its kubelet must ask the control plane what to run.`
      : `Node ${name} lost power. The control plane has not noticed yet.`;
  }

  /** Run the first control loop that has something to do, once. */
  step(): string {
    if (this.down) {
      return "Nothing happens: no controller or scheduler can act while the control plane is down.";
    }
    const lost = this.nodes.find(node => !node.alive && node.ready);
    if (lost) {
      lost.ready = false;
      return `Node controller: node ${lost.name} has been silent for about 50 seconds, so it is marked not ready. Its pods stay listed.`;
    }
    const back = this.nodes.find(node => node.alive && !node.ready);
    if (back) {
      back.ready = true;
      return `Node controller: node ${back.name} reports again, so it is ready.`;
    }
    const stranded = this.pods.filter(pod =>
      this.nodes.some(node => node.name === pod.node && !node.ready),
    );
    if (stranded.length > 0) {
      this.pods = this.pods.filter(pod => !stranded.includes(pod));
      return `Node controller: the node stayed silent for about five minutes, so it evicts ${plural(stranded.length)}.`;
    }
    const extra = this.pods.length - this.replicas;
    if (extra < 0) {
      for (let i = extra; i < 0; i++) {
        this.pods.push({ id: this.nextId++, node: null, running: false });
      }
      return `Deployment controllers: the file asks for ${this.replicas} and ${this.replicas + extra} exist, so they create ${plural(-extra)} with no node.`;
    }
    if (extra > 0) {
      // Pods without a node go first, then pods not yet running, then the newest.
      const rank = (pod: Pod) => (pod.node === null ? 2 : pod.running ? 0 : 1);
      const doomed = this.pods
        .toSorted((a, b) => rank(b) - rank(a) || b.id - a.id)
        .slice(0, extra);
      this.pods = this.pods.filter(pod => !doomed.includes(pod));
      return `Deployment controllers: ${plural(extra)} more than the file asks for, so they delete ${doomed.map(pod => `p${pod.id}`).join(", ")}.`;
    }
    const placed: string[] = [];
    for (const pod of this.pods.filter(candidate => candidate.node === null)) {
      const [target] = this.nodes
        .filter(node => node.ready && this.on(node.name).length < SLOTS)
        .toSorted((a, b) => this.on(a.name).length - this.on(b.name).length);
      if (!target) break;
      pod.node = target.name;
      placed.push(`p${pod.id} to ${target.name}`);
    }
    if (placed.length > 0) return `Scheduler: assigns ${placed.join(", ")}.`;
    const starting = this.pods.filter(
      pod =>
        !pod.running &&
        this.nodes.some(node => node.name === pod.node && node.alive),
    );
    if (starting.length > 0) {
      for (const pod of starting) pod.running = true;
      return `Kubelets: start the containers of ${plural(starting.length)}.`;
    }
    const pending = this.pods.filter(pod => pod.node === null).length;
    return pending > 0
      ? `${plural(pending)} stay pending: no ready node has a free slot. Restore a node or ask for fewer replicas.`
      : "Nothing to do: the cluster matches the file.";
  }

  on(name: string) {
    return this.pods.filter(pod => pod.node === name);
  }

  render() {
    const root = this.shadowRoot!;
    const running = this.pods.filter(pod =>
      this.nodes.some(
        node => node.name === pod.node && node.alive && pod.running,
      ),
    ).length;
    root.querySelector(".summary")!.textContent =
      `File: ${this.replicas} replicas. Really running: ${running}. Control plane: ${this.down ? "down" : "up"}.`;
    for (const node of this.nodes) {
      const box = root.querySelector(`[data-node="${node.name}"]`)!;
      box.classList.toggle("down", !node.alive);
      box.querySelector(".state")!.textContent = `${
        node.alive ? "powered on" : "no power"
      }, ${node.ready ? "ready" : "not ready"}`;
      const held = this.on(node.name);
      box.querySelector("ul")!.innerHTML = Array.from(
        { length: SLOTS },
        (_, i) => {
          const pod = held[i];
          if (!pod) return "<li>free</li>";
          if (!node.alive) return `<li class="starting">p${pod.id} lost</li>`;
          return pod.running
            ? `<li class="running">p${pod.id} run</li>`
            : `<li class="starting">p${pod.id} start</li>`;
        },
      ).join("");
      const kill = root.querySelector(`[data-kill="${node.name}"]`)!;
      kill.textContent = `${node.alive ? "kill" : "restore"} ${node.name}`;
    }
    const waiting = this.pods.filter(pod => pod.node === null);
    root.querySelector(".waiting ul")!.innerHTML = Array.from(
      { length: MAX_REPLICAS },
      (_, i) =>
        waiting[i]
          ? `<li class="pending">p${waiting[i].id} wait</li>`
          : "<li></li>",
    ).join("");
    root.querySelector(".readout")!.textContent = this.message;
    const disable = (action: string, off: boolean) =>
      root
        .querySelector(`[data-action="${action}"]`)!
        .setAttribute("aria-disabled", String(off));
    disable("less", this.down || this.replicas <= 1);
    disable("more", this.down || this.replicas >= MAX_REPLICAS);
  }
}

customElements.define("gr-kube-reconcile", KubeReconcile);
