// Chance that at least one of n attempts passes a filter that catches 95% of
// attempts, if every attempt were independent. Run: node <this file>
const caught = 0.95;

for (const attempts of [1, 20, 100]) {
  const passes = 1 - caught ** attempts;
  console.log(`${attempts} attempts: ${(100 * passes).toFixed(1)}%`);
}
