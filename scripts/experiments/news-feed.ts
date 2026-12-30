/**
 * Reproducible numbers for
 * `content/system-design/interview-problems/news-feed.md`.
 *
 * Run: `node scripts/experiments/news-feed.ts`
 *
 * 1. Load: reads, posts, feed copies, and list reads for the three solutions,
 *    from the givens of the exercise. Deterministic arithmetic.
 * 2. Memory: bytes per entry of a 500-entry Redis sorted set, measured in
 *    throwaway containers. Needs Docker; skipped without it.
 */
import { execFileSync } from "node:child_process";

const DAY = 86_400;
const PEAK = 3;
const REGISTERED = 500e6;
const ACTIVE = 200e6;
const DAILY = 100e6;
const OPENS = 10;
const POSTS = 10e6;
const LARGE_ACCOUNTS = 10_000;
const LARGE_FOLLOWERS = 400_000;
const LARGE_POSTS_EACH = 10;
const NORMAL_FOLLOWERS = 180;
const FOLLOWEES = 200;
const LARGE_FOLLOWEES = 20;
const BIGGEST = 50e6;
const THRESHOLD = 100_000;
const FLEET = 200_000;
const WINDOW = 500;
const BYTES_PER_ENTRY = 100;
const SHARDS = 32;

const show = (label: string, value: string) =>
  console.log(`${label.padEnd(44)} ${value}`);
const rate = (perDay: number) => Math.round(perDay / DAY);
const both = (label: string, perDay: number) =>
  show(
    label,
    `${rate(perDay)}/s average, ${rate(perDay * PEAK)}/s at ${PEAK}x`,
  );

const reads = DAILY * OPENS;
const largePosts = LARGE_ACCOUNTS * LARGE_POSTS_EACH;
const normalPosts = POSTS - largePosts;
const normalCopies = normalPosts * NORMAL_FOLLOWERS;
const largeCopies = largePosts * LARGE_FOLLOWERS;

both("feed opens", reads);
both("posts", POSTS);
show("large-account share of posts", `${(100 * largePosts) / POSTS}%`);
both("copies, push everything", normalCopies + largeCopies);
both("copies, hybrid", normalCopies);
show(
  "large-account share of copies",
  `${((100 * largeCopies) / (normalCopies + largeCopies)).toFixed(1)}%`,
);
both("list reads, merge at read", reads * FOLLOWEES);
both("lookups, copy on write (feed, followees)", reads * 2);
both("lookups, hybrid (feed, followees, own)", reads * 3);
both("extra list reads without local cache", reads * LARGE_FOLLOWEES);
show("biggest post at fleet rate", `${BIGGEST / FLEET} s`);
show("threshold post at fleet rate", `${THRESHOLD / FLEET} s`);
show(
  "feed memory, active accounts",
  `${(ACTIVE * WINDOW * BYTES_PER_ENTRY) / 1e12} TB`,
);
show(
  "feed memory, all registered",
  `${(REGISTERED * WINDOW * BYTES_PER_ENTRY) / 1e12} TB`,
);
show(
  "large accounts' lists in one server",
  `${(LARGE_ACCOUNTS * WINDOW * 16) / 1e6} MB`,
);
show("post bytes a year at 1 KB", `${(POSTS * 1000 * 365) / 1e12} TB`);
show(
  `shards touched by ${FOLLOWEES} followees of ${SHARDS}`,
  (SHARDS * (1 - (1 - 1 / SHARDS) ** FOLLOWEES)).toFixed(1),
);

const docker = (...args: string[]) =>
  execFileSync("docker", args, { encoding: "utf8", stdio: "pipe" }).trim();

const fill = `for i=1,${WINDOW} do
  redis.call('ZADD', KEYS[1], 1766500000000 + i * 997,
    string.format('%08d', 7000000 + i))
end`;

for (const version of ["7.4", "8.0", "8.12"]) {
  let id: string | undefined;
  try {
    id = docker("run", "-d", "--rm", `redis:${version}`);
    const cli = (...args: string[]) =>
      docker("exec", id!, "redis-cli", ...args);
    for (let tries = 0; ; tries++) {
      try {
        if (cli("ping") === "PONG") break;
      } catch (error) {
        if (tries === 50) throw error;
      }
      await new Promise(resolve => void setTimeout(resolve, 100));
    }
    cli("eval", fill, "1", "feed");
    const bytes = Number(cli("memory", "usage", "feed", "samples", "0"));
    show(
      `Redis ${version}: bytes per entry`,
      `${(bytes / WINDOW).toFixed(0)} (${cli("object", "encoding", "feed")})`,
    );
  } catch {
    show(`Redis ${version}`, "not measured (needs Docker)");
  } finally {
    if (id) docker("stop", id);
  }
}
