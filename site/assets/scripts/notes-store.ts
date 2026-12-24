/**
 * The storage layer for notes, and the only file that knows how they are kept.
 * Today that is a TanStack DB collection over this browser's IndexedDB. To
 * change it, keep these functions and what they promise:
 *
 * - `all()` and `of(url)` resolve to plain notes;
 * - `save(notes)` adds or replaces notes, all of them or none;
 * - `remove(id)` and `clear()` delete;
 * - each write resolves once it is on disk, and rejects when it is not;
 * - `subscribe(listener)` calls back after a change, from this tab or another.
 */

import {
  createCollection,
  createIndexedDB,
  createTransaction,
  indexedDBCollectionOptions,
  type Transaction,
} from "@tanstack/db";

import type { Note } from "./notes-model.ts";

const NAME = "grimoire-notes";
const STORE = "notes";
const listeners = new Set<() => void>();
let opening: ReturnType<typeof connect> | null = null;
let waiting = false;

/** Tells the listeners once, however many notes changed together. */
function announce() {
  if (waiting) return;
  waiting = true;
  setTimeout(() => {
    waiting = false;
    for (const listener of listeners) listener();
  });
}

async function connect() {
  const db = await createIndexedDB({ name: NAME, version: 1, stores: [STORE] });
  const notes = createCollection(
    indexedDBCollectionOptions({
      db,
      name: STORE,
      getKey: (note: Note) => note.id,
    }),
  );
  await notes.preload();
  // Without the first rows, their later deletion would not be reported.
  notes.subscribeChanges(announce, { includeInitialState: true });
  const write = async (change: () => void) => {
    const transaction: Transaction = createTransaction({
      autoCommit: false,
      mutationFn: () => notes.utils.acceptMutations(transaction),
    });
    transaction.mutate(change);
    await transaction.commit();
  };
  return { db, notes, write };
}

async function open(): ReturnType<typeof connect> {
  const current = await (opening ??= connect()).catch(error => {
    opening = null;
    throw error;
  });
  if (!["error", "crashed"].includes(current.notes.status)) return current;
  opening = null;
  return open();
}

/** A row without the fields TanStack DB adds, which start with `$`. */
const plain = (row: Note) =>
  Object.fromEntries(
    Object.entries(row).filter(([key]) => key[0] !== "$"),
  ) as Note;

export async function all() {
  return (await open()).notes.toArray.map(plain);
}

export async function of(url: string) {
  return (await all()).filter(note => note.url === url);
}

export async function save(changed: Note[]) {
  const { notes, write } = await open();
  await write(() => {
    const known = changed.filter(note => notes.has(note.id));
    const added = changed.filter(note => !notes.has(note.id));
    if (added.length) notes.insert(added);
    for (const note of known) {
      notes.update(note.id, draft => void Object.assign(draft, note));
    }
  });
}

export async function remove(id: string) {
  const { notes, write } = await open();
  if (notes.has(id)) await write(() => notes.delete(id));
}

export async function clear() {
  const { notes, write } = await open();
  if (notes.size) await write(() => notes.delete([...notes.keys()]));
}

export const subscribe = (listener: () => void) => listeners.add(listener);

/* A page restored from the back button missed what other tabs did. */
addEventListener("pageshow", async event => {
  if (!event.persisted) return;
  const old = opening;
  opening = null;
  announce();
  (await old)?.db.close();
});
