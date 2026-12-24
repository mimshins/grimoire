// Toy model of branch lifetime: the same edits, integrated in smaller or larger
// batches. Counts files that a branch and the trunk both changed since the
// branch was cut. The figure `branch-overlap` uses the same model with seed 1.
// Run: node scripts/experiments/trunk-based-development.ts

const FILES = 200;
const EDITS = 2; // files each developer edits per day
const DAYS = 20; // working days counted
const SEEDS = 500;

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Files one branch changes: `life` days of work that end on day `merged`. */
function branchFiles(seed: number, dev: number, merged: number, life: number) {
  const files = new Set<number>();
  for (let day = merged - life + 1; day <= merged; day++) {
    for (let edit = 0; edit < EDITS; edit++) {
      files.add(hash(`${seed}/${dev}/${day}/${edit}`) % FILES);
    }
  }
  return files;
}

/** One entry per merge in the counted days: how many files both sides changed. */
function simulate(seed: number, devs: number, life: number) {
  const overlaps: number[] = [];
  for (let dev = 0; dev < devs; dev++) {
    for (let day = 0; day < DAYS; day++) {
      if (day % life !== dev % life) continue;
      // Order inside a day is the developer's number.
      const now = day + dev / devs;
      const trunk = new Set<number>();
      for (let other = 0; other < devs; other++) {
        if (other === dev) continue;
        for (let at = day - life; at <= day; at++) {
          const time = at + other / devs;
          const merged = (((at - other) % life) + life) % life === 0;
          if (!merged || time <= now - life || time >= now) continue;
          for (const file of branchFiles(seed, other, at, life)) {
            trunk.add(file);
          }
        }
      }
      const mine = branchFiles(seed, dev, day, life);
      overlaps.push([...mine].filter(file => trunk.has(file)).length);
    }
  }
  return overlaps;
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

for (const devs of [6, 8]) {
  console.log(`\n${devs} developers, average of ${SEEDS} runs, ${DAYS} days`);
  for (const life of [1, 2, 5, 10]) {
    let merges = 0;
    let total = 0;
    let touched = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const run = simulate(seed, devs, life);
      merges += run.length;
      total += sum(run);
      touched += run.filter(n => n > 0).length;
    }
    console.log(
      `life ${life}: merges ${merges / SEEDS}, per merge ${(total / merges).toFixed(2)}, total ${(total / SEEDS).toFixed(1)}, merges with overlap ${((100 * touched) / merges).toFixed(0)}%`,
    );
  }
}

console.log("\nFigure defaults (seed 1)");
for (const devs of [3, 6, 12]) {
  for (const life of [1, 2, 5, 10]) {
    const run = simulate(1, devs, life);
    console.log(
      `devs ${devs} life ${life}: merges ${run.length}, total ${sum(run)}, with overlap ${run.filter(n => n > 0).length}`,
    );
  }
}
