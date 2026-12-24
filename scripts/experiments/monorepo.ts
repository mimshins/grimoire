/**
 * Pull requests, releases, CI minutes and waiting time for one breaking change,
 * in one repository and in many. The graph and every duration are givens of the
 * worked example in content/software-engineering/delivery/monorepo.md.
 *
 * Run: node scripts/experiments/monorepo.ts
 */
import assert from "node:assert/strict";

const REVIEW = 60; // minutes a pull request waits for a reviewer

// Listed so that every package comes after its dependencies.
const PACKAGES = {
  core: { ci: 4, uses: [] as string[] },
  http: { ci: 6, uses: ["core"] },
  ui: { ci: 8, uses: ["core"] },
  jobs: { ci: 7, uses: ["core"] },
  api: { ci: 10, uses: ["http"] },
  web: { ci: 14, uses: ["http", "ui"] },
};
type Name = keyof typeof PACKAGES;
const names = Object.keys(PACKAGES) as Name[];
const usesOf = (name: Name) => PACKAGES[name].uses as Name[];

function affected(changed: Name): Name[] {
  const set = new Set<Name>([changed]);
  for (const name of names) {
    if (usesOf(name).some(dep => set.has(dep))) set.add(name);
  }
  return [...set];
}

/** Finish time of the slowest chain, when `own` is the cost of one package. */
function longestChain(set: Name[], own: (name: Name) => number): number {
  const done = new Map<Name, number>();
  for (const name of set) {
    const start = Math.max(0, ...usesOf(name).map(d => done.get(d) ?? 0));
    done.set(name, start + own(name));
  }
  return Math.max(...done.values());
}

const sum = (set: Name[]) => set.reduce((n, name) => n + PACKAGES[name].ci, 0);
const isLibrary = (name: Name) => names.some(n => usesOf(n).includes(name));

function one(changed: Name, graph: boolean) {
  const built = graph ? affected(changed) : names;
  return {
    prs: 1,
    releases: 0,
    ci: sum(built),
    minutes: REVIEW + longestChain(built, n => PACKAGES[n].ci),
  };
}

function many(changed: Name) {
  const set = affected(changed);
  return {
    prs: set.length,
    releases: set.filter(isLibrary).length,
    ci: sum(set),
    minutes: longestChain(set, n => REVIEW + PACKAGES[n].ci),
  };
}

for (const changed of names) {
  console.log(changed, {
    graph: one(changed, true),
    everything: one(changed, false),
    many: many(changed),
  });
}

assert.deepEqual(affected("http"), ["http", "api", "web"]);
assert.deepEqual(one("core", true), {
  prs: 1,
  releases: 0,
  ci: 49,
  minutes: 86,
});
assert.deepEqual(many("core"), { prs: 6, releases: 3, ci: 49, minutes: 206 });
assert.equal(many("web").minutes, one("web", true).minutes);
