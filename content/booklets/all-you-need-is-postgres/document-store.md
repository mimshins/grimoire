---
title: Document store
summary:
  How to keep data whose shape differs from row to row in Postgres, search it
  through an index, and refuse the documents that are wrong.
type: role
status: reviewed
tags: [postgresql, json, indexing, data-modeling]
last-verified: 2026-12-30
chapter: 6
terms:
  jsonb: "#one-dish-one-document"
  containment: "#a-question-in-the-shape-of-its-answer"
  jsonb_path_ops: "#two-ways-to-index-the-same-document"
  TOAST: "#one-digit-forty-kilobytes"
  hybrid schema: "#2-columns-for-what-you-filter-a-document-for-the-rest"
  promoted key: "#2-columns-for-what-you-filter-a-document-for-the-rest"
  JSON path: "#2-columns-for-what-you-filter-a-document-for-the-rest"
  JSON_TABLE: "#2-columns-for-what-you-filter-a-document-for-the-rest"
  lost update: "#selmas-peppers-and-rubens-sesame"
  JSON Schema: "#3-a-json-schema-checked-on-every-write"
  pg_jsonschema: "#3-a-json-schema-checked-on-every-write"
---

# Document store

## TL;DR

- Put data that differs from row to row in one `jsonb` column, next to ordinary
  columns for everything that every row has.
- Ask with `@>`, and index with `jsonb_path_ops`. It answers `@>` from a smaller
  index than the default operator class. It can't tell you whether a key exists,
  and it reads everything for a piece without a value.
- A key that you filter on all the time deserves a column. The planner knows
  nothing about `options ->> 'spice'`, and it guesses badly.
- A missing key looks the same as a "no". Use `CHECK` constraints to insist on
  the keys that somebody's health or money depends on, and on their values.
- Any change writes the whole document again. Keep documents small, and never
  write back one that you read a while ago without checking that it's the same.

## The problem

Selma wants to put an egg on her cheese pide. It costs 1.50 extra, her customers
have been asking for it, and she'd like it on the menu by the weekend.

Kofi picks up the ticket on a Wednesday morning and expects to be done before
lunch. An extra egg is a column on `menu_items`. He opens the table to see what
the others are called, and finds this:

```text
 spice              | smallint
 heat               | text
 noodle_firmness    | text
 gluten_free_base   | boolean
 with_egg           | boolean
 extra_egg_price    | numeric(10,2)
 egg_on_top         | text
 ...
```

There are 39 of them. Each was once somebody's reasonable request, and each took
a migration, a code review, and a release. An average dish uses three. Kofi asks
Ines which of the egg columns is the right one for Selma, and Ines says that it
depends on which part of the app is asking. The egg goes live the following
Tuesday, in a fourth column.

You don't have this table. Chapter 0 gave you a `menu_items` with five clean
columns, so you still get to decide how the sixth arrives.

