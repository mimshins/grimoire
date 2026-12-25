/**
 * How often does the screen end up different from the server? Every
 * succeed/fail pattern of n requests in flight, answered in the order sent.
 * Run: node scripts/experiments/optimistic-updates.ts
 */
type Change = { item: number; done: boolean };
type Items = readonly boolean[];

const apply = (items: Items, { item, done }: Change): Items =>
  items.map((value, i) => (i === item ? done : value));

function run(changes: Change[], ok: boolean[], size: number) {
  let server: Items = Array<boolean>(size).fill(false);
  let confirmed = server;

  // Snapshot rollback: each change saves the whole list it is about to edit.
  let screen = server;
  const snapshots = changes.map(change => {
    const before = screen;
    screen = apply(screen, change);
    return before;
  });

  // Pending layer: the screen is always confirmed + the changes still pending.
  let pending = [...changes];
  changes.forEach((change, i) => {
    if (ok[i]) {
      server = apply(server, change);
      confirmed = apply(confirmed, change);
    } else {
      screen = snapshots[i]!;
    }
    pending = pending.slice(1);
  });

  const replayed = pending.reduce(apply, confirmed);
  const differs = (items: Items) => items.some((v, i) => v !== server[i]);
  return { snapshot: differs(screen), replay: differs(replayed) };
}

function count(changes: Change[], size: number) {
  const patterns = 2 ** changes.length;
  let snapshot = 0;
  let replay = 0;
  for (let mask = 0; mask < patterns; mask++) {
    const ok = changes.map((_, i) => (mask & (1 << i)) !== 0);
    const wrong = run(changes, ok, size);
    snapshot += Number(wrong.snapshot);
    replay += Number(wrong.replay);
  }
  return { patterns, snapshot, replay };
}

for (const n of [1, 2, 3, 4]) {
  const same = Array.from({ length: n }, (_, i) => ({
    item: 0,
    done: i % 2 === 0,
  }));
  const different = Array.from({ length: n }, (_, i) => ({
    item: i,
    done: true,
  }));
  console.log(`n=${n} same item:`, count(same, 1));
  console.log(`n=${n} different items:`, count(different, n));
}
