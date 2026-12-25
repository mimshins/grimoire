/**
 * <gr-token-levels> — three levels of design tokens. The reader repaints a
 * primitive or repoints a semantic token, switches theme, and sees which
 * component pairs changed and which fail WCAG 2.2 contrast. Ratios are computed
 * with the real relative-luminance formula. Every state is in words; the sample
 * colors are the data of the figure, so they are literal.
 *
 * Authoring contract for interactive figures: docs/figures.md.
 */
const PRIMITIVES: Record<string, string> = {
  white: "#ffffff",
  "gray-100": "#f3f4f6",
  "gray-400": "#9ca3af",
  "gray-600": "#4b5563",
  "gray-900": "#111827",
  "blue-300": "#93c5fd",
  "blue-600": "#2563eb",
  "blue-800": "#1e40af",
};

type Theme = "light" | "dark";

const THEMES: Record<Theme, Record<string, string>> = {
  light: {
    surface: "white",
    text: "gray-900",
    "text-muted": "gray-600",
    action: "blue-600",
    "on-action": "white",
  },
  dark: {
    surface: "gray-900",
    text: "gray-100",
    "text-muted": "gray-400",
    action: "blue-300",
    "on-action": "gray-900",
  },
};

// Component tokens: which semantic token each part of a component reads.
const PARTS = [
  { name: "button label", fg: "on-action", bg: "action", min: 4.5 },
  { name: "link", fg: "action", bg: "surface", min: 4.5 },
  { name: "body text", fg: "text", bg: "surface", min: 4.5 },
  { name: "field hint", fg: "text-muted", bg: "surface", min: 4.5 },
  { name: "focus ring", fg: "action", bg: "surface", min: 3 },
];

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [low, high] = [luminance(a), luminance(b)].toSorted((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const options = (names: string[]) =>
  names.map(name => `<option value="${name}">${name}</option>`).join("");

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  select { width: 11rem; }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover:not([aria-disabled="true"]) { border-color: var(--accent); }
  button[aria-disabled="true"] { opacity: 0.45; cursor: not-allowed; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 6em; color: var(--text); }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: 9rem minmax(0, 1fr); gap: 0 0.9rem; align-items: center; padding: 0.5rem 0; border-top: 1px solid var(--border); }
  .sample { grid-row: span 3; box-sizing: border-box; height: 3.2rem; display: grid; place-items: center; border: 1px solid var(--border-strong); font-size: 0.8125rem; }
  .ring .sample span { border: 3px solid; padding: 0 0.6rem; }
  .name { color: var(--text); }
  .chain { min-height: 3em; }
  .result { font-variant-numeric: tabular-nums; min-height: 3em; }
  .fail { color: var(--text); font-weight: 700; }
  @media (min-width: 40rem) { .chain, .result { min-height: 1.5em; } }
  @media (max-width: 26rem) { li { grid-template-columns: 6.5rem minmax(0, 1fr); } select { width: 9rem; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>theme <select data-field="theme">${options(["light", "dark"])}</select></label>
    <label>change <select data-field="token">
      <optgroup label="semantic token, this theme">${options(Object.keys(THEMES.light))}</optgroup>
      <optgroup label="primitive, all themes">${options(Object.keys(PRIMITIVES))}</optgroup>
    </select></label>
    <label>to <select data-field="value">${options(Object.keys(PRIMITIVES))}</select></label>
    <button type="button">reset</button>
  </div>
  <p class="readout" role="status"></p>
  <ul aria-label="Component colors in the selected theme">
    ${PARTS.map(
      part =>
        `<li class="${part.name === "focus ring" ? "ring" : ""}"><div class="sample" aria-hidden="true"><span></span></div><span class="name"></span><span class="chain"></span><span class="result"></span></li>`,
    ).join("")}
  </ul>`;

class TokenLevels extends HTMLElement {
  declare theme: Theme;
  declare primitives: Record<string, string>;
  declare themes: Record<Theme, Record<string, string>>;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.theme = "light";
    this.reset();
    this.draw(new Set(), "Light theme, nothing changed yet.");
    this.sync();

    root.addEventListener("change", event => {
      const select = event.target as HTMLSelectElement;
      if (select.dataset.field === "theme") {
        this.theme = select.value as Theme;
        this.sync();
        this.draw(new Set(), `Now showing the ${this.theme} theme.`);
        return;
      }
      if (select.dataset.field === "token") this.sync();
      else this.apply(select.value);
    });
    root.querySelector("button")!.addEventListener("click", event => {
      if ((event.target as Element).getAttribute("aria-disabled") === "true") {
        return;
      }
      this.reset();
      this.sync();
      this.draw(new Set(), "All tokens are back to their first values.");
    });
  }

  reset() {
    this.primitives = { ...PRIMITIVES };
    this.themes = { light: { ...THEMES.light }, dark: { ...THEMES.dark } };
  }

  select(field: string) {
    return this.shadowRoot!.querySelector<HTMLSelectElement>(
      `[data-field="${field}"]`,
    )!;
  }

  /** Make the "to" list show what the chosen token holds now. */
  sync() {
    const token = this.select("token").value;
    const hex = this.primitives[token];
    this.select("value").value = hex
      ? Object.keys(PRIMITIVES).find(name => PRIMITIVES[name] === hex)!
      : this.themes[this.theme][token];
  }

  pairs(theme: Theme) {
    return PARTS.map(part => {
      const fg = this.primitives[this.themes[theme][part.fg]];
      const bg = this.primitives[this.themes[theme][part.bg]];
      return { fg, bg, ratio: contrast(fg, bg), min: part.min };
    });
  }

  apply(value: string) {
    const token = this.select("token").value;
    const before = { light: this.pairs("light"), dark: this.pairs("dark") };
    const primitive = Object.hasOwn(this.primitives, token);
    if (primitive) this.primitives[token] = PRIMITIVES[value];
    else this.themes[this.theme][token] = value;

    const moved = (theme: Theme) =>
      this.pairs(theme).flatMap((pair, i) =>
        pair.fg === before[theme][i].fg && pair.bg === before[theme][i].bg
          ? []
          : [i],
      );
    const here = moved(this.theme);
    const other: Theme = this.theme === "light" ? "dark" : "light";
    const elsewhere = moved(other).length;
    const failing = this.pairs(this.theme).filter(p => p.ratio < p.min).length;
    const what = primitive
      ? `Primitive ${token} now has the first color of ${value}.`
      : `In the ${this.theme} theme, ${token} now points at ${value}.`;
    this.draw(
      new Set(here),
      `${what} Changed here: ${here.length} of ${PARTS.length}. Changed in ${other}: ${elsewhere}. Failing here: ${failing}.`,
    );
  }

  draw(changed: Set<number>, message: string) {
    const root = this.shadowRoot!;
    const mapping = this.themes[this.theme];
    const pairs = this.pairs(this.theme);
    root.querySelectorAll("li").forEach((row, i) => {
      const part = PARTS[i];
      const { fg, bg, ratio } = pairs[i];
      const [sample, name, chain, result] = row.children as unknown as [
        HTMLElement,
        HTMLElement,
        HTMLElement,
        HTMLElement,
      ];
      sample.style.background = bg;
      sample.style.color = fg;
      sample.firstElementChild!.textContent =
        part.name === "button label" ? "Save" : "Sample";
      name.textContent = `${part.name}${changed.has(i) ? " · changed" : ""}`;
      chain.textContent = `${part.fg} → ${mapping[part.fg]} on ${part.bg} → ${mapping[part.bg]}`;
      const passes = ratio >= part.min;
      // Truncate, so a ratio just under the minimum never prints as the minimum.
      const shown = (Math.floor(ratio * 100) / 100).toFixed(2);
      result.textContent = `${shown}:1, ${passes ? "passes" : "FAILS"} ${part.min}:1`;
      result.classList.toggle("fail", !passes);
    });
    root.querySelector(".readout")!.textContent = message;
    root
      .querySelector("button")!
      .setAttribute(
        "aria-disabled",
        String(
          JSON.stringify([this.primitives, this.themes]) ===
            JSON.stringify([PRIMITIVES, THEMES]),
        ),
      );
  }
}

customElements.define("gr-token-levels", TokenLevels);
