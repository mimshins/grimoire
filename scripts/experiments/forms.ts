/**
 * Counts the keys typed under an error message for three validation times.
 * Same rules as the validation-timing figure. Run: node scripts/experiments/forms.ts
 */
import assert from "node:assert/strict";

const complete = /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)*\.[^@\s.]{2,}$/;

/** Keys with an error on screen under "check on each key", while typing `text` once. */
const eachKey = (text: string) =>
  [...text].filter((_, i) => !complete.test(text.slice(0, i + 1))).length;

for (const text of ["ana@example.org", "ana@example"]) {
  // The other two rules show nothing before the person leaves or submits.
  console.log(
    `${text}: ${eachKey(text)} of ${text.length} keys under an error`,
  );
}

assert.equal(eachKey("ana@example.org"), 13);
assert.equal(eachKey("ana@example"), 11);
