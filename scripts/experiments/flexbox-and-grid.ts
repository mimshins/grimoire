/**
 * The numbers in content/frontend-engineering/css-and-layout/flexbox-and-grid.md.
 * A small model of CSS flex resolution (min sizes only) and of fr and
 * repeat(auto-fill / auto-fit) track sizing. Run: node <this file>
 */
import assert from "node:assert/strict";

type Item = { basis: number; grow: number; shrink: number; min: number };

function flex(width: number, items: Item[], gap = 0): number[] {
  const space = width - gap * (items.length - 1);
  const hypothetical = items.map(item => Math.max(item.basis, item.min));
  const growing = hypothetical.reduce((a, b) => a + b, 0) < space;
  const factor = (item: Item) => (growing ? item.grow : item.shrink);
  const size = [...hypothetical];
  const frozen = items.map(
    (item, i) =>
      factor(item) === 0 || (!growing && item.basis < hypothetical[i]),
  );
  while (frozen.includes(false)) {
    const free =
      space -
      items.reduce(
        (sum, item, i) => sum + (frozen[i] ? size[i] : item.basis),
        0,
      );
    const weight = items.map((item, i) =>
      frozen[i] ? 0 : growing ? item.grow : item.shrink * item.basis,
    );
    const total = weight.reduce((a, b) => a + b, 0);
    const violated: number[] = [];
    items.forEach((item, i) => {
      if (frozen[i]) return;
      const target = item.basis + (total ? (free * weight[i]) / total : 0);
      size[i] = Math.max(target, item.min);
      if (size[i] > target) violated.push(i);
    });
    if (violated.length === 0) break;
    for (const i of violated) frozen[i] = true;
  }
  return size;
}

/** `1fr` tracks: `min` is the track's automatic minimum (0 for minmax(0, 1fr)). */
function fr(space: number, factors: number[], min: number[]): number[] {
  const fixed = factors.map(() => false);
  for (;;) {
    const left = space - min.reduce((s, m, i) => s + (fixed[i] ? m : 0), 0);
    const sum = factors.reduce((s, f, i) => s + (fixed[i] ? 0 : f), 0);
    const unit = left / Math.max(sum, 1);
    const tooSmall = factors.flatMap((f, i) =>
      !fixed[i] && unit * f < min[i] ? [i] : [],
    );
    if (tooSmall.length === 0) {
      return factors.map((f, i) => (fixed[i] ? min[i] : unit * f));
    }
    for (const i of tooSmall) fixed[i] = true;
  }
}

/** Column width of repeat(mode, minmax(min, 1fr)). */
function repeat(
  mode: "fill" | "fit",
  width: number,
  min: number,
  gap: number,
  items: number,
) {
  const count = Math.max(1, Math.floor((width + gap) / (min + gap)));
  const used = mode === "fit" ? Math.min(count, items) : count;
  return { count, used, column: (width - gap * (used - 1)) / used };
}

const round = (values: number[]) => values.map(v => Math.round(v * 10) / 10);
const show = (name: string, values: number[]) =>
  console.log(name, round(values).join(" / "));

const row = (bases: number[], grows: number[], mins: number[]) =>
  bases.map((basis, i) => ({ basis, grow: grows[i], shrink: 1, min: mins[i] }));

const grown = flex(600, row([100, 100, 100], [1, 1, 2], [0, 0, 0]));
show("grow, 600px", grown);
assert.deepEqual(grown, [175, 175, 250]);

const shrunk = flex(600, row([200, 300, 400], [0, 0, 0], [0, 0, 0]));
show("weighted shrink, min 0", shrunk);
assert.deepEqual(round(shrunk), [133.3, 200, 266.7]);

const frozen = flex(600, row([200, 300, 400], [0, 0, 0], [180, 60, 90]));
show("weighted shrink, A has min-content 180", frozen);
assert.deepEqual(round(frozen), [180, 180, 240]);

const tracks = fr(800 - 200 - 2 * 16, [1, 2], [0, 0]);
show("200px 1fr 2fr at 800px, gap 16: fr tracks", tracks);

show("1fr 1fr at 600px, min-content 100 and 400", fr(600, [1, 1], [100, 400]));
show("minmax(0, 1fr) twice", fr(600, [1, 1], [0, 0]));

console.log("\nrepeat(…, minmax(220px, 1fr)), gap 16, 1000px");
for (const cards of [1, 2, 3, 4, 5, 6]) {
  const fill = repeat("fill", 1000, 220, 16, cards).column;
  const fit = repeat("fit", 1000, 220, 16, cards).column;
  console.log(
    `${cards} cards: auto-fill`,
    ...round([fill]),
    "auto-fit",
    ...round([fit]),
  );
}
show("328px container", [repeat("fill", 328, 220, 16, 6).column]);

// Worked example: avatar 40, subject (min-content 520), time 96, gap 12, 480px.
const inbox = (min: number) =>
  flex(
    480,
    [
      { basis: 40, grow: 0, shrink: 0, min: 40 },
      { basis: 0, grow: 1, shrink: 1, min },
      { basis: 96, grow: 0, shrink: 0, min: 96 },
    ],
    12,
  );
const before = inbox(520);
show("\ninbox row, min-width auto", before);
console.log("overflow", before.reduce((a, b) => a + b, 0) + 24 - 480);
const after = inbox(0);
show("inbox row, min-width 0", after);
assert.equal(after[1], 320);
