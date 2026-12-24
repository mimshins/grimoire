/**
 * Sigils: a 9×9 pixel glyph computed from an entry's address, so every entry
 * has a face without a drawn asset. The same address always gives the same
 * glyph. Pure functions, shared by the build and the browser.
 */
const SIZE = 9;

function random(seed) {
  let state = 2166136261;
  for (const char of seed) {
    state = Math.imul(state ^ char.codePointAt(0), 16777619);
  }
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507);
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    state ^= state >>> 16;
    return (state >>> 0) / 4294967296;
  };
}

/** SVG path data for rows of text, one unit square per `#`. */
export function bitmap(rows) {
  return rows
    .flatMap((row, y) =>
      [...row.matchAll(/#+/g)].map(
        ({ 0: run, index }) => `M${index} ${y}h${run.length}v1h-${run.length}z`,
      ),
    )
    .join("");
}

/** The rows of the sigil for `seed`: mirrored left to right, never sparse. */
export function sigilRows(seed) {
  const next = random(seed);
  const half = Math.ceil(SIZE / 2);
  let rows;
  let lit;
  do {
    lit = 0;
    rows = Array.from({ length: SIZE }, (_, y) => {
      const edge = Math.abs(y - (SIZE - 1) / 2) / ((SIZE - 1) / 2);
      const cells = Array.from({ length: half }, (_unused, x) => {
        const reach = (half - 1 - x) / (half - 1);
        return next() < 0.78 - 0.42 * Math.max(reach, edge) ? "#" : ".";
      });
      lit += cells.filter(cell => cell === "#").length;
      return [...cells, ...cells.slice(0, -1).toReversed()].join("");
    });
  } while (lit < 17 || lit > 29 || !rows[0].includes("#"));
  return rows;
}

const ICONS = {
  home: [
    "....#....",
    "...###...",
    "..#.#.#..",
    ".#..#..#.",
    "#...#...#",
    "#..###..#",
    "#.#...#.#",
    "##.....##",
    "#########",
  ],
  library: [
    "##.##....",
    "##.##.##.",
    "##.##.##.",
    "##.##..##",
    "##.##..##",
    "##.##..##",
    "##.##...#",
    "##.##...#",
    "#########",
  ],
  map: [
    "##.....##",
    "##.....##",
    "..#...#..",
    "...#.#...",
    "...###...",
    "...###...",
    "..#...#..",
    "##.....##",
    "##.....##",
  ],
  practice: [
    "..#######",
    "..#.....#",
    "#######.#",
    "#.....#.#",
    "#..#..#.#",
    "#..#..#.#",
    "#.....###",
    "#..#..#..",
    "#######..",
  ],
  arcade: [
    "...###...",
    "...###...",
    "...###...",
    "....#....",
    "....#....",
    ".#######.",
    "##.....##",
    "##.###.##",
    "#########",
  ],
  progress: [
    "....#....",
    "...##....",
    "...###...",
    "..####.#.",
    ".######.#",
    ".##.#####",
    "##...####",
    "##...###.",
    ".######..",
  ],
  search: [
    ".#####...",
    "#.....#..",
    "#.....#..",
    "#.....#..",
    "#.....#..",
    ".#####...",
    "......#..",
    ".......#.",
    "........#",
  ],
  menu: [
    ".........",
    "#########",
    ".........",
    ".........",
    "######...",
    ".........",
    ".........",
    "#########",
    ".........",
  ],
};

export const iconNames = Object.keys(ICONS);

export function iconPath(name) {
  return bitmap(ICONS[name]);
}

export function sigilPath(seed) {
  return bitmap(sigilRows(seed));
}

const svg = (cls, path) =>
  `<svg class="${cls}" viewBox="0 0 9 9" shape-rendering="crispEdges" aria-hidden="true"><path d="${path}"/></svg>`;

export const sigilSvg = seed => svg("sigil", sigilPath(seed));
export const iconSvg = name => svg("glyph", iconPath(name));
