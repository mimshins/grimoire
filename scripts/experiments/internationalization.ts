/**
 * The values quoted in content/.../internationalization.md, from the Intl data of
 * the Node.js that runs it. Deterministic for one version of that data.
 */
const counts = [0, 1, 2, 3, 5, 11, 22, 100, 1.5];
for (const locale of ["en", "pl", "ar", "ja"]) {
  const rules = new Intl.PluralRules(locale);
  console.log(
    "plural",
    locale,
    rules.resolvedOptions().pluralCategories.join(","),
    counts.map(n => `${n}=${rules.select(n)}`).join(" "),
  );
}

// The phrases in the plural-message figure.
for (const locale of ["en", "pl", "ar-u-nu-latn", "ja"]) {
  const months = new Intl.NumberFormat(locale, {
    style: "unit",
    unit: "month",
    unitDisplay: "long",
  });
  console.log(
    "month",
    locale,
    counts.map(n => `${n}=${months.format(n)}`).join(" | "),
  );
}

const family = "👨‍👩‍👧‍👦";
const accented = "e\u0301";
const graphemes = (text: string) =>
  [...new Intl.Segmenter().segment(text)].length;
for (const [name, text] of [
  ["accented", accented],
  ["family", family],
] as const) {
  console.log(
    "length",
    name,
    `units=${text.length}`,
    `points=${[...text].length}`,
    `bytes=${new TextEncoder().encode(text).length}`,
    `graphemes=${graphemes(text)}`,
  );
}
console.log("cut", JSON.stringify(family.slice(0, 2)));

const words = ["Zebra", "Äpple", "apple", "Öl", "Zoo"];
console.log("sort default", words.toSorted().join(" "));
for (const locale of ["de", "sv"]) {
  console.log(
    "sort",
    locale,
    words.toSorted(new Intl.Collator(locale).compare).join(" "),
  );
}

const at = new Date("2027-03-04T15:30:00Z");
for (const locale of ["en-US", "de-DE", "ja-JP"]) {
  console.log(
    "date",
    locale,
    new Intl.DateTimeFormat(locale, {
      dateStyle: "long",
      timeZone: "UTC",
    }).format(at),
    "|",
    new Intl.NumberFormat(locale).format(1234567.8),
  );
}
console.log(
  "list",
  new Intl.ListFormat("en").format(["a", "b", "c"]),
  "|",
  new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(-1, "day"),
);
console.log(
  "thai",
  [...new Intl.Segmenter("th", { granularity: "word" }).segment("การเขียน")]
    .map(part => part.segment)
    .join("/"),
);
