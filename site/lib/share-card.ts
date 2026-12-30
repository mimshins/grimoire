/**
 * The picture a link preview shows, drawn for every page by the build: the
 * page's title and summary in the display face, its section's hue, and its
 * sigil, or the scene from its booklet's cover. Everything on it is a square pixel, so it is painted into a buffer and
 * written as a PNG with Node's zlib: no browser, no image library.
 *
 * `share-glyphs.json` holds the display face as bitmaps: ten rows of six cells
 * for each character, one hex byte a row, sampled from undefined medium (SIL
 * Open Font License 1.1, see `site/assets/fonts/undefined-medium/OFL.txt`).
 */
import { crc32, deflateSync } from "node:zlib";

import { sigilRows } from "../assets/scripts/sigil.ts";
import { titleOf } from "./atlas.ts";
import { ancestors } from "./content.ts";
import { sceneOf } from "./covers.ts";
import glyphs from "./share-glyphs.json" with { type: "json" };
import type { Atlas, Page } from "./types.ts";

export const CARD = { width: 1200, height: 630 };

const MARGIN = 72;
const ADVANCE = 6;
const STRIP = 20;
const MARK = [
  "...#...",
  "...#...",
  "..###..",
  "#######",
  "..###..",
  "...#...",
  "...#...",
];
const BACKGROUND = "#0a0d0b";
const DOT = "#1c2320";
const TEXT = "#f3f5f3";
const QUIET = "#c9d0cb";
const ACCENT = "#3dff8a";

