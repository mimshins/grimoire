/**
 * <gr-three-transforms> — one input, three lanes: Base64 (encoding), SHA-256
 * (hashing), and AES-256-GCM (encryption). Flip one input bit to compare how far
 * each output moves; tamper with one ciphertext byte to see authenticated
 * decryption refuse. Each lane states in words whether it can be turned back.
 *
 * Uses the browser's Web Crypto API with a fixed demonstration key and nonce,
 * so every state is deterministic. A fixed nonce is for the demonstration only.
 * Authoring contract for interactive figures: docs/figures.md.
 */
const INPUTS = ["hello", "alice@example.com", "pay bob 100", "correct horse"];
const KEY_BYTES = Uint8Array.from({ length: 32 }, (_, i) => i);
const NONCE = Uint8Array.from({ length: 12 }, (_, i) => 0xa0 + i);

/** One input and what each transform makes of it. */
type Result = {
  text: string;
  bytes: Uint8Array;
  b64: string;
  digest?: Uint8Array;
  sealed?: Uint8Array<ArrayBuffer>;
  ct?: Uint8Array;
  tag?: Uint8Array;
};
type Control = "flip" | "tamper";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const hex = (bytes: Uint8Array) =>
  [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
const grouped = (bytes: Uint8Array) =>
  hex(bytes).replace(/(.{8})(?=.)/g, "$1 ");
const ones = (byte: number) => byte.toString(2).split("1").length - 1;
const bitsApart = (a: Uint8Array, b: Uint8Array) =>
  a.reduce((sum, byte, i) => sum + ones(byte ^ b[i]), 0);
const flipNote = (flip: boolean, text: string): [string, string] =>
  flip ? [text, ""] : ["no flip yet", "note"];
const charsApart = (a: string, b: string) =>
  [...a].filter((char, i) => char !== b[i]).length +
  Math.abs(a.length - b.length);
const flipLast = (text: string) =>
  text.slice(0, -1) + String.fromCharCode(text.charCodeAt(text.length - 1) ^ 1);
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) =>
  Uint8Array.from(atob(text), char => char.charCodeAt(0));

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 1rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  label { display: inline-flex; gap: 0.4rem; align-items: center; cursor: pointer; }
  select { width: 13rem; }
  input { accent-color: var(--accent); }
  input:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .readout { margin: 0 0 0.9rem; min-height: 3em; color: var(--text); }
  .source { margin: 0 0 0.9rem; color: var(--text); }
  .lanes { display: grid; gap: 0.75rem; }
  section { border: 1px solid var(--border-strong); padding: 0.6rem 0.75rem; display: grid; gap: 0.3rem; }
  section[data-state="refused"] { border-color: var(--critical); }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.25rem 1rem; color: var(--text); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
  .verdict { font-weight: 500; }
  .verdict::before { content: ""; display: inline-block; width: 8px; height: 8px; margin-right: 0.45rem; background: var(--c); }
  .row { display: grid; grid-template-columns: 4.5rem minmax(0, 1fr); gap: 0.75rem; }
  .row > span:first-child { color: var(--muted); }
  .value { color: var(--text); overflow-wrap: anywhere; min-height: 1.5em; }
  .value.refused { color: var(--critical); font-weight: 600; }
  .value.note, p.note { color: var(--muted); }
  p.note { margin: 0; }
  @media (max-width: 34rem) { .row { grid-template-columns: minmax(0, 1fr); gap: 0; } .value.long, .source { min-height: 3em; } .readout { min-height: 4.5em; } select { width: 100%; } label:first-child { width: 100%; } }
  @media print { .controls { display: none; } }
`);

const lane = (
  id: string,
  title: string,
  verdict: string,
  color: string,
  rows: [name: string, label: string, long?: boolean][],
) => `
  <section data-lane="${id}">
    <header><span>${title}</span><span class="verdict" style="--c: var(${color})">${verdict}</span></header>
    ${rows.map(([name, label, long]) => `<div class="row"><span>${label}</span><span class="value${long ? " long" : ""}" data-v="${name}"></span></div>`).join("")}
  </section>`;

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <label>input <select>${INPUTS.map((text, i) => `<option value="${i}">${text}</option>`).join("")}</select></label>
    <label><input type="checkbox" data-control="flip"> flip one bit of the input</label>
    <label><input type="checkbox" data-control="tamper"> tamper with one ciphertext byte</label>
  </div>
  <p class="readout" role="status"></p>
  <p class="source">input <span data-v="input"></span></p>
  <div class="lanes">
    ${lane("b64", "Base64 · encoding", "reversible by anyone", "--series-1", [
      ["b64-out", "output"],
      ["b64-back", "decoded", true],
      ["b64-diff", "the flip"],
    ])}
    ${lane("sha", "SHA-256 · hash", "one-way", "--series-2", [
      ["sha-out", "digest"],
      ["sha-back", "back"],
      ["sha-diff", "the flip"],
    ])}
    ${lane(
      "gcm",
      "AES-256-GCM · encryption",
      "reversible with the key",
      "--series-3",
      [
        ["gcm-ct", "cipher"],
        ["gcm-tag", "tag"],
        ["gcm-back", "decrypted", true],
        ["gcm-diff", "the flip", true],
      ],
    )}
    <p class="note">Demo only: the key and nonce are fixed so every view is repeatable. A real system never reuses a nonce under one key.</p>
  </div>`;

