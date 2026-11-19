/** `pnpm build` — builds the handbook into `dist/`. */
import { build } from "./lib/build.mjs";

const started = performance.now();
const { pages, errors } = await build();

if (errors.length) {
  for (const error of errors) console.error(`error  ${error}`);
  console.error(`\nbuild failed: ${errors.length} error(s)`);
  process.exit(1);
}

const ms = Math.round(performance.now() - started);
console.log(`built ${pages} page(s) into dist/ in ${ms} ms`);
