/**
 * `pnpm build [--drafts]` — builds the handbook into `dist/`. With `--drafts`,
 * it includes the booklets that are not published yet.
 */
import { build } from "./lib/build.ts";

const started = performance.now();
const drafts = process.argv.includes("--drafts");
const { pages, errors } = await build({ drafts });

if (errors.length) {
  for (const error of errors) console.error(`error  ${error}`);
  console.error(`\nbuild failed: ${errors.length} error(s)`);
  process.exit(1);
}

const ms = Math.round(performance.now() - started);
console.log(`built ${pages} page(s) into dist/ in ${ms} ms`);