/** `oklch(0.85 0.16 hue)`, the dark theme's `--realm`, as hex. */
function realmColor(hue: number) {
  const a = 0.16 * Math.cos((hue * Math.PI) / 180);
  const b = 0.16 * Math.sin((hue * Math.PI) / 180);
  const l = (0.85 + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (0.85 - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (0.85 - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channels = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(value => {
    const linear = Math.min(1, Math.max(0, value));
    const encoded =
      linear <= 0.0031308
        ? 12.92 * linear
        : 1.055 * linear ** (1 / 2.4) - 0.055;
    return Math.round(encoded * 255)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

function createCanvas() {
  const { width, height } = CARD;
  const pixels = new Uint8Array(width * height);
  const palette = [BACKGROUND];
  const fill = (x: number, y: number, w: number, h: number, color: string) => {
    let index = palette.indexOf(color);
    if (index === -1) index = palette.push(color) - 1;
    for (let row = y; row < y + h; row++) {
      pixels.fill(index, row * width + x, row * width + x + w);
    }
  };
  const bitmap = (
    rows: string[],
    x: number,
    y: number,
    scale: number,
    color: string,
  ) =>
    rows.forEach((row, dy) =>
      [...row].forEach((cell, dx) => {
        if (cell !== "#") return;
        fill(x + dx * scale, y + dy * scale, scale, scale, color);
      }),
    );
  const text = (
    value: string,
    x: number,
    y: number,
    scale: number,
    color: string,
  ) =>
    [...value].forEach((char, index) => {
      for (let row = 0; row < 10; row++) {
        const bits = parseInt(
          glyphs[char as keyof typeof glyphs].slice(row * 2, row * 2 + 2),
          16,
        );
        for (let cell = 0; cell < ADVANCE; cell++) {
          if (!(bits & (32 >> cell))) continue;
          const left = x + (index * ADVANCE + cell) * scale;
          fill(left, y + row * scale, scale, scale, color);
        }
      }
    });
  return { fill, bitmap, text, png: () => encode(pixels, palette) };
}

/** An 8-bit palette PNG. */
function encode(pixels: Uint8Array, palette: string[]) {
  const { width, height } = CARD;
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const length = Buffer.alloc(4);
    const check = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 3], 8);
  const lines = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    lines.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    chunk(
      "PLTE",
      Buffer.from(palette.map(hex => hex.slice(1)).join(""), "hex"),
    ),
    chunk("IDAT", deflateSync(lines)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Breaks text into lines of at most `columns` characters, or null. */
export function wrap(text: string, columns: number) {
  const lines = [""];
  for (const word of text.split(/\s+/)) {
    if (word.length > columns) return null;
    const line = `${lines.at(-1)} ${word}`.trimStart();
    if (line.length <= columns) lines[lines.length - 1] = line;
    else lines.push(word);
  }
  return lines;
}

/** Characters on a page's card that the display face has no drawing for. */
export const missingGlyphs = (page: Page) => [
  ...new Set(
    [...`${titleOf(page)}${page.data.summary ?? ""}`].filter(
      char => !(char in glyphs) && !/\s/.test(char),
    ),
  ),
];

/** The largest size at which the title fits its box. */
function fitTitle(title: string, width: number, height: number) {
  for (let scale = 11; scale > 3; scale--) {
    const lines = wrap(title, Math.floor(width / (ADVANCE * scale)));
    if (lines && lines.length * 11 * scale <= height) return { lines, scale };
  }
  throw new Error(`the title does not fit its sharing picture: ${title}`);
}

/** The entries whose sigils stand for a page that is not an entry. */
function strip(page: Page, atlas: Atlas) {
  const below = atlas.entries.filter(entry => entry.url.startsWith(page.url));
  const all = below.length ? below : atlas.entries;
  const step = Math.ceil(all.length / (STRIP * 2));
  return all.filter((_, index) => index % step === 0);
}

/** The page's sharing picture, a PNG. */
export function shareCard(page: Page, atlas: Atlas) {
  const { fill, bitmap, text, png } = createCanvas();
  const isHome = page.kind === "home";
  const booklet = page.kind === "chapter" ? page.parent! : page;
  const isBooklet = booklet.kind === "booklet";
  const isEntry = page.kind === "entry" || isBooklet;
  const realm = atlas.realmOf.get(page);
  const color = realm ? realmColor(realm.hue) : ACCENT;
  const right = CARD.width - MARGIN;

  for (let y = 12; y < CARD.height; y += 24) {
    for (let x = 12; x < CARD.width; x += 24) fill(x, y, 2, 2, DOT);
  }

  bitmap(MARK, MARGIN, 56, 5, ACCENT);
  text("grimoire", MARGIN + 54, 53, 4, TEXT);
  const parent = ancestors(page).findLast(node => node.kind !== "home");
  if (parent) {
    const name = titleOf(parent);
    text(name, right - name.length * ADVANCE * 3, 58, 3, color);
  }

  let bottom = CARD.height - 56;
  if (!isEntry) {
    const entries = strip(page, atlas);
    const rows = Math.ceil(entries.length / STRIP);
    bottom -= rows * 53 - 17;
    entries.forEach((entry, index) =>
      bitmap(
        sigilRows(entry.url),
        MARGIN + (index % STRIP) * 53,
        bottom + Math.floor(index / STRIP) * 53,
        4,
        realmColor(entry.realm.hue),
      ),
    );
    bottom -= 40;
  }

  const summary = page.data.summary ?? "";
  if (!isHome) {
    const lines = wrap(summary, Math.floor((right - MARGIN) / (ADVANCE * 3)))!;
    bottom -= lines.length * 39 - 9;
    lines.forEach((line, index) =>
      text(line, MARGIN, bottom + index * 39, 3, QUIET),
    );
    bottom -= 32;
  }

  const top = 146;
  const scene = isBooklet ? sceneOf(booklet.url) : null;
  const art = scene ? 104 * 3 : page.kind === "entry" ? 9 * 24 : 0;
  const title = isHome ? summary.replace(/\.$/, "") : titleOf(page);
  const { lines, scale } = fitTitle(
    title,
    right - MARGIN - (art && art + 40),
    bottom - top,
  );
  lines.forEach((line, index) =>
    text(line, MARGIN, top + index * 11 * scale, scale, TEXT),
  );
  if (scene) {
    for (const layer of scene) {
      bitmap(layer.rows, right - art, top, 3, layer.color);
    }
  } else if (art) bitmap(sigilRows(page.url), right - art, top, 24, color);
  return png();
}
