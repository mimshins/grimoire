// One in-batch contrastive step on three query-passage pairs (two-number toy vectors).
// Real training changes model weights; here the step moves the vectors themselves.
// Run: node scripts/experiments/text-embeddings.ts
type Vec = [number, number];

const names = ["reset password", "export invoices", "delete account"];
const queries: Vec[] = [
  [2, 0],
  [0, 2],
  [1, 1],
];
const passages: Vec[] = [
  [1, 0],
  [0, 1],
  [1, 0],
];

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1];

function score(q: Vec[], p: Vec[]) {
  const scores = q.map(qi => p.map(pj => dot(qi, pj)));
  const probs = scores.map(row => {
    const exps = row.map(Math.exp);
    const total = exps.reduce((a, b) => a + b, 0);
    return exps.map(e => e / total);
  });
  const losses = probs.map((row, i) => -Math.log(row[i]!));
  return {
    scores,
    probs,
    losses,
    mean: losses.reduce((a, b) => a + b, 0) / q.length,
  };
}

// Gradient of the mean loss: d loss / d score(i,j) = (prob(i,j) - [i = j]) / batch.
function step(q: Vec[], p: Vec[], rate: number) {
  const { probs } = score(q, p);
  const g = probs.map((row, i) =>
    row.map((x, j) => (x - (i === j ? 1 : 0)) / q.length),
  );
  const nq = q.map(
    (v, i) =>
      v.map(
        (x, d) => x - rate * p.reduce((s, pj, j) => s + g[i]![j]! * pj[d]!, 0),
      ) as Vec,
  );
  const np = p.map(
    (v, j) =>
      v.map(
        (x, d) => x - rate * q.reduce((s, qi, i) => s + g[i]![j]! * qi[d]!, 0),
      ) as Vec,
  );
  return [nq, np] as const;
}

function show(label: string, q: Vec[], p: Vec[]) {
  const r = score(q, p);
  console.log(`\n${label}`);
  console.log(
    "queries ",
    q.map(v => v.map(x => x.toFixed(2)).join(",")).join(" | "),
  );
  console.log(
    "passages",
    p.map(v => v.map(x => x.toFixed(2)).join(",")).join(" | "),
  );
  r.scores.forEach((row, i) =>
    console.log(
      `${names[i]!.padEnd(16)} scores ${row.map(x => x.toFixed(2)).join("  ")}  probs ${r.probs[i]!.map(x => x.toFixed(2)).join("  ")}  loss ${r.losses[i]!.toFixed(2)}`,
    ),
  );
  console.log("mean loss", r.mean.toFixed(3));
}

show("before", queries, passages);
show("after one step, rate 1", ...step(queries, passages, 1));
