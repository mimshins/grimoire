/**
 * Reproducible data for the worked example in
 * `content/system-design/concurrency-and-transactions/serializability.md`.
 *
 * Run: `node scripts/experiments/serializability.ts`
 *
 * Two transactions run in every order their operations can take turns. Each
 * ordering is judged three ways:
 *
 * 1. Precedence graph: an edge Ti -> Tj for every pair of operations on the
 *    same row, from different transactions, at least one a write, with Ti's
 *    first. The ordering is conflict-serializable when the graph has no cycle.
 * 2. Strict two-phase locking: a shared lock to read, an exclusive lock to
 *    write (upgrading a shared lock the transaction already holds), all locks
 *    released after the transaction's last operation. A transaction that
 *    cannot get a lock skips its turns and finishes after the sequence ends;
 *    two transactions that wait for each other are a deadlock.
 * 3. Serializable snapshot isolation: every read comes from a snapshot taken
 *    at the transaction's first operation, nothing waits, and the transaction
 *    commits at its last operation. A reader whose snapshot is older than the
 *    commit of a concurrent writer of the same row has a read-write dependency
 *    on it; a transaction with such a dependency both in and out is the
 *    dangerous structure, and one transaction is aborted. No two transactions
 *    here write the same row, so first-committer-wins never applies.
 *
 * Deterministic: exhaustive enumeration, no randomness.
 */
const PROGRAMS: Record<string, string[]> = {
  "drain X": ["r:x", "r:y", "w:x"],
  "drain Y": ["r:x", "r:y", "w:y"],
  status: ["r:x", "r:y"],
};

function orderings(a: number, b: number): number[][] {
  if (a === 0 && b === 0) return [[]];
  const first = a > 0 ? orderings(a - 1, b).map(rest => [0, ...rest]) : [];
  const second = b > 0 ? orderings(a, b - 1).map(rest => [1, ...rest]) : [];
  return [...first, ...second];
}

const parse = (op: string) => ({ write: op[0] === "w", row: op.slice(2) });

function schedule(programs: string[][], turns: number[]): Step[] {
  const next = [0, 0];
  return turns.map((tx, at) => ({
    tx,
    at,
    ...parse(programs[tx][next[tx]++]),
  }));
}

type Step = { tx: number; at: number; write: boolean; row: string };

function precedence(steps: Step[]) {
  const edges = new Set<string>();
  for (const a of steps) {
    for (const b of steps) {
      const conflict = a.row === b.row && (a.write || b.write);
      if (a.at < b.at && a.tx !== b.tx && conflict) edges.add(`${a.tx}${b.tx}`);
    }
  }
  if (edges.size === 2) return "cycle";
  return edges.has("10") ? "as T2, T1" : "as T1, T2";
}

function twoPhaseLocking(programs: string[][], turns: number[]) {
  const next = [0, 0];
  const shared: Record<string, Set<number>> = { x: new Set(), y: new Set() };
  const exclusive: Record<string, number | null> = { x: null, y: null };
  let waited = false;

  const step = (tx: number) => {
    if (next[tx] === programs[tx].length) return false;
    const { write, row } = parse(programs[tx][next[tx]]);
    const other = 1 - tx;
    const blocked =
      exclusive[row] === other || (write && shared[row].has(other));
    if (blocked) {
      waited = true;
      return false;
    }
    if (write) exclusive[row] = tx;
    else shared[row].add(tx);
    if (++next[tx] === programs[tx].length) {
      for (const name of ["x", "y"]) {
        shared[name].delete(tx);
        if (exclusive[name] === tx) exclusive[name] = null;
      }
    }
    return true;
  };

  for (const tx of turns) step(tx);
  while (step(0) || step(1));
  const done = next.every((at, tx) => at === programs[tx].length);
  if (!done) return "deadlock";
  return waited ? "wait" : "untouched";
}

function snapshotIsolation(programs: string[][], steps: Step[]) {
  const start = [0, 1].map(tx => steps.find(step => step.tx === tx)!.at);
  const commit = [0, 1].map(tx => steps.findLast(step => step.tx === tx)!.at);
  const depends = (reader: number, writer: number) =>
    start[reader] < commit[writer] &&
    start[writer] < commit[reader] &&
    programs[reader].some(
      read =>
        read[0] === "r" && programs[writer].includes(`w:${read.slice(2)}`),
    );
  return depends(0, 1) && depends(1, 0) ? "abort" : "untouched";
}

function tally(values: string[]) {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return Object.entries(counts)
    .map(([name, count]) => `${name} ${count}`)
    .join(", ");
}

for (const pair of [
  ["drain X", "drain Y"],
  ["drain X", "status"],
]) {
  const programs = pair.map(name => PROGRAMS[name]);
  const all = orderings(programs[0].length, programs[1].length);
  const steps = all.map(turns => schedule(programs, turns));
  console.log(`${pair.join(" with ")}: ${all.length} orderings`);
  console.log(`  precedence graph\t${tally(steps.map(precedence))}`);
  console.log(
    `  strict 2PL\t\t${tally(all.map(turns => twoPhaseLocking(programs, turns)))}`,
  );
  console.log(
    `  SSI\t\t\t${tally(steps.map(s => snapshotIsolation(programs, s)))}`,
  );
}
