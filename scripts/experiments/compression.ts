/**
 * Reproducible data for the figures and the worked example in
 * `content/system-design/networking-and-security/compression.md`.
 *
 * Run: `node scripts/experiments/compression.ts`
 *
 * Builds five fixed payloads — a 150-byte JSON response, a 1 KB JSON object,
 * a 30 KB HTML page, a 100 KB JSON list, and 200 KB of incompressible bytes
 * standing in for a JPEG (already-compressed media) — and compresses each with
 * Node's zlib: gzip, Brotli, and Zstandard at three levels each. It reports the
 * compressed size (exact, deterministic) and the median time to compress and to
 * decompress (machine-dependent; the machine and versions are printed first).
 * Finally, it measures how far 100 MB of zeros shrinks: a decompression bomb.
 *
 * Payloads come from a seeded generator, so every run builds the same bytes.
 */
import os from "node:os";
import zlib from "node:zlib";

const { constants: C } = zlib;

function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const rand = prng(42);
const pick = <T>(list: T[]) => list[Math.floor(rand() * list.length)];
const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
const WORDS =
  "steel water bottle desk lamp oak shelf cotton shirt wool scarf linen towel ceramic mug glass jar leather wallet canvas bag travel case garden hose kitchen knife coffee grinder tea kettle phone stand cable organizer running shoe rain jacket hiking boot yoga mat camp stove".split(
    " ",
  );
const TAGS = [
  "outdoor",
  "kitchen",
  "office",
  "travel",
  "home",
  "sport",
  "gift",
];
const name = () => `${pick(WORDS)} ${pick(WORDS)} ${int(1, 9) * 50} ml`;
const date = () =>
  `2026-${String(int(1, 11)).padStart(2, "0")}-${String(int(1, 28)).padStart(2, "0")}T${String(int(0, 23)).padStart(2, "0")}:${String(int(0, 59)).padStart(2, "0")}:${String(int(0, 59)).padStart(2, "0")}Z`;
const product = () => ({
  id: int(1000, 999999),
  sku: `SKU-${String(int(0, 999999)).padStart(6, "0")}`,
  name: name(),
  price: int(199, 19999) / 100,
  currency: pick(["EUR", "USD", "GBP"]),
  inStock: rand() < 0.8,
  tags: [pick(TAGS), pick(TAGS)],
  rating: int(10, 50) / 10,
  updatedAt: date(),
});

function grow<T>(target: number, next: () => T, join: (parts: T[]) => string) {
  const parts: T[] = [];
  while (join(parts).length < target) parts.push(next());
  return Buffer.from(join(parts));
}

const tiny = Buffer.from(
  JSON.stringify({
    status: "ok",
    id: "ord_8f3a2c91d4e7",
    total: 74.97,
    currency: "EUR",
    updatedAt: date(),
    items: 3,
    shipping: "standard",
    estimatedDays: 4,
  }),
);
const small = grow(1024, product, items =>
  JSON.stringify({ user: "u_51c2", cart: items }),
);
const html = grow(
  30 * 1024,
  () => {
    const p = product();
    return `<article class="card"><a href="/p/${p.sku}"><img src="/img/${p.sku}.jpg" alt="${p.name}" width="240" height="240" loading="lazy"></a><h3 class="card__title">${p.name}</h3><p class="card__price">${p.price} ${p.currency}</p><p class="card__stock">${p.inStock ? "In stock" : "Out of stock"}</p><ul class="card__tags">${p.tags.map(t => `<li>${t}</li>`).join("")}</ul><button class="card__add" data-sku="${p.sku}">Add to cart</button></article>\n`;
  },
  cards =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shop</title><link rel="stylesheet" href="/s.css"></head><body><header><nav><a href="/">Home</a><a href="/new">New</a><a href="/sale">Sale</a></nav></header><main class="grid">\n${cards.join("")}</main></body></html>`,
);
const list = grow(100 * 1024, product, items =>
  JSON.stringify({ page: 1, items }),
);
const media = Buffer.alloc(200 * 1024);
for (let i = 0; i < media.length; i++) media[i] = Math.floor(rand() * 256);

const PAYLOADS: [string, string, Buffer][] = [
  ["tiny", "150 B JSON response", tiny],
  ["small", "1 KB JSON object", small],
  ["html", "30 KB HTML page", html],
  ["list", "100 KB JSON list", list],
  ["media", "200 KB JPEG stand-in (random bytes)", media],
];

type Codec = {
  id: string;
  levels: number[];
  compress: (b: Buffer, l: number) => Buffer;
  decompress: (b: Buffer) => Buffer;
};

const CODECS: Codec[] = [
  {
    id: "gzip",
    levels: [1, 6, 9],
    compress: (b, l) => zlib.gzipSync(b, { level: l }),
    decompress: b => zlib.gunzipSync(b),
  },
  {
    id: "br",
    levels: [1, 5, 11],
    compress: (b, l) =>
      zlib.brotliCompressSync(b, {
        params: {
          [C.BROTLI_PARAM_QUALITY]: l,
          [C.BROTLI_PARAM_SIZE_HINT]: b.length,
        },
      }),
    decompress: b => zlib.brotliDecompressSync(b),
  },
  {
    id: "zstd",
    levels: [1, 3, 19],
    compress: (b, l) =>
      zlib.zstdCompressSync(b, { params: { [C.ZSTD_c_compressionLevel]: l } }),
    decompress: b => zlib.zstdDecompressSync(b),
  },
];

function median(fn: () => unknown) {
  for (let i = 0; i < 5; i++) fn();
  const times: number[] = [];
  const start = process.hrtime.bigint();
  while (
    times.length < 15 ||
    (times.length < 500 && process.hrtime.bigint() - start < 300_000_000n)
  ) {
    const t0 = process.hrtime.bigint();
    fn();
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)];
}

const ms = (value: number) => Number(value.toPrecision(2));

console.log(
  `Machine: ${os.cpus()[0].model}, ${os.platform()} ${os.arch()}; Node ${process.version} (zlib ${process.versions.zlib}, brotli ${process.versions.brotli}, zstd ${process.versions.zstd}). Times are medians, one core.\n`,
);

const results: Record<
  string,
  { bytes: number; codecs: Record<string, number[][]> }
> = {};
for (const [id, label, payload] of PAYLOADS) {
  console.log(`${label}: ${payload.length} bytes`);
  results[id] = { bytes: payload.length, codecs: {} };
  for (const codec of CODECS) {
    results[id].codecs[codec.id] = codec.levels.map(level => {
      const out = codec.compress(payload, level);
      if (!codec.decompress(out).equals(payload)) throw new Error("roundtrip");
      const c = ms(median(() => codec.compress(payload, level)));
      const d = ms(median(() => codec.decompress(out)));
      const ratio = (payload.length / out.length).toFixed(2);
      console.log(
        `  ${codec.id.padEnd(4)} level ${String(level).padStart(2)}: ${String(out.length).padStart(6)} bytes (${ratio}x), compress ${c} ms, decompress ${d} ms`,
      );
      return [level, out.length, c, d];
    });
  }
}

const zeros = Buffer.alloc(100 * 2 ** 20);
console.log("\nDecompression bomb: 100 MiB of zero bytes");
for (const codec of CODECS) {
  const level = codec.levels.at(-1)!;
  const out = codec.compress(zeros, level);
  console.log(
    `  ${codec.id} level ${level}: ${out.length} bytes (${Math.round(zeros.length / out.length)}x)`,
  );
}

console.log("\nFor the figure module:\n" + JSON.stringify(results));
