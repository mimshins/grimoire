/**
 * <gr-plural-message> — pick a language and a number. The browser's own
 * Intl.PluralRules names the category, the whole message for it is chosen, and a
 * phrase glued from pieces sits beside it. The phrases are CLDR's "month" forms.
 *
 * Attributes: `locale` (en, pl, ar, ja), `count` (one of the preset numbers).
 */
type Category = Intl.LDMLPluralRule;

type Language = {
  name: string;
  dir: "ltr" | "rtl";
  /** Number formatting tag. Arabic is pinned to Latin digits on every machine. */
  numbers: string;
  /** One whole phrase per category this language has; `#` is the number. */
  messages: Partial<Record<Category, string>> & { other: string };
  /** The shortcut: fixed pieces and an English-style `n === 1` test. */
  glued: (n: number, text: string) => string;
};

const LANGUAGES: Record<string, Language> = {
  en: {
    name: "English",
    dir: "ltr",
    numbers: "en",
    messages: { one: "# month", other: "# months" },
    glued: (n, text) => `${text} month${n === 1 ? "" : "s"}`,
  },
  pl: {
    name: "Polish",
    dir: "ltr",
    numbers: "pl",
    messages: {
      one: "# miesiąc",
      few: "# miesiące",
      many: "# miesięcy",
      other: "# miesiąca",
    },
    glued: (n, text) => `${text} ${n === 1 ? "miesiąc" : "miesiące"}`,
  },
  ar: {
    name: "Arabic",
    dir: "rtl",
    numbers: "ar-u-nu-latn",
    messages: {
      zero: "# شهر",
      one: "شهر",
      two: "شهران",
      few: "# أشهر",
      many: "# شهرًا",
      other: "# شهر",
    },
    glued: (n, text) => `${text} ${n === 1 ? "شهر" : "أشهر"}`,
  },
  ja: {
    name: "Japanese",
    dir: "ltr",
    numbers: "ja",
    messages: { other: "# か月" },
    glued: (_, text) => `${text} か月`,
  },
};

const CATEGORIES: Category[] = ["zero", "one", "two", "few", "many", "other"];
const COUNTS = [0, 1, 1.5, 2, 3, 5, 11, 22, 100];

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.9rem; align-items: center; margin-bottom: 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; }
  .counts { display: flex; flex-wrap: wrap; gap: 0.3rem; align-items: center; }
  button { font: 500 0.75rem var(--font-mono); min-width: 2.6rem; padding: 0.35rem 0.5rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button[aria-pressed="true"] { border-color: var(--accent); text-decoration: underline; text-underline-offset: 3px; font-weight: 700; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: minmax(0, 13rem) minmax(0, 1fr); gap: 1.25rem; align-items: start; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: 1rem 3.5rem minmax(0, 1fr); padding: 0.1rem 0; color: var(--muted); }
  li.used { color: var(--text); font-weight: 700; }
  .box { border: 1px solid var(--border-strong); padding: 0.5rem 0.7rem; margin-bottom: 0.7rem; }
  .box p { margin: 0; }
  .sentence { font-size: 1.05rem; line-height: 1.8; min-height: 3.6em; color: var(--text); overflow-wrap: anywhere; }
  .readout { margin: 0; min-height: 6em; color: var(--text); }
  @media (max-width: 34rem) { .stage { grid-template-columns: minmax(0, 1fr); } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>language <select></select></label>
    <div class="counts" role="group" aria-label="Number of months"><span>number</span></div>
  </div>
  <div class="stage">
    <ul aria-label="Plural categories"></ul>
    <div>
      <div class="box"><p>whole message</p><p class="sentence" data-slot="message"></p></div>
      <div class="box"><p>glued from pieces</p><p class="sentence" data-slot="glued"></p></div>
      <p class="readout" role="status"></p>
    </div>
  </div>`;

class PluralMessage extends HTMLElement {
  declare locale: string;
  declare count: number;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;

    const locale = this.getAttribute("locale") ?? "";
    this.locale = Object.hasOwn(LANGUAGES, locale) ? locale : "pl";
    const count = Number(this.getAttribute("count") ?? Number.NaN);
    this.count = COUNTS.includes(count) ? count : 2;

    const select = root.querySelector("select")!;
    for (const [tag, { name }] of Object.entries(LANGUAGES)) {
      select.add(new Option(name, tag, false, tag === this.locale));
    }
    const counts = root.querySelector(".counts")!;
    for (const value of COUNTS) {
      const button = document.createElement("button");
      button.type = "button";
      button.value = String(value);
      button.textContent = String(value);
      counts.append(button);
    }

    select.addEventListener("change", () => {
      this.locale = select.value;
      this.render();
    });
    counts.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      this.count = Number(button.value);
      this.render();
    });
    this.render();
  }

  render() {
    const root = this.shadowRoot!;
    const language = LANGUAGES[this.locale]!;
    const category = new Intl.PluralRules(this.locale).select(this.count);
    const number = new Intl.NumberFormat(language.numbers).format(this.count);
    const message = (
      language.messages[category] ?? language.messages.other
    ).replace("#", number);
    const glued = language.glued(this.count, number);

    for (const button of root.querySelectorAll("button")) {
      button.setAttribute(
        "aria-pressed",
        String(Number(button.value) === this.count),
      );
    }
    root.querySelector("ul")!.replaceChildren(
      ...CATEGORIES.map(name => {
        const item = document.createElement("li");
        const used = name === category;
        const note = used
          ? "used now"
          : name in language.messages
            ? "has a message"
            : "not in this language";
        item.className = used ? "used" : "";
        for (const text of [used ? "▶" : "", name, note]) {
          item.append(
            Object.assign(document.createElement("span"), {
              textContent: text,
            }),
          );
        }
        return item;
      }),
    );
    for (const [slot, text] of [
      ["message", message],
      ["glued", glued],
    ] as const) {
      const element = root.querySelector<HTMLElement>(`[data-slot="${slot}"]`)!;
      element.lang = this.locale;
      element.dir = language.dir;
      element.textContent = text;
    }
    root.querySelector(".readout")!.textContent =
      `${language.name}, ${number}: the category is “${category}”. ` +
      (message === glued
        ? "The glued text happens to match the message here."
        : "The glued text differs from the message, so it is wrong.");
  }
}

customElements.define("gr-plural-message", PluralMessage);
