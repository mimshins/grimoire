/**
 * <gr-checksum-catch> — one 32-byte block and four checks computed over it: a
 * 16-bit sum of the bytes, the Internet checksum (RFC 1071), CRC-32, and
 * SHA-256. Each control damages the original block in one way; pressing it
 * again picks the next case of that kind. Every check is recomputed live.
 *
 * Authoring contract: docs/figures.md. Changed bytes are outlined and bold,
 * verdicts are words, and the grid, table, and readout have fixed sizes. The
 * algorithms are checked against test vectors by scripts/experiments/checksums.ts.
 */
const BLOCK = [
  0x47, 0x52, 0x4d, 0x31, 0x00, 0x01, 0x00, 0x20, 0x00, 0x00, 0x30, 0x39, 0xff,
  0xff, 0x00, 0x00, 0x00, 0x00, 0xc3, 0x50, 0x45, 0x55, 0x52, 0x00, 0x6f, 0x6b,
  0x21, 0x0a, 0x12, 0x34, 0xab, 0xcd,
];

type Kind = "bit1" | "bit2" | "swap" | "zero";
type Damage = (b: number[]) => number[];

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes: number[]) => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const byteSum = (bytes: number[]) =>
  bytes.reduce((s, b) => (s + b) & 0xffff, 0);
const internet = (bytes: number[]) => {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 2) {
    sum += (bytes[i] << 8) | (bytes[i + 1] ?? 0);
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  return ~sum & 0xffff;
};

const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const H0 = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
  0x1f83d9ab, 0x5be0cd19,
];
const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
const mix = (x: number, a: number, b: number, c: number) =>
  rotr(x, a) ^ rotr(x, b) ^ rotr(x, c);
const spread = (x: number, a: number, b: number, c: number) =>
  rotr(x, a) ^ rotr(x, b) ^ (x >>> c);
function sha256(bytes: number[]) {
  const padded = new Uint8Array(((bytes.length + 72) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, bytes.length * 8);
  const w = new Uint32Array(64);
  let h = [...H0];
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      w[i] = w[i - 16] + spread(w[i - 15], 7, 18, 3) + w[i - 7];
      w[i] += spread(w[i - 2], 17, 19, 10);
    }
    const s = [...h];
    for (let i = 0; i < 64; i++) {
      const [a, b, c, , e, f, g, k] = s;
      const choose = (e & f) ^ (~e & g);
      const t1 = (k + mix(e, 6, 11, 25) + choose + K[i] + w[i]) >>> 0;
      const t2 = mix(a, 2, 13, 22) + ((a & b) ^ (a & c) ^ (b & c));
      s.pop();
      s.unshift((t1 + t2) >>> 0);
      s[4] = (s[4] + t1) >>> 0;
    }
    h = h.map((v, i) => (v + s[i]) >>> 0);
  }
  return h.map(v => v.toString(16).padStart(8, "0")).join("");
}

const hex = (n: number, width: number) => n.toString(16).padStart(width, "0");
const CHECKS = [
  { name: "byte sum", run: (b: number[]) => hex(byteSum(b), 4) },
  { name: "Internet", run: (b: number[]) => hex(internet(b), 4) },
  { name: "CRC-32", run: (b: number[]) => hex(crc32(b), 8) },
  { name: "SHA-256", run: (b: number[]) => sha256(b) },
];
const ORIGINAL = CHECKS.map(check => check.run(BLOCK));

const flip = (at: number, bit: number) => (b: number[]) =>
  b.with(at, b[at] ^ (1 << bit));
const swap = (i: number, j: number) => (b: number[]) =>
  b.with(i, b[j]).with(j, b[i]);
const zero = (from: number, to: number) => (b: number[]) =>
  b.map((v, i) => (i >= from && i <= to ? 0 : v));
const both = (f: Damage, g: Damage) => (b: number[]) => g(f(b));
const KINDS: Record<Kind, Damage[]> = {
  bit1: [flip(9, 3), flip(30, 0)],
  bit2: [both(flip(10, 4), flip(23, 4)), both(flip(10, 4), flip(18, 4))],
  swap: [swap(0, 1), swap(2, 26)],
  zero: [zero(12, 15), zero(24, 27)],
};
const NOTES = `Flipped bit 3 of byte 9.|A single changed bit always moves a sum.
Flipped bit 0 of byte 30.|A single changed bit always moves a sum.
Flipped bit 4 of byte 10 (1 to 0) and of byte 23 (0 to 1).|One byte lost 16 and another gained 16, so the byte sum balanced out. The bytes sit in different halves of their 16-bit words, so the Internet checksum saw it.
Flipped bit 4 of byte 10 (1 to 0) and of byte 18 (0 to 1).|Both bytes are the high half of their 16-bit words, so the gain and the loss cancel in the Internet checksum too.
Swapped bytes 0 and 1.|A sum ignores order. The Internet checksum noticed because the two bytes traded places inside one 16-bit word.
Swapped bytes 2 and 26.|Both are the high half of their words, so the Internet checksum adds the same numbers in another order. Only CRC-32 and SHA-256 depend on position.
Zeroed bytes 12 to 15, which held ff ff 00 00.|In ones' complement arithmetic ffff and 0000 are both zero, so the Internet checksum cannot tell them apart. CRC-32 catches every burst of 32 bits or fewer.
Zeroed bytes 24 to 27.|Another 32-bit burst: CRC-32 is guaranteed to catch it, and here the sums happen to as well.`
  .split("\n")
  .map(line => line.split("|"));

