/**
 * A few lines of help for building elements. Text is always set as text; only
 * `html` takes markup, and only markup the build produced.
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "html") node.innerHTML = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.filter(child => child !== null && child !== false));
  return node;
}

/** Re-bases the relative links of borrowed markup onto the page it is from. */
export function rebase(root, pageHref) {
  const from = new URL(pageHref, location.href);
  for (const link of root.querySelectorAll("a[href]")) {
    link.href = new URL(link.getAttribute("href"), from).href;
  }
}
