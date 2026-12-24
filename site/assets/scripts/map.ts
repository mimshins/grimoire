/**
 * The map: pointing at a sigil, or moving the focus to it, lights the entries it
 * builds on and leads to, and names them in the line below.
 */

import * as store from "./store.ts";

for (const map of document.querySelectorAll("[data-map]")) {
  const svg = map.querySelector("svg")!;
  const status = map.querySelector("[data-map-status]")!;
  const idle = status.textContent;
  const nodes = [...svg.querySelectorAll<SVGElement>(".map__node")];
  const lines = [...svg.querySelectorAll<SVGElement>(".map__lines path")];
  const byUrl = new Map(nodes.map(node => [node.dataset.entry!, node]));

  const clear = () => {
    svg.removeAttribute("data-active");
    for (const item of [...nodes, ...lines]) item.removeAttribute("data-on");
    status.textContent = idle;
  };

  const light = async (node: SVGElement) => {
    const { entry, title } = node.dataset as { entry: string; title: string };
    const page = (await store.pages()).find(item => item.url === entry)!;
    const from = lines.filter(line => line.dataset.to === entry);
    const to = lines.filter(line => line.dataset.from === entry);
    clear();
    svg.setAttribute("data-active", "");
    node.setAttribute("data-on", "self");
    for (const line of [...from, ...to]) {
      line.setAttribute("data-on", "");
      byUrl.get(line.dataset.from!)?.setAttribute("data-on", "");
      byUrl.get(line.dataset.to!)?.setAttribute("data-on", "");
    }
    node.setAttribute("data-on", "self");
    const names = to.map(line => byUrl.get(line.dataset.to!)!.dataset.title);
    const more = names.length > 3 ? ` and ${names.length - 3} more` : "";
    const leads = names.length
      ? ` Leads to ${names.slice(0, 3).join(", ")}${more}.`
      : "";
    status.replaceChildren(
      Object.assign(document.createElement("b"), { textContent: title }),
      ` (${page.minutes} min${entry in store.state.read ? ", read" : ""}). ${page.summary}${leads}`,
    );
  };

  for (const node of nodes) {
    node.addEventListener("pointerenter", () => light(node));
    node.addEventListener("focus", () => light(node));
  }
  svg.addEventListener("pointerleave", clear);
}
