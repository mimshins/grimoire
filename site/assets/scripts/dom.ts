/**
 * A few lines of help for building elements. Text is always set as text; only
 * `html` takes markup, and only markup the build produced.
 */
type Value = string | number | boolean | null | undefined;
type Handlers = "onclick" | "onchange" | "onpointerdown";
type Props = Partial<Pick<GlobalEventHandlers, Handlers>> &
  Record<string, Value | ((event: never) => unknown)>;
export type Child = Node | string | false | null;

export function el<Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[Tag] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "html") node.innerHTML = value as string;
    else if (key.startsWith("on")) {
      node.addEventListener(key.slice(2), value as EventListener);
    } else node.setAttribute(key, value === true ? "" : (value as string));
  }
  node.append(...children.filter(child => child !== null && child !== false));
  return node;
}

/** Re-bases the relative links of borrowed markup onto the page it is from. */
export function rebase(root: ParentNode, pageHref: string) {
  const from = new URL(pageHref, location.href);
  for (const link of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    link.href = new URL(link.getAttribute("href")!, from).href;
  }
}