Leyla, who runs the product, has forty more of these requests in a spreadsheet.
Somebody in the planning meeting says that this is what MongoDB is for, and they
have a point. What a customer can choose about a ramen has nothing in common
with what they can choose about a pizza. That _is_ a document. But the price is
a number that finance adds up, and two and a half million order lines point at
the dish by its `id`. Move the options out, and the egg lives in one database
and the pide in another, with a
[dual write](./premise-and-setup.md#one-order-seven-systems) between them.

```mermaid
flowchart LR
  accTitle: Menus before and after this chapter
  accDescr: Before, the menu service writes prices to Postgres and options to MongoDB. After, it writes both to one row in Postgres.
  subgraph Before
    M1[Menu service] -- "price" --> P1[(Postgres)]
    M1 -- "options" --> D1[(MongoDB)]
  end
  subgraph After
    M2[Menu service] -- "price and options" --> P2[(menu_items)]
  end
```

_Figure: A dish and its options change in one statement, so no reader sees half
of a menu change._

## Requirements

- A restaurant can offer something new without a migration or a release.
- Customers can search 40,000 dishes by diet, spice, and choice without a read
  of the whole table, and leave out what they're allergic to.
- A document that is wrong is refused. Above all, we never call a dish free of
  nuts because nobody said anything about nuts.
- Two people can edit the same dish without undoing each other's work.

We assume that a document is small, a few hundred bytes. It's read all day and
edited perhaps once a month. We also assume that nothing else in the database
has to point at a single egg. That last one is easy to overlook, and it decides
[when to stop](#when-to-leave-postgres).

## How it works

### One dish, one document

[`documents/options.sql`](./code/documents/options.sql) adds a column named
`options` and fills it with invented but believable content. It takes a few
seconds:

```sh
docker compose exec db psql -U delivery -q -f /code/documents/options.sql
```

Here is Selma's pide, before the egg, with a few line breaks taken out:

```sql
SELECT jsonb_pretty(options) FROM menu_items WHERE id = 32865;
```

```text
{
    "diet": ["vegetarian"],
    "spice": 0,
    "choices": [
        {
            "of": [
                {"name": "regular"},
                {"name": "large", "price": 3.90}
            ],
            "name": "size",
            "pick": "one"
        }
    ],
    "allergens": ["gluten", "milk"]
}
```

`spice` says how hot the dish is, from 0 to 3. `choices` holds the questions
that the app asks the customer, and each question has its offers. A ramen place
asks about noodles here, and a pizzeria about the crust. One restaurant in 29
never filled in the form, and all of its dishes have `NULL`.

The type is `jsonb`, and you should nearly always choose it over `json`. A
`json` column keeps the text exactly as it came and parses it again every time
you ask it something. A `jsonb` column stores the parsed form, which costs a
little on the way in, and it can be indexed.[^json] The price is that `jsonb`
remembers the content and forgets how you wrote it. Spaces, the order of the
keys, and duplicate keys are gone.[^json] You can see it above. The script wrote
the allergens first, and they came back last.

That's why `choices` is an array and not an object with the keys `size` and
`crust`. The restaurant cares which question comes first, and an array keeps its
order.

### A question in the shape of its answer

You could take a document apart to look inside, with `->` for a part and `->>`
for a part as text. For searching there is something better. The operator `@>`
asks whether one document contains another, so you write down the piece that you
are looking for:

```sql
SELECT count(*) FROM menu_items
WHERE options @> '{"choices": [
  {"name": "crust", "of": [{"name": "gluten-free"}]}
]}';
```

```text
 count
-------
   338
```

This is _containment_. The piece must have the same structure as the document,
and everything it doesn't mention is ignored. The order of an array doesn't
matter, nor does what else is in it.[^json] So this finds every dish with a
gluten-free crust, whether that's the first offer or the third.

The structure is where people slip. Leave out one pair of square brackets, as in
`{"choices": {"name": "crust"}}`, and you're asking for documents in which
`choices` is an object. There are none. You get zero rows and no error, and you
will look for the mistake in the data first.

### Two ways to index the same document

A B-tree sorts whole values, and whole documents are rarely what you're looking
for. A
[GIN index](./indexes-explain-optimization.md#five-shapes-besides-the-b-tree)
goes the other way round. It takes each document apart, and keeps for every part
the list of rows that have it. What counts as a part is up to the operator
class, and `jsonb` has two.

```text What the two operator classes store for the same small document
 {"diet": ["vegan"], "choices": [{"name": "crust"}]}

 jsonb_ops                       jsonb_path_ops
 ┌─────────┬──────────────┐      ┌─────────────────────────┬───────────┐
 │ diet    │ rows with it │      │ hash(diet,vegan)        │ rows with │
 │ vegan   │      "       │      │ hash(choices,name,crust)│    it     │
 │ choices │      "       │      └─────────────────────────┴───────────┘
 │ name    │      "       │
 │ crust   │      "       │
 └─────────┴──────────────┘
```

_Figure: The default class knows the words, and `jsonb_path_ops` knows where
they stood._

The default, `jsonb_ops`, makes one entry for each key and each value. To find a
crust, it fetches the rows with `choices`, those with `name`, and those with
`crust`, and works out which ones have them all. The first two lists cover
nearly the entire menu. `jsonb_path_ops` makes one entry for each value, a hash
of the value together with the keys that lead to it. It goes straight to the one
short list.[^json]

Build both and compare:

```sql
BEGIN;
CREATE INDEX options_ops  ON menu_items USING gin (options);
CREATE INDEX options_path ON menu_items USING gin (options jsonb_path_ops);
SELECT pg_size_pretty(pg_relation_size('options_ops'))  AS jsonb_ops,
       pg_size_pretty(pg_relation_size('options_path')) AS jsonb_path_ops;
ROLLBACK;
```

|                                               | `jsonb_ops` | `jsonb_path_ops` |
| --------------------------------------------- | ----------- | ---------------- |
| Size on our menu                              | 1272 kB     | 888 kB           |
| Index pages for the crust                     | 42          | 6                |
| Index pages for "any egg"                     | 40          | 4                |
| `@>`, `@?`, and `@@`                          | yes         | yes              |
| `?`: does this key exist?                     | yes         | no               |
| Finds `{"diet": {}}`, a piece without a value | yes         | reads everything |

The page counts are from `EXPLAIN ANALYZE`, with one of the two indexes in place
at a time. Use `jsonb_path_ops`. What it can't do at all is tell you whether a
key exists at the top level, which is what `?` asks.[^json] In production that
question comes from a developer, who can wait for a sequential scan. Customers
ask for values.

### One digit, forty kilobytes

To Postgres, a document is one value in one column. There is no such thing as
updating a part of it. `jsonb_set` looks as if it did that, but it builds a
complete new document, and the row gets a new version as after any other
`UPDATE`.

For a few hundred bytes this is fine, because a new version copies the whole row
anyway. The picture changes when a row grows beyond about 2 kB. Postgres then
compresses the large values, and if that isn't enough, it cuts them into chunks
and moves them to a second table that belongs to the first. This is TOAST, from
[chapter 5](./internals.md). An update that leaves such a value alone doesn't
touch the chunks.[^toast] An update that changes it writes them all.

Suppose a caterer puts his whole catalog into the choices of one dish, 2,000
offers. [`one-digit.sql`](./code/documents/one-digit.sql) builds that document
and then makes two small changes to the row, first to the price beside the
document, and then to one digit inside it:

```text
UPDATE catering SET price = 26.00 WHERE id = 1;

 Update on catering (actual rows=0.00 loops=1)
   Buffers: shared hit=4
   WAL: records=2 bytes=129

UPDATE catering SET options = jsonb_set(options, '{spice}', '2') WHERE id = 1;

 Update on catering (actual rows=0.00 loops=1)
   Buffers: shared hit=87 dirtied=5 written=5
   WAL: records=62 bytes=43604
```

The document is 125 kB of text, and 40 kB after compression. Changing the price
wrote 129 bytes to the write-ahead log. Changing `spice` from 1 to 2 wrote
43,604. A standby receives all of it, and vacuum has the old chunks to clean up.
If your application counts clicks inside this document, a thousand clicks write
about 44 MB of log. You have found a very expensive way to add one.

> [!NOTE]
> PG 19: new values are compressed with `lz4` by default, where 18 uses
> `pglz`.[^pg19] That can make for fewer chunks. An update still rewrites every
> one of them.

## Three solutions

### 1. One column and one index

You have the column. Add the index:

```sql
CREATE INDEX menu_items_options_idx ON menu_items
  USING gin (options jsonb_path_ops);
```

That's the whole solution, and Selma can have her egg:

```sql
UPDATE menu_items
SET options = jsonb_set(options, '{choices}', options -> 'choices' ||
  '{"name": "extras", "pick": "any", "of": [{"name": "egg", "price": 1.50}]}')
WHERE id = 32865;
```

That took neither a migration nor a release. The app draws whatever questions it
finds in `choices`, so the egg shows up on the menu by itself. And a customer
who wants an egg on something can search for it:

```sql
EXPLAIN ANALYZE
SELECT id, name, price FROM menu_items
WHERE options @> '{"choices": [{"of": [{"name": "egg"}]}]}';
```

```text
 Bitmap Heap Scan on menu_items (cost=... rows=2808) (actual ... rows=2366.00)
   Recheck Cond: (options @> '{"choices": [{"of": [{"name": "egg"}]}]}'::jsonb)
   Heap Blocks: exact=967
   Buffers: shared hit=972
   ->  Bitmap Index Scan on menu_items_options_idx (... rows=2366.00 loops=1)
         Index Cond: (options @> '{"choices": [{"of": [{"name": "egg"}]}]}'...)
         Buffers: shared hit=5
```

Read it from the inside. Five pages of the index were enough to list the 2,366
dishes that offer an egg, Selma's among them. The other 967 pages are the dishes
themselves, spread over the whole table. Your estimates can be some way off
ours, here and below, because `ANALYZE` looks at a random sample.

For a prototype, ship this and go home. In production, sooner or later, a
restaurant imports its menu from a spreadsheet, and the header of one column is
spelled wrong. We'll do that to Selma's baklava, which is mostly pistachios, and
undo it afterwards:

```sql
BEGIN;
UPDATE menu_items
SET options = '{"alergens": ["gluten", "milk", "nuts"], "diet": ["vegetarian"]}'
WHERE id = 32877;

-- Which desserts can I eat with a nut allergy?
SELECT id, name FROM menu_items
WHERE restaurant_id = 1644 AND name IN ('Baklava', 'Kunefe')
  AND NOT options @> '{"allergens": ["nuts"]}';
ROLLBACK;
```

```text
  id   |  name
-------+---------
 32877 | Baklava
```

The query is correct. The baklava's document doesn't say that it contains nuts,
so it's on the list for people who can't eat nuts. A column would have refused
the misspelled name. A document takes anything, and the absence of a key looks
exactly like good news.

Notice who didn't get into trouble: the dishes with `NULL` in `options`. For
them the condition is
[unknown](./reading-queries.md#null-and-the-courier-who-is-not-courier-7), and
`WHERE` drops what is unknown. `NULL` says that nobody has told us.
`{"allergens": []}` says that somebody looked and found none. Keep the two
apart, and don't give this column a default of `'{}'`, which is neither.

No index helps with the `NOT`. This query is quick because it asks about one
restaurant. For the whole city, combine it with something that the index can
find, such as a diet or a choice, and let the allergens filter what's left.

### 2. Columns for what you filter, a document for the rest

The version for production is a _hybrid schema_. What every dish has, and what
other parts of the system rely on, stays in columns. The document holds what
differs. We've had half of it from the start, because nobody ever thought of
putting the price in there.

```text One row of menu_items: typed columns on the left, one document on the right
 columns                                 document
┌───────────────┬─────────────────┐     ┌─────────────────────────────────┐
│ id            │ 32865           │     │ allergens   must be there       │
│ restaurant_id │ 1644            │     │ diet        optional            │
│ name          │ Cheese pide     │     │ spice       0 to 3 ───┐         │
│ price         │ 11.00           │     │ choices     anything  │         │
│ spice         │ 0  <────────────┼─────┼───────────────────────┘         │
└───────────────┴─────────────────┘     └─────────────────────────────────┘
```

_Figure: The database is strict about the few keys it relies on, and leaves the
choices to the restaurants._

**The rules** come first, and they are `CHECK` constraints:

```sql
ALTER TABLE menu_items
  ADD CONSTRAINT options_keys CHECK (
    options - ARRAY['allergens', 'diet', 'spice', 'choices'] = '{}'),
  ADD CONSTRAINT options_allergens CHECK (
    options IS NULL
    OR coalesce(jsonb_typeof(options -> 'allergens'), 'missing') = 'array'),
  ADD CONSTRAINT options_allergen_names CHECK (
    options -> 'allergens' <@ '["celery", "egg", "fish", "gluten", "milk",
      "mustard", "nuts", "sesame", "shellfish", "soy"]'),
  ADD CONSTRAINT options_prices CHECK (
    NOT options @? '$.choices[*].of[*]
                    ? (@.price.type() <> "number" || @.price < 0)');
```

The first one removes the keys we know and insists that nothing is left, which
catches every misspelled key at the top. The second is about the nuts, and it
has a `coalesce` in it for a reason. A constraint passes when its condition is
true, and also when it is `NULL`.[^check] Without the `coalesce`, a document
with no `allergens` at all would give `NULL` and be welcomed in.

Whoever misspells a header will misspell a value, too, and a dish with `"nut"`
is on the wrong list just the same. So the third rule asks whether the array is
contained in the list of names we know. That list costs us a migration for every
new allergen, and here we want one. We have no such rule for `diet`. A
misspelled diet hides a dish from people who could eat it, which is bad for
business and nothing worse.

The fourth is written in _JSON path_, a small language for pointing into
documents. Read `$.choices[*].of[*]` as "every offer of every choice". The part
after the question mark is a filter, with `@` for the offer at hand. It also
asks for the type, because `"1.50"` in quotes is a string. A string can't be
compared with 0, so the comparison alone would let it through.

Try the spreadsheet again:

```sql
UPDATE menu_items
SET options = '{"alergens": ["gluten", "milk", "nuts"], "diet": ["vegetarian"]}'
WHERE id = 32877;
```

```text
ERROR:  new row for relation "menu_items" violates check constraint
        "options_allergens"
DETAIL:  Failing row contains (32877, 1644, Baklava, ...
```

This document breaks the first two rules, and Postgres reports one of them.

JSON path is also how you ask what containment can't express, such as anything
with `<`. "An egg for less than 1.50" is this, and the same index serves it:

```sql
EXPLAIN ANALYZE
SELECT id, name FROM menu_items
WHERE options @? '$.choices[*].of[*] ? (@.name == "egg" && @.price < 1.50)';
```

```text
 Bitmap Heap Scan on menu_items (cost=... rows=1021) (actual ... rows=750.00)
   Rows Removed by Index Recheck: 1616
   Heap Blocks: exact=967
   Buffers: shared hit=972
   ->  Bitmap Index Scan on menu_items_options_idx (... rows=2366.00 loops=1)
```

The index can only use the `==` part.[^json] It delivered every dish with an
egg, and `Rows Removed by Index Recheck` counts those that turned out to be too
expensive. That's a good trade as long as the equality is the selective half.

When you'd like rows and not a document, for a report or for an invoice, let
`JSON_TABLE` take it apart. It has been there since version 17:[^release17]

```sql
SELECT d.choice, d.pick, d.offer, d.adds
FROM menu_items AS m
CROSS JOIN JSON_TABLE(m.options, '$.choices[*]' COLUMNS (
  choice text PATH '$.name',
  pick   text PATH '$.pick',
  NESTED PATH '$.of[*]' COLUMNS (
    offer text           PATH '$.name',
    adds  numeric(10, 2) PATH '$.price' DEFAULT 0 ON EMPTY
  )
)) AS d
WHERE m.id = 32865;
```

```text
 choice | pick |  offer  | adds
--------+------+---------+------
 size   | one  | regular | 0.00
 size   | one  | large   | 3.90
 extras | any  | egg     | 1.50
```

There's the egg, a row with a proper `numeric` in it.

**The planner is the reason for the `spice` column.** So far, `spice` is only a
key. Leyla wants to know how often each vegan dish without any heat has been
sold. This is the query with the key still in the document. We turn off parallel
workers to keep the plan short:

```sql
SET max_parallel_workers_per_gather = 0;

EXPLAIN ANALYZE
SELECT m.id, sum(i.quantity) AS sold
FROM menu_items AS m
JOIN order_items AS i ON i.menu_item_id = m.id
WHERE m.options @> '{"diet": ["vegan"]}' AND m.options ->> 'spice' = '0'
GROUP BY m.id;
```

```text
 GroupAggregate (cost=... rows=52) (actual ... rows=7340.00 loops=1)
   Buffers: shared hit=1865 read=19655, temp read=1115 written=1121
   ->  Sort (cost=... rows=3249) (actual ... rows=454808.00 loops=1)
         Sort Method: external merge  Disk: 8920kB
         ->  Hash Join (cost=... rows=3249) (actual ... rows=454808.00 loops=1)
               ->  Seq Scan on order_items i (... rows=2499595.00 loops=1)
               ->  Hash (cost=... rows=52) (actual ... rows=7340.00 loops=1)
                     ->  Bitmap Heap Scan on menu_items m
                           (cost=... rows=52) (actual ... rows=7340.00 loops=1)
                           Recheck Cond: (options @> '{"diet": ["vegan"]}'...)
                           Filter: ((options ->> 'spice'::text) = '0'::text)
                           Rows Removed by Filter: 3095
```

Look for the line with `Filter`. Postgres expected 52 dishes and got 7,340. The
mistake travels up from there. A sort of 3,249 order lines would have been
nothing. It was 454,808 of them, they didn't fit into the memory for a sort, and
9 MB went to disk.

`ANALYZE` collects statistics about columns, and `options ->> 'spice'` isn't
one. For an expression it has never seen, the planner assumes that `=` matches
0.5% of the rows.[^createstats] On 40,000 dishes that's 200, whatever you
compare with. In fact 24,728 of them are mild.

`@>` does better than its reputation. For a constant, the planner tries the
operator on the sample of documents that `ANALYZE` kept, and counts the
hits.[^selfuncs] That's why it expected 10,311 vegan dishes, in a part of the
plan that we cut, and there are 10,435. The good guess was then spoiled by the
blind one, because 0.5% of 10,311 is the 52 in the plan. `@>` doesn't help with
"at most 1", though, and it doesn't help when the documents are so large or so
different that the sample says little.

So a key that you filter on every day gets promoted to a column. It can stay in
the document, and Postgres can keep the two in step:

```sql
ALTER TABLE menu_items ADD COLUMN spice smallint
  GENERATED ALWAYS AS ((options ->> 'spice')::smallint) STORED;
ANALYZE menu_items;

EXPLAIN ANALYZE
SELECT m.id, sum(i.quantity) AS sold
FROM menu_items AS m
JOIN order_items AS i ON i.menu_item_id = m.id
WHERE m.options @> '{"diet": ["vegan"]}' AND m.spice = 0
GROUP BY m.id;

RESET max_parallel_workers_per_gather;
```

```text
 HashAggregate (cost=... rows=6484) (actual ... rows=7340.00 loops=1)
   Batches: 1  Memory Usage: 793kB
   Buffers: shared hit=1990 read=19561
   ->  Hash Join (cost=... rows=405184) (actual ... rows=454808.00 loops=1)
         ->  Seq Scan on order_items i (... rows=2499595.00 loops=1)
         ->  Hash (cost=... rows=6484) (actual ... rows=7340.00 loops=1)
               ->  Bitmap Heap Scan on menu_items m
                     (cost=... rows=6484) (actual ... rows=7340.00 loops=1)
                     Filter: (spice = 0)
```

The estimate is 6,484 now, against 7,340 dishes in fact. Knowing how much is
coming, Postgres adds up in a hash table of 793 kB, and nothing is sorted or
spilled.

`STORED` is needed. The default kind of generated column in 18 is `VIRTUAL`,
which is computed when you read it.[^generated] Such a column never has
statistics,[^altertable] and Postgres 18 refuses to index it.[^indexcmds] The
price of `STORED` is that adding the column rewrites the table under a
lock.[^altertable] That's a moment for 40,000 dishes and an outage for a hundred
million, where you'd add an ordinary column and fill it in batches, as in
[chapter 3](./writing-data-and-schemas.md).

If the estimate is all you're missing, `CREATE STATISTICS` on the expression
gives it to you without a column.[^createstats] An index on the expression, as
in [chapter 4](./indexes-explain-optimization.md), does that too, and also finds
the rare values. We prefer the column because it's easier to read, in every
query and in this rule:

```sql
ALTER TABLE menu_items ADD CONSTRAINT options_spice CHECK (
  jsonb_typeof(options -> 'spice') = 'number' AND spice BETWEEN 0 AND 3);
```

A document without `spice` gives `NULL` here and may pass, which is what we want
this time. One that says `"hot"` doesn't even get this far, because the cast in
the generated column fails first.

#### The same document in Go

In the application the document is a struct, and pgx converts it in both
directions:

```go
type Options struct {
	Allergens []string `json:"allergens"`
	Diet      []string `json:"diet,omitzero"`
	Spice     *int16   `json:"spice,omitzero"`
	Choices   []Choice `json:"choices,omitzero"`
}

type Offer struct {
	Name  string      `json:"name"`
	Price json.Number `json:"price,omitzero"`
}
```

`Allergens` has no `omitzero`. If a programmer forgets to set it, the key is
written as `null`, and `options_allergen_names` turns the document away, as
`null` isn't contained in the list. `Price` is a `json.Number`, which keeps the
digits as they are. A `float64` would do for drawing the menu, but not for
money.

#### Selma's peppers and Ruben's sesame

The menu editor loads the document, somebody thinks for ten minutes, and the
editor saves it. That's harmless until two people do it at once. Ruben in
support has a customer on the phone who had a bad evening, and it turns out that
there's sesame on Selma's pide. He opens the dish and adds the allergen. Selma
has had the same dish open on her phone all along. She adds peppers, and presses
save.

[`cmd/two-editors`](./code/cmd/two-editors/main.go) plays it through, first the
way most editors are written:

```text
$ go run ./cmd/two-editors
Write the whole document:
  Ruben adds sesame: saved
  Selma adds peppers: saved
  allergens now:     [gluten milk]

Write it if it's still the one you read:
  Ruben adds sesame: saved
  Selma adds peppers: the options changed since they were read
  allergens now:     [gluten milk sesame]
```

Selma's save contained the whole document, including the allergens as they were
when she opened it. Ruben's sesame is gone, both of them saw "saved", and no
error was logged anywhere. It's the lost update of chapter 3, with a document
this time. Between columns, it takes two people who change the same one. Here,
everything about the dish _is_ the same one.

The second half shows the cure. `Save` sends the document that was read along
with the new one, and writes only if the row still holds it:

```sql
UPDATE menu_items SET options = $3
WHERE id = $1 AND options IS NOT DISTINCT FROM $2;
```

If somebody was faster, this changes no row, and
[`Save`](./code/documents/documents.go) returns `ErrChanged`. The editor then
shows Selma the new version, and asks her to add the peppers again. You don't
need a version column for this, since two `jsonb` values are equal when their
content is.

There is a second cure for changes that a program makes, and it's even shorter.
Don't read the document at all. Say what should happen to it:

```sql
UPDATE menu_items
SET options = jsonb_set(options, '{allergens}',
                        options -> 'allergens' || '["sesame"]')
WHERE id = 32865 AND NOT options @> '{"allergens": ["sesame"]}';
```

Two of these at the same moment don't lose anything. The second waits for the
row, and Postgres then applies its change to the version that the first one
left.[^isolation] It checks the last line against that version again, so the
sesame isn't added twice.

Do look at the number of rows, though. `UPDATE 0` means that the sesame was
already there, or that the dish has `NULL` for its options, because then the
last line is `NULL` as well. With the `id` alone you would get `UPDATE 1` and
still no sesame, since `jsonb_set` can't change a document that doesn't exist.
Somebody has to fill in that dish first, and the program should say so.

### 3. A JSON Schema, checked on every write

Our rules stop at a certain depth. This one gets through all of them:

```json
{
  "allergens": [],
  "choices": [
    { "name": "extras", "pick": "any", "of": [{ "name": "egg", "prise": 1.5 }] }
  ]
}
```

`prise` isn't a price, so the egg is free. You could write a sixth `CHECK` for
this, and a seventh for `pick`. At some point you're describing the shape of a
document in a language that wasn't made for it. JSON Schema was.
[`options.schema.json`](./code/documents/options.schema.json) describes our
document in it, down to the list of known allergens. The part about an offer
reads like this:

```json
{
  "type": "object",
  "required": ["name"],
  "additionalProperties": false,
  "properties": {
    "name": { "type": "string", "minLength": 1 },
    "price": { "type": "number", "minimum": 0 }
  }
}
```

The extension [pg_jsonschema](https://github.com/supabase/pg_jsonschema), by
Supabase, checks a document against such a schema with one function, and a
function can stand in a `CHECK`. You need the image with the extensions here,
which takes a while to build the first time:

```sh
docker compose -f compose.yaml -f compose.extensions.yaml up -d --build --wait
```

In `psql`, load the file into a variable and add the constraint. `NOT VALID` and
`VALIDATE` are the two steps from chapter 3 that keep the menu editable
meanwhile:

```sql
\set schema `cat /code/documents/options.schema.json`
CREATE EXTENSION pg_jsonschema WITH SCHEMA public;

ALTER TABLE menu_items ADD CONSTRAINT options_schema
  CHECK (jsonb_matches_schema(:'schema', options)) NOT VALID;
ALTER TABLE menu_items VALIDATE CONSTRAINT options_schema;
```

Better still, the extension can say what's wrong, in words that you could show
to a restaurant:

```sql
SELECT unnest(jsonschema_validation_errors(:'schema',
  '{"alergens": [], "spice": 5, "choices": [{"name": "extras",
    "pick": "any", "of": [{"name": "egg", "prise": 1.50}]}]}')) AS error;
```

```text
                               error
-------------------------------------------------------------------
 Additional properties are not allowed ('prise' was unexpected)
 5 is greater than the maximum of 3
 Additional properties are not allowed ('alergens' was unexpected)
 "allergens" is a required property
```

A `CHECK` only names the constraint that failed, so this alone may be worth the
installation. You also get the rules as a file, and the same file can validate
the form in the browser.

It isn't free. We copied the 38,640 documents five times into an empty table
with no rules, into one with our five constraints and the generated column, and
into one with the schema:

```chart
type: bar
title: Time to insert the same documents under different rules
subtitle: Relative to a table without rules, middle of five runs, no indexes
unit: "×"
labels: ["No rules", "Five CHECK constraints", "JSON Schema"]
series:
  - name: Insert time
    values: [1, 4.4, 72]
source: Our run of `code/documents/validation-cost.sql`, PostgreSQL 18.7 and pg_jsonschema 0.3.4 in Docker with one CPU of an Apple M4 Pro.
```

_Figure: Version 0.3.4 prepares the schema again for every row, and that's most
of the bill._

Before you strike it off the list, look at what it means per row. It came to
about 22 microseconds. When Selma presses save, nobody will ever notice. When
you import ten million documents, it's close to four minutes. The development
version already has a `jsonschema` type that prepares the schema only once, and
the project's own measurement puts it about four times ahead of the function we
used.[^pgjs] It wasn't in a release at the time of writing.

A schema can contain spelling mistakes, too. Ask `jsonschema_is_valid` about
`{"propertis": {}}`, and it says yes. An unknown word is ignored, and a schema
made of them forbids nothing. Keep three or four bad documents in your tests,
and check that they are still refused.

## Comparison

|                         | One column       | Hybrid with `CHECK`              | JSON Schema                    |
| ----------------------- | ---------------- | -------------------------------- | ------------------------------ |
| New kind of choice      | just save it     | just save it                     | just save it                   |
| New key at the top      | just save it     | replace a constraint             | replace a constraint           |
| Wrong document          | accepted         | refused, for the rules you wrote | refused, at any depth          |
| What the error says     | nothing          | name of the constraint           | every problem, in words        |
| Daily filter on one key | a blind estimate | a promoted column                | a promoted column              |
| Insert cost, no index   | 1×               | 4.4×                             | 72×                            |
| Where it runs           | anywhere         | anywhere                         | where the extension is offered |

All three write the whole document on every change, and all three commit it
together with the rest of the row.

## Recommendation

Build the hybrid. Begin with one `jsonb` column, the `jsonb_path_ops` index, and
the first three constraints: one for the known keys, one for the key that must
never be missing, and one for the values it can have. They are short, and they
keep the baklava off the wrong list. Promote a key when a query needs it, and
not because it might.

Add pg_jsonschema when documents come from people you don't control, or when the
nesting goes deeper than you can hold in your head. Its cost is per write, and
menus are read far more than they're written. If your provider doesn't have the
extension, validate with the same schema file in the application and keep the
constraints as the last line of defense.

The bare column is right for data that you store on somebody else's behalf and
never look into, such as the raw answer of a payment provider.

## Failure modes

**An update that empties the document.** Remember how Selma got her egg. Do the
same for her ayran, which has no `choices` yet:

```sql
BEGIN;
UPDATE menu_items
SET options = jsonb_set(options, '{choices}', options -> 'choices' ||
  '{"name": "extras", "pick": "any", "of": [{"name": "mint"}]}')
WHERE id = 32879
RETURNING old.options AS before, new.options AS after;
ROLLBACK;
```

```text
 before | {"diet": ["vegetarian"], "spice": 0, "allergens": ["milk"]}
 after  |
```

> [!WARNING]
> `jsonb_set` returns `NULL` when the new value is `NULL`, and your `UPDATE`
> then replaces the entire document with it. Write
> `coalesce(options -> 'choices', '[]') || …` whenever the key may be missing. A
> document that is `NULL` stays `NULL`, whatever you put into it.

No constraint catches this, since `NULL` is allowed. If every row of yours must
have a document, declare the column `NOT NULL`, and the accident becomes an
error.

**A release that forgets a key.** Next month the document gets a fifth key,
`kitchen_note`. One server still runs last week's code. It reads a dish into the
old struct, where that key has no field, and Go drops it without a word. With a
plain `UPDATE`, the server would write the dish back without its note. `Save`
notices, though perhaps not in the way you'd expect. The document it read isn't
equal to the one in the table, so it refuses to touch it. The note is safe, and
Selma is asked to add her peppers again, and again, until that server is gone.
Release the code that knows a key everywhere before the code that writes it.

**A document that never stops growing.** Choices are bounded by what fits on a
menu. An array called `history` isn't. Each entry rewrites all the entries
before it, and one day an edit writes megabytes. Anything that grows with time
is a table. If you don't trust the others to remember,
`CHECK (octet_length(options::text) < 20000)` will.

## Observe it

Begin with what is really in there. This lists each top-level key, and it finds
the promotion candidates as well as the strange ones:

```sql
SELECT k.key, count(*) AS dishes,
       count(DISTINCT m.restaurant_id) AS restaurants,
       string_agg(DISTINCT jsonb_typeof(m.options -> k.key), ', ') AS types
FROM menu_items AS m
CROSS JOIN LATERAL jsonb_object_keys(m.options) AS k (key)
GROUP BY k.key
ORDER BY dishes DESC, k.key;
```

```text
    key    | dishes | restaurants | types
-----------+--------+-------------+--------
 allergens |  38640 |        1932 | array
 spice     |  38640 |        1932 | number
 choices   |  34296 |        1932 | array
 diet      |  21256 |        1932 | array
```

A key with two types is a bug that hasn't been reported yet. A key used by a
single restaurant is either a typo or your next feature.

Then watch the size. The largest document tells you more than the average:

```sql
SELECT percentile_disc(ARRAY[0.5, 0.99, 1.0])
         WITHIN GROUP (ORDER BY pg_column_size(options)) AS bytes,
       count(*) FILTER (WHERE pg_column_size(options) > 2000) AS near_toast
FROM menu_items;
```

```text
     bytes     | near_toast
---------------+------------
 {274,602,634} |          0
```

The last thing to watch is particular to GIN. One document can mean ten entries
in ten places of the index. So Postgres first puts them on an unsorted _pending
list_, and files them when autovacuum vacuums or analyzes the table, or when the
list gets too long. Until then, every search reads the list from start to
end.[^gin] Edit the menus of every twentieth restaurant at once, and look:

```sql
CREATE EXTENSION IF NOT EXISTS pgstattuple;
VACUUM menu_items;

BEGIN;
UPDATE menu_items SET options = jsonb_set(options, '{spice}', '1')
WHERE restaurant_id % 20 = 0 AND options IS NOT NULL;

SELECT pending_pages, pending_tuples
FROM pgstatginindex('menu_items_options_idx');

EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF)
SELECT id FROM menu_items WHERE options @> '{"spice": 3}';
ROLLBACK;
```

```text
 pending_pages | pending_tuples
---------------+----------------
            50 |           1940

 Bitmap Heap Scan on menu_items (actual rows=1547.00 loops=1)
   ->  Bitmap Index Scan on menu_items_options_idx (actual rows=1547.00 loops=1)
         Buffers: shared hit=53
```

Before the update, the same search read 3 pages of the index. A single waiting
entry was also the fifth page in our search for eggs, right after Selma got
hers. The slowdown passes, but if your updates come in waves and your searches
must be steady, create the index `WITH (fastupdate = off)` and let each writer
do its own filing. The function is reserved for superusers and members of
`pg_stat_scan_tables`,[^pgstattuple] so give your monitoring user that role.

You've changed a few dishes along the way.
[`documents/schema.sql`](./code/documents/schema.sql) brings back the original
documents, and leaves you with everything that solution 2 has built.

## When to leave Postgres

The first way out leads to another table, and most people who leave should take
it. Sooner or later Selma runs out of eggs, and somebody wants to know how many
were sold. Now a stock count and an order line have to point at an offer. A
document has no foreign keys, so nothing stops the offer from disappearing under
them. Make a table `offers`, with an `id` and a price, and keep the document for
the things that nobody points at.

A document database is worth its operating cost in a rarer situation:

- Nearly everything you have is a document, each is read and written on its own,
  and you never join.
- The writes exceed what one primary can take, and there's a natural key to
  spread them by. MongoDB distributes a collection across machines for
  you.[^mongosharding] Postgres doesn't do that by itself. You'd add an
  extension such as Citus,[^citus] or build it.
- Your WAL is mostly large documents that change a little at a time.
  `pg_stat_statements` counts `wal_bytes` for each statement, so you can
  check.[^pgss] Try to cut the documents into rows first. If you can't, measure
  the other database with your own updates before you believe it does better.

Size alone isn't a reason. MongoDB limits a document to 16 MiB,[^mongolimits] so
one that never stops growing has to be split there too. Nor is "we need to
change a document atomically", since both do that for a single
one.[^mongoatomic]

If you do go, don't move the menu in one weekend. Let every change of `options`
write an event in its own transaction, as in [chapter 8](./event-bus.md), and
have a consumer copy the document to the new store. Compare the two for a while.
Then move the reads, and the writes last. The `id` and the price stay where the
orders are.

## Cheat sheet

| You want to                         | Do this                                                               |
| ----------------------------------- | --------------------------------------------------------------------- |
| Store it                            | `jsonb`, next to real columns, `NULL` for "nobody told us"            |
| Find documents that contain a piece | `options @> '{"diet": ["vegan"]}'`                                    |
| Compare a number inside             | `options @? '$.choices[*].of[*] ? (@.price < 2)'`                     |
| Index `@>`, and `==` inside `@?`    | `USING gin (options jsonb_path_ops)`                                  |
| Index "does the key exist"          | `USING gin (options)`                                                 |
| Get one value                       | `options ->> 'key'`, or `JSON_VALUE(options, '$.key' RETURNING int)`  |
| Turn an array into rows             | `JSON_TABLE(options, '$.choices[*]' COLUMNS (…))`                     |
| Change one key                      | `jsonb_set(options, '{key}', value)`, and `value` must not be `NULL`  |
| Remove a key                        | `options - 'key'`                                                     |
| Filter on a key every day           | `ADD COLUMN … GENERATED ALWAYS AS (…) STORED`                         |
| Forbid unknown keys                 | `CHECK (options - ARRAY['a', 'b'] = '{}')`                            |
| Insist on a key                     | `CHECK (coalesce(jsonb_typeof(options -> 'a'), 'missing') = 'array')` |
| Save an edited document             | `UPDATE … WHERE id = $1 AND options IS NOT DISTINCT FROM $2`          |

## Self-check

Answers are in [appendix A](./solutions.md).

1. A dish has no `allergens` key. What does
   `NOT options @> '{"allergens": ["nuts"]}'` return for it, and what does it
   return for a dish whose `options` is `NULL`?
2. Why can an index with `jsonb_path_ops` answer `@>` but not `?`?
3. Changing the price of the caterer's platter wrote 129 bytes, and changing its
   spice wrote hundreds of times more. Both change one number in one row. What's
   the difference?
4. You filter 40,000 dishes on a key that nobody has used before, and the
   planner estimates exactly 200 rows. How much does it know?
5. `Save` compares the entire old document and writes the entire new one. What
   goes wrong if you let it compare only the keys that the editor changed?

## Exercises

1. **Easy.** Find the vegetarian dishes with a spice level of 2 or more that
   offer jalapenos. Use the index for as much of it as you can, and show in the
   plan that it was used.
2. **Easy.** A colleague looks for dishes with a choice of noodles, and gets
   everything from pizza to baklava:
   `WHERE options @? '$.choices[*].name == "noodles"'`. Repair it in two ways.
3. **Medium.** Where in the city is an egg cheapest, and where is it most
   expensive? Answer with `JSON_TABLE`.
4. **Medium.** Lose an update by hand. Open two `psql` sessions, read the
   options of dish 32865 in both, and write a whole document back from each.
   Then repair it twice: once by comparing, and once without reading first.
5. **Medium.** This constraint is supposed to make sure that the allergens are
   listed: `CHECK (jsonb_array_length(options -> 'allergens') >= 0)`. Write two
   bad documents, one that it accepts and one that it refuses for the wrong
   reason. Then repair it.
6. **Hard.** Selma raises the price of every `large` on her menu by 0.50. Do it
   in one statement that leaves all other offers, and their order, as they were.
7. **Hard.** The egg on the pide is an allergen, and the document doesn't say
   so. Count the dishes that offer an egg without listing it. Then change the
   format so that an offer can have allergens of its own, change the constraints
   or the schema to match, and rewrite the search for people who can't eat eggs.
   Decide what it should do with a dish that is safe as long as you don't order
   the extra.

## Mini-project

Give customers a menu search. Write an HTTP endpoint in Go that accepts any
combination of these filters: diets the dish must fit, allergens it must not
have, a maximum spice level, one choice with one offer such as `crust` and
`gluten-free`, and a restaurant. Use one SQL statement with parameters. Build
the documents for `@>` with `json.Marshal`, never by gluing strings together.

It's done when these four hold:

- A dish whose options are `NULL` never appears once an allergen is excluded.
- A search for `crust` with `gluten-free` doesn't find a dish that has a crust
  and, in another choice, gluten-free bread. Make such a dish and try it.
- An offer named `"); DROP TABLE menu_items; --` returns no rows and does no
  harm.
- `EXPLAIN` shows the GIN index for a search by choice.

If you still have the evening, add a list of the choices on the result page with
the number of dishes for each, so that customers can see what there is to filter
by.

## Sources

[^json]:
    PostgreSQL Global Development Group,
    [_JSON Types_](https://www.postgresql.org/docs/18/datatype-json.html),
    PostgreSQL 18 Documentation, 2025.

[^toast]:
    PostgreSQL Global Development Group,
    [_TOAST_](https://www.postgresql.org/docs/18/storage-toast.html), PostgreSQL
    18 Documentation, 2025.

[^pg19]:
    PostgreSQL Global Development Group,
    [_Release 19_](https://www.postgresql.org/docs/19/release-19.html),
    PostgreSQL 19 Documentation, 2026.

[^createstats]:
    PostgreSQL Global Development Group,
    [_CREATE STATISTICS_](https://www.postgresql.org/docs/18/sql-createstatistics.html),
    PostgreSQL 18 Documentation, 2025.

[^selfuncs]:
    PostgreSQL Global Development Group,
    [_selfuncs.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/utils/adt/selfuncs.c),
    function `generic_restriction_selectivity`, PostgreSQL 18 source code, 2025.

[^indexcmds]:
    PostgreSQL Global Development Group,
    [_indexcmds.c_](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/commands/indexcmds.c),
    function `DefineIndex`, PostgreSQL 18 source code, 2025.

[^altertable]:
    PostgreSQL Global Development Group,
    [_ALTER TABLE_](https://www.postgresql.org/docs/18/sql-altertable.html),
    sections "Description" and "Notes", PostgreSQL 18 Documentation, 2025.

[^release17]:
    PostgreSQL Global Development Group,
    [_Release 17_](https://www.postgresql.org/docs/17/release-17.html),
    PostgreSQL 17 Documentation, 2024.

[^generated]:
    PostgreSQL Global Development Group,
    [_Generated Columns_](https://www.postgresql.org/docs/18/ddl-generated-columns.html),
    PostgreSQL 18 Documentation, 2025.

[^check]:
    PostgreSQL Global Development Group,
    [_Constraints: Check Constraints_](https://www.postgresql.org/docs/18/ddl-constraints.html#DDL-CONSTRAINTS-CHECK-CONSTRAINTS),
    PostgreSQL 18 Documentation, 2025.

[^isolation]:
    PostgreSQL Global Development Group,
    [_Transaction Isolation: Read Committed_](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED),
    PostgreSQL 18 Documentation, 2025.

[^gin]:
    PostgreSQL Global Development Group,
    [_GIN Indexes_](https://www.postgresql.org/docs/18/gin.html), PostgreSQL 18
    Documentation, 2025.

[^pgstattuple]:
    PostgreSQL Global Development Group,
    [_pgstattuple_](https://www.postgresql.org/docs/18/pgstattuple.html),
    PostgreSQL 18 Documentation, 2025.

[^citus]:
    Citus Data, [_Citus_](https://github.com/citusdata/citus), README, 2026.

[^pgjs]:
    Supabase,
    [_pg_jsonschema_](https://github.com/supabase/pg_jsonschema/blob/master/README.md),
    README of the development version, 2026.

[^pgss]:
    PostgreSQL Global Development Group,
    [_pg_stat_statements_](https://www.postgresql.org/docs/18/pgstatstatements.html),
    PostgreSQL 18 Documentation, 2025.

[^mongosharding]:
    MongoDB, [_Sharding_](https://www.mongodb.com/docs/manual/sharding/),
    MongoDB Manual, 2026.

[^mongolimits]:
    MongoDB,
    [_MongoDB Limits and Thresholds_](https://www.mongodb.com/docs/manual/reference/limits/),
    MongoDB Manual, 2026.

[^mongoatomic]:
    MongoDB,
    [_Atomicity and Transactions_](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/),
    MongoDB Manual, 2026.

## Further reading

- The JSON Schema project's
  [_Understanding JSON Schema_](https://json-schema.org/understanding-json-schema/),
  a patient introduction. The page on objects is the one that will save you from
  `"propertis"`.
- The manual's chapter on
  [JSON functions](https://www.postgresql.org/docs/18/functions-json.html), for
  the rest of JSON path. Read the part about strict and lax mode once, before
  you need it.
- Denis Magda, _Just Use Postgres!_, Manning, 2025, for a gentler tour of the
  same operators.