const styles = new CSSStyleSheet();
styles.replaceSync(`
  :host { display: block; font: 0.75rem/1.5 var(--font-mono); color: var(--text-2); }
  .controls { display: flex; flex-wrap: wrap; gap: 0.5rem 0.75rem; align-items: center; margin-bottom: 1.1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border); }
  button { font: 500 0.75rem var(--font-mono); padding: 0.35rem 0.7rem; color: var(--text); background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 4px; cursor: pointer; }
  button:hover { border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .stage { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 1.25rem 1.75rem; align-items: start; }
  .bytes { display: grid; grid-template-columns: 4ch repeat(8, 2.4em); gap: 3px; font-variant-numeric: tabular-nums; }
  .offset { color: var(--muted); text-align: right; padding-right: 0.5rem; line-height: 2em; white-space: nowrap; }
  .byte { text-align: center; line-height: 2em; color: var(--text); background: var(--well); border: 1px solid var(--border); }
  .byte--changed { font-weight: 700; outline: 2px solid var(--attention); outline-offset: -2px; }
  table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  th { text-align: left; font-weight: 500; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; padding: 0 0.6rem 0.3rem 0; border-bottom: 1px solid var(--border); }
  td { padding: 0.3rem 0.6rem 0.3rem 0; color: var(--text); border-bottom: 1px solid var(--border); white-space: nowrap; }
  td.verdict { width: 7ch; }
  .missed { color: var(--critical); font-weight: 700; }
  .readout { margin: 1rem 0 0; min-height: 4.5em; color: var(--text); }
  @media (max-width: 40rem) { .stage { grid-template-columns: minmax(0, 1fr); } .readout { min-height: 10.5em; } }
  @media print { .controls { display: none; } }
`);

const TEMPLATE = `
  <div class="controls" role="group" aria-label="Figure controls">
    <button type="button" data-kind="bit1">flip 1 bit</button>
    <button type="button" data-kind="bit2">flip 2 bits</button>
    <button type="button" data-kind="swap">swap 2 bytes</button>
    <button type="button" data-kind="zero">zero 4 bytes</button>
    <button type="button" data-kind="reset">reset</button>
  </div>
  <div class="stage">
    <div class="bytes" role="img">${BLOCK.map((_, i) => `${i % 8 ? "" : `<span class="offset" aria-hidden="true">${i}</span>`}<span class="byte"></span>`).join("")}</div>
    <table>
      <thead><tr><th>check</th><th>stored</th><th>now</th><th>verdict</th></tr></thead>
      <tbody>${CHECKS.map(() => '<tr><td></td><td></td><td></td><td class="verdict"></td></tr>').join("")}</tbody>
    </table>
  </div>
  <p class="readout" role="status"></p>`;

class ChecksumCatch extends HTMLElement {
  declare parts: {
    grid: HTMLElement;
    cells: HTMLElement[];
    rows: HTMLTableRowElement[];
    readout: HTMLElement;
  };
  /** Which damage of each kind the next click applies. */
  declare next: Record<Kind, number>;
  declare block: number[];
  declare message: string;

  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [styles];
    root.innerHTML = TEMPLATE;
    const grid = root.querySelector<HTMLElement>(".bytes")!;
    this.parts = {
      grid,
      cells: [...grid.querySelectorAll<HTMLElement>(".byte")],
      rows: [...root.querySelectorAll<HTMLTableRowElement>("tbody tr")],
      readout: root.querySelector<HTMLElement>(".readout")!,
    };
    this.next = { bit1: 0, bit2: 0, swap: 0, zero: 0 };
    this.reset();
    root.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (button) this.apply(button.dataset.kind as Kind | "reset");
    });
  }

  reset() {
    this.block = [...BLOCK];
    this.message =
      "The block is intact, and every check matches the value stored with it. Damage it with a control above.";
    this.render();
  }

  apply(kind: Kind | "reset") {
    if (kind === "reset") return this.reset();
    const index = this.next[kind];
    const kinds = Object.keys(KINDS);
    const [what, why] = NOTES[kinds.indexOf(kind) * 2 + index];
    this.next[kind] = (index + 1) % KINDS[kind].length;
    this.block = KINDS[kind][index]([...BLOCK]);
    const missed = CHECKS.filter(
      (check, i) => check.run(this.block) === ORIGINAL[i],
    ).map(check => check.name);
    const verdict = missed.length
      ? `Missed by ${missed.join(" and ")}.`
      : "Every check caught it.";
    this.message = `${what} ${verdict} ${why}`;
    this.render();
  }

  render() {
    const { grid, cells, rows, readout } = this.parts;
    const changed = BLOCK.flatMap((v, i) => (this.block[i] === v ? [] : [i]));
    cells.forEach((cell, i) => {
      cell.textContent = hex(this.block[i], 2);
      cell.classList.toggle("byte--changed", changed.includes(i));
    });
    grid.setAttribute(
      "aria-label",
      changed.length
        ? `A 32-byte block; bytes ${changed.join(", ")} differ from the original.`
        : "A 32-byte block, unchanged.",
    );
    CHECKS.forEach((check, i) => {
      const now = check.run(this.block);
      const missed = changed.length > 0 && now === ORIGINAL[i];
      const tds = rows[i].children;
      tds[0].textContent = check.name;
      tds[1].textContent = ORIGINAL[i].slice(0, 8);
      tds[2].textContent = now.slice(0, 8);
      tds[3].textContent = !changed.length
        ? "match"
        : missed
          ? "MISSED"
          : "caught";
      tds[3].classList.toggle("missed", missed);
    });
    readout.textContent = this.message;
  }
}

customElements.define("gr-checksum-catch", ChecksumCatch);
