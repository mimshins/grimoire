// Numbers for "Design an Autocomplete Box". Every input is a given of the exercise.

// Milliseconds between the 12 keys of one typed search (11 gaps).
const gaps = [150, 120, 200, 160, 600, 130, 250, 180, 350, 220, 300];

// A debounce sends after a key when the next key is later than `wait`, and after the last key.
function requests(wait: number, minLength: number): number {
  return gaps.slice(minLength - 1).filter(gap => gap > wait).length + 1;
}

const searchesPerDay = 5_000_000;
const peakSearches = (searchesPerDay / 86_400) * 3;
const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
console.log("mean gap ms", Math.round(mean));
console.log("peak searches/s", Math.round(peakSearches));

for (const [wait, minLength] of [
  [0, 1],
  [0, 2],
  [100, 2],
  [150, 2],
  [200, 2],
  [300, 2],
] as const) {
  const n = requests(wait, minLength);
  console.log(
    `wait ${wait} min ${minLength}: ${n} requests, peak ${Math.round(n * peakSearches)}/s`,
  );
}

const roundTrip = 100;
const server = 30;
const draw = 16;
for (const wait of [0, 150, 300])
  console.log(
    `wait ${wait}: shown after ${wait + roundTrip + server + draw} ms`,
  );

// Solution 3: the local index.
const bytesPerEntry = 40;
for (const entries of [20_000, 2_000_000]) {
  const raw = entries * bytesPerEntry;
  const sent = raw / 3; // assume compression to one third
  console.log(
    `${entries} entries: ${raw / 1000} KB raw, ${Math.round(sent / 1000)} KB sent, ${((sent * 8) / 10e6).toFixed(2)} s at 10 Mbit/s`,
  );
}
const keys = 20_000 * 3; // one key for each word start, three words per entry
console.log(
  "search steps",
  Math.ceil(Math.log2(keys)),
  "keys per 2-letter prefix",
  Math.round(keys / 26 ** 2),
);
console.log(
  "server requests/s with 7 of 10 answered locally",
  Math.round(requests(150, 2) * 0.3 * peakSearches),
);
