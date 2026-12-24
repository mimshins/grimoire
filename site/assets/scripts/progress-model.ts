/**
 * The rules of progress, without storage or a page: the card schedule, the day
 * streak, ranks, and marks. Days are local dates as `YYYY-MM-DD`.
 */
import type { IndexPage } from "../../lib/types.ts";

/** When a card is due again, by the box it is in. */
export type Schedule = { box: number; due: string; known: boolean };
export type Progress = {
  /** The day each entry was read, by its URL. */
  read: Record<string, string>;
  cards: Record<string, Schedule>;
  days: Record<string, number>;
  played: Record<string, string>;
  /** Where the reader stopped. */
  last: { url: string; title?: string; slug?: string; section?: string } | null;
};

export const INTERVALS = [0, 1, 3, 7, 21, 60];

export const RANKS: [from: number, name: string][] = [
  [0, "Novice"],
  [3, "Apprentice"],
  [10, "Scribe"],
  [25, "Adept"],
  [45, "Conjurer"],
  [70, "Magus"],
  [95, "Archmage"],
];

export const empty = (): Progress => ({
  read: {},
  cards: {},
  days: {},
  played: {},
  last: null,
});

export function dayOf(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(day: string, count: number) {
  const [year, month, date] = day.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return dayOf(new Date(year, month - 1, date + count));
}

/**
 * The next schedule of a card: a known card moves up one box and waits longer,
 * a missed one goes back to the first box and is due again tomorrow.
 */
export function grade(
  card: Schedule | undefined,
  known: boolean,
  today: string,
): Schedule {
  const box = known ? Math.min((card?.box ?? 0) + 1, INTERVALS.length - 1) : 1;
  return { box, due: addDays(today, INTERVALS[box]), known };
}

/** Cards to answer now: the overdue ones first, then new ones. */
export function draw<Card extends { id: string }>(
  cards: Card[],
  schedule: Record<string, Pick<Schedule, "due">>,
  today: string,
  size: number,
) {
  const due = cards
    .filter(card => schedule[card.id] && schedule[card.id].due <= today)
    .toSorted((a, b) => schedule[a.id].due.localeCompare(schedule[b.id].due));
  const fresh = cards.filter(card => !schedule[card.id]);
  return [...due, ...fresh].slice(0, size);
}

/** Days in a row with any activity. One missed day does not break it. */
export function streak(days: Progress["days"], today: string) {
  let day = today;
  let count = 0;
  let missed = 0;
  while (missed < 2) {
    if (days[day]) {
      count += 1;
      missed = 0;
    } else if (day !== today) {
      missed += 1;
    }
    day = addDays(day, -1);
  }
  return count;
}

/** The rank for a number of entries read, and how many more the next takes. */
export function rankOf(count: number) {
  const index = RANKS.findLastIndex(([from]) => count >= from);
  const next = RANKS[index + 1];
  return {
    level: index,
    name: RANKS[index][1],
    next: next?.[1] ?? null,
    left: next ? next[0] - count : 0,
  };
}

/** Milestones: what each asks for, and how far the reader is. */
export function marksOf(
  state: Pick<Progress, "read" | "cards" | "days" | "played">,
  pages: Pick<IndexPage, "url" | "kind" | "realm" | "type">[],
  today: string,
) {
  const entries = pages.filter(page => page.kind === "entry");
  const read = entries.filter(page => state.read[page.url]);
  const known = Object.values(state.cards).filter(card => card.box >= 3).length;
  const realms = new Map<string | undefined, { all: number; read: number }>();
  for (const entry of entries) {
    const realm = realms.get(entry.realm) ?? { all: 0, read: 0 };
    realm.all += 1;
    if (state.read[entry.url]) realm.read += 1;
    realms.set(entry.realm, realm);
  }
  const groups = [...realms.values()];
  const best = groups.reduce(
    (top, group) => (group.read / group.all > top.read / top.all ? group : top),
    groups[0] ?? { all: 1, read: 0 },
  );
  const problems = read.filter(page => page.type === "problem").length;
  const marks: [name: string, ask: string, have: number, need: number][] = [
    ["First light", "Read one entry", read.length, 1],
    [
      "Wanderer",
      "Read an entry in every section",
      groups.filter(group => group.read).length,
      groups.length,
    ],
    ["Whole shelf", "Read every entry of one section", best.read, best.all],
    ["Candidate", "Work through five interview problems", problems, 5],
    ["Button pusher", "Play ten figures", Object.keys(state.played).length, 10],
    ["Total recall", "Hold 50 answers for a week or more", known, 50],
    ["Seven days", "Show up seven days in a row", streak(state.days, today), 7],
    ["Keeper", "Read everything", read.length, entries.length],
  ];
  return marks.map(([name, ask, have, need]) => ({
    name,
    ask,
    have: Math.min(have, need),
    need,
    done: have >= need,
  }));
}

/** Accepts an exported file only when every part has the expected shape. */
export function parseBackup(text: string): Progress {
  const data: unknown = JSON.parse(text);
  const isMap = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  const base = empty();
  if (!isMap(data) || data.app !== "grimoire" || !isMap(data.state)) {
    throw new Error("This is not a Grimoire progress file.");
  }
  for (const key of ["read", "cards", "days", "played"] as const) {
    const part = data.state[key];
    if (!isMap(part)) {
      throw new Error("This progress file is damaged.");
    }
    Object.assign(base, { [key]: part });
  }
  const { last } = data.state;
  if (isMap(last) && typeof last.url === "string")
    base.last = last as Progress["last"];
  return base;
}