class ThreeTransforms extends HTMLElement {
  declare root: ShadowRoot;
  declare state: { input: number; flip: boolean; tamper: boolean };
  /** Counts renders, so a slow one does not overwrite a newer one. */
  declare sequence: number;
  declare message: string;
  declare crypto: SubtleCrypto | undefined;
  declare key: Promise<CryptoKey> | null;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    this.root = root;
    this.state = { input: 0, flip: false, tamper: false };
    this.sequence = 0;
    this.message =
      "Pick an input, then flip one of its bits or tamper with the ciphertext.";
    this.crypto = globalThis.crypto?.subtle;
    this.key = this.crypto
      ? this.crypto.importKey("raw", KEY_BYTES, "AES-GCM", false, [
          "encrypt",
          "decrypt",
        ])
      : null;
    root.addEventListener("change", event => {
      const control = event.target as HTMLInputElement;
      if (control.localName === "select") {
        this.state.input = Number(control.value);
        this.message = `Input changed to "${INPUTS[this.state.input]}".`;
      } else {
        this.state[control.dataset.control as Control] = control.checked;
        this.message = this.describe(control.dataset.control!, control.checked);
      }
      this.render();
    });
    this.render();
  }

  describe(control: string, on: boolean) {
    if (control === "flip") {
      return on
        ? "Flipped one bit of the last character. Compare how far each output moved."
        : "The input is back to its original text.";
    }
    return on
      ? "Flipped one stored ciphertext bit. Decryption checked the tag and refused."
      : "The ciphertext is intact again, so decryption succeeds.";
  }

  set(name: string, text: string, className = "") {
    const element = this.root.querySelector(`[data-v="${name}"]`)!;
    element.textContent = text;
    element.className = `value${element.classList.contains("long") ? " long" : ""} ${className}`;
  }

  async transform(text: string) {
    const bytes = encoder.encode(text);
    const result: Result = { text, bytes, b64: toBase64(bytes) };
    if (!this.crypto) return result;
    result.digest = new Uint8Array(await this.crypto.digest("SHA-256", bytes));
    const sealed = new Uint8Array(
      await this.crypto.encrypt(
        { name: "AES-GCM", iv: NONCE },
        await this.key!,
        bytes,
      ),
    );
    result.sealed = sealed;
    result.ct = sealed.slice(0, bytes.length);
    result.tag = sealed.slice(bytes.length);
    return result;
  }

  async render() {
    const { input, flip, tamper } = this.state;
    const ticket = ++this.sequence;
    const original = INPUTS[input];
    const text = flip ? flipLast(original) : original;
    const [base, now] = await Promise.all([
      this.transform(original),
      this.transform(text),
    ]);
    let opened = null;
    if (this.crypto) {
      const stored = now.sealed!.slice();
      if (tamper) stored[0] ^= 0x01;
      opened = await this.crypto
        .decrypt({ name: "AES-GCM", iv: NONCE }, await this.key!, stored)
        .then(plain => decoder.decode(plain))
        .catch(() => null);
    }
    if (ticket !== this.sequence) return;

    this.root.querySelector(".readout")!.textContent = this.message;
    this.set("input", flip ? `"${text}" (was "${original}")` : `"${text}"`);
    this.set("b64-out", now.b64);
    this.set(
      "b64-back",
      `"${decoder.decode(fromBase64(now.b64))}" — no key needed`,
    );
    this.set(
      "b64-diff",
      ...flipNote(
        flip,
        `${charsApart(now.b64, base.b64)} of ${now.b64.length} characters changed`,
      ),
    );

    if (!this.crypto) {
      const absent = "Web Crypto is not available on this page.";
      for (const name of "sha-out sha-diff gcm-ct gcm-tag gcm-back gcm-diff".split(
        " ",
      )) {
        this.set(name, absent, "note");
      }
      this.set("sha-back", "no inverse exists", "note");
      return;
    }
    this.set("sha-out", grouped(now.digest!));
    this.set(
      "sha-back",
      "no inverse — only guess an input and compare",
      "note",
    );
    this.set(
      "sha-diff",
      ...flipNote(
        flip,
        `${bitsApart(now.digest!, base.digest!)} of 256 digest bits changed`,
      ),
    );
    this.set("gcm-ct", grouped(now.ct!));
    this.set("gcm-tag", grouped(now.tag!));
    this.root
      .querySelector('[data-lane="gcm"]')!
      .setAttribute("data-state", opened === null ? "refused" : "ok");
    this.set(
      "gcm-back",
      opened === null
        ? "REFUSED — the tag does not match"
        : `"${opened}" — with the key`,
      opened === null ? "refused" : "",
    );
    this.set(
      "gcm-diff",
      ...flipNote(
        flip,
        `${bitsApart(now.ct!, base.ct!)} of ${now.ct!.length * 8} cipher bits, ${bitsApart(now.tag!, base.tag!)} of 128 tag bits changed`,
      ),
    );
  }
}

customElements.define("gr-three-transforms", ThreeTransforms);
