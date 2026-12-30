---
title: Full-text search
summary:
  How to build a menu search in Postgres that knows word forms, forgives typing
  errors, and counts its facets, and when you need BM25 or a search engine.
type: role
status: reviewed
tags: [postgresql, search, indexing]
last-verified: 2026-12-30
chapter: 13
terms:
  tsvector: "#from-text-to-lexemes"
  lexeme: "#from-text-to-lexemes"
  stemmer: "#from-text-to-lexemes"
  stop word: "#from-text-to-lexemes"
  tsquery: "#what-the-customer-typed"
  GIN index: "#an-index-of-words"
  ts_rank: "#what-the-built-in-ranking-measures"
  BM25: "#what-the-built-in-ranking-measures"
  facet: "#2-weights-corrections-and-one-go-endpoint"
  trigram: "#2-weights-corrections-and-one-go-endpoint"
  pg_trgm: "#2-weights-corrections-and-one-go-endpoint"
  pg_textsearch: "#3-a-bm25-index"
---

# Full-text search

## TL;DR

- A `tsvector` holds the words of a text in a normalized form, and a GIN index
  maps each word to its rows. Make it a stored generated column, and it changes
  in the same transaction as the text.
- Pass what people type to `websearch_to_tsquery`. It never raises a syntax
  error.
- Full-text search has no idea what a typing error is. When a search finds
  nothing, correct the unknown words with `pg_trgm` and search once more.
- `ts_rank` looks at one row at a time, so it can't know that "saffron" is rare
  and "tomato" isn't. BM25 knows, and an extension adds it.
- Log every search that finds nothing, and read that log.

## The problem

Femke Olsen is on a tram with one free hand, and she wants a pizza. She types
"margerita" into the search box. The app answers that there are no dishes with
that name. She takes its word for it, gets off two stops later, and buys a
sandwich.

There are 400 margheritas on the platform that Tuesday. Every Italian restaurant
sells one. Femke left out an `h`, and the search box runs this:

```sql
SELECT count(*) FROM menu_items
WHERE name ILIKE '%margerita%' OR description ILIKE '%margerita%';
```

It counts zero. Nobody at the platform hears about it either, because a search
without results is a perfectly healthy request. It came back quickly, with a
status of 200.

The typing error is only the first complaint you could make about `ILIKE`.
Search for "eggs" and it misses every dish made with one "egg". Search for "ice"
and it proudly returns 16 different dishes, because "rice", "spiced", and
"sliced" all contain those three letters. It has no opinion about which result
should come first. And it reads the whole table each time, all 477 pages of it.

Only that last one has a quick cure. An index on _trigrams_, groups of three
letters, can answer a `LIKE` with a wildcard on both ends:[^trgm]

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

BEGIN;
CREATE INDEX menu_items_trgm_idx ON menu_items
  USING gin (name gin_trgm_ops, description gin_trgm_ops);
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF)
SELECT count(*) FROM menu_items
WHERE name ILIKE '%margerita%' OR description ILIKE '%margerita%';
ROLLBACK;
```

That takes 30 pages. If you came from
[chapter 4](./indexes-explain-optimization.md) for exactly this, you have what
you need. Femke doesn't. She now gets her zero faster.

At this point somebody usually proposes Elasticsearch, and for good reasons. It
handles all of the above. It also needs a copy of every menu, and something that
keeps the copy up to date when a restaurant changes a price or runs out of
dough. You know this shape from
[chapter 0](./premise-and-setup.md#one-order-seven-systems): one change, two
systems, and no transaction around both.

```mermaid
flowchart LR
  accTitle: Menu search before and after this chapter
  accDescr: Before, the menu service writes to Postgres, a sync worker copies menus to Elasticsearch, and the search service reads the copy. After, the menu service and the search service both use Postgres.
  subgraph Before
    M1[Menu service] --> P1[(Postgres)]
    P1 --> W1[Sync worker]
    W1 --> E1[(Elasticsearch)]
    E1 --> S1[Search service]
  end
  subgraph After
    M2[Menu service] --> P2[(Menus and index)]
    P2 --> S2[Search service]
  end
```

_Figure: The worker in the middle is the part that can fall behind, and it
disappears._

## Requirements

- A search for "eggs" finds "egg", and the other way round.
- A small typing error still leads to the dish.
- A match in the name of a dish counts for more than one in its description.
- Next to the results stand the numbers per cuisine, so that a customer can
  narrow them down.
- A new dish can be found as soon as its transaction commits. A deleted one is
  gone at the same moment.

The menus are in English, or at least in the kind of English that menus are
written in. We don't ask for search by meaning. "Something warm and not too
spicy" is [chapter 14](./vector-search.md)'s problem.

One warning about the data. Our 40,000 menu items are 100 different dishes, each
sold by 400 restaurants, and no dish has more than ten different words. The
134,000 reviews with a text share just 120 different ones. That's enough to see
what matches, and to count the work a search causes. It's far too little to tell
you whether a ranking is good. Only your own texts and your own customers can do
that.

## How it works

### From text to lexemes

A computer finds "egg" in a page about "eggs" if both have been turned into the
same thing beforehand. That's all there is to the trick, and `to_tsvector` does
the turning:

```sql
SELECT to_tsvector('english', 'Four cheeses, no tomato');
```

```text
          to_tsvector
-------------------------------
 'chees':2 'four':1 'tomato':4
```

A _parser_ first cut the text into words. Then a _dictionary_ looked at each
word and returned its normalized form, the _lexeme_. The result is a _tsvector_:
a sorted list of lexemes, with the positions where they stood.

"Chees" isn't a word, and it doesn't have to be. The English configuration uses
a _stemmer_, which cuts off endings by rule. What matters is that "cheese" and
"cheeses" lose their endings in the same way. Here is what that's worth on our
menus, next to the `simple` configuration, which only converts to lower case:

```sql
SELECT count(*) FILTER (WHERE to_tsvector('simple', description)
                     @@ websearch_to_tsquery('simple', 'eggs')) AS simple,
       count(*) FILTER (WHERE to_tsvector('english', description)
                     @@ websearch_to_tsquery('english', 'eggs')) AS english
FROM menu_items;
```

```text
 simple | english
--------+---------
    400 |    1600
```

One dish on the platform says "eggs". Three more say "egg", and without a
stemmer they don't exist.

The word "no" is missing from the tsvector, and only a gap at position 3
remembers it. It is a _stop word_, so common that the English dictionary throws
it away. Look at the text again, though, and imagine an allergy. A search for
"tomato" returns the pizza whose one selling point is that it has none.

Rules about endings have limits too. "Hot" and "hottest" keep different lexemes.
So a search for "hot curry" finds the prawn madras, and misses the vindaloo that
calls itself "the hottest curry on this menu".

### What the customer typed

The other half of a search is a _tsquery_: lexemes joined by operators. The
operator `@@` asks whether a tsvector satisfies it. There are several functions
to build one, and the one with the obvious name is a trap. `to_tsquery` expects
its own query language, and an ordinary customer doesn't speak it:

```sql
SELECT to_tsquery('english', 'chicken curry');
```

```text
ERROR:  syntax error in tsquery: "chicken curry"
```

Use `websearch_to_tsquery`. It understands what people have learned from web
search, and it never raises a syntax error, so you can give it raw
input:[^controls]

```sql
SELECT websearch_to_tsquery('english', '"ice cream" or cheesecakes -chocolate');
```

```text
            websearch_to_tsquery
---------------------------------------------
 'ice' <-> 'cream' | 'cheesecak' & !'chocol'
```

Quotes mean that the words follow each other, `or` means what it says, and a
minus excludes. Everything else is joined with "and". Remember that one, because
it makes each extra word a chance to find nothing.

The query went through the same dictionary as the text. It has to. If the two
sides use different configurations, they produce different lexemes, and the
search fails without telling you.

### An index of words

A B-tree on a menu text would help you find texts that begin with something. We
need the opposite direction: given a word, which rows contain it? That's an
inverted index, and in Postgres it is called _GIN_. It has one entry per lexeme,
with a compressed list of the rows where it occurs.[^gin-types]

```text From two menu rows to their lexemes, and to the index entries that list them
 row 81  Tomato, mozzarella and basil on a thin crust
 row 83  Four cheeses, no tomato
                   ↓  parser, dictionary
 row 81  basil  crust  mozzarella  thin  tomato  (+ name)
 row 83  chees  four  tomato                     (+ name)
                   ↓  GIN
 ┌────────────┬──────────────────────────────┐
 │ basil      │ 81, 88, ...                  │
 │ chees      │ ..., 83, 91, ...             │
 │ mozzarella │ 81, 82, 90, ...              │
 │ tomato     │ ..., 81, 83, 87, 90, 91, ... │
 └────────────┴──────────────────────────────┘
```

_Figure: A search for "tomato basil" reads two short lists and keeps the rows
that are in both._

The list for "basil" starts with 81 and 88. The one for "tomato" has 81 but no
88, so row 81 stays and row 88 drops out. Now look for row 83. Its text says "no
tomato", and it stands under `tomato` all the same, because the "no" never got
an entry.

So matching is the cheap part. Notice what the index doesn't hold, however. It
has the words, and neither their positions nor their weights. For those,
Postgres has to visit the row.

### What the built-in ranking measures

`ts_rank` gives each match a number, based on how often the words of the query
occur in the row.[^controls] Let's ask for tomato or saffron, on the menus of
the first five restaurants. There is one per cuisine, so we see every dish once:

```sql
WITH dish AS (
  SELECT name, to_tsvector('english',
                           name || ' ' || coalesce(description, '')) AS words
  FROM menu_items WHERE id <= 100
)
SELECT name, ts_rank(words, q)
FROM dish, websearch_to_tsquery('english', 'tomato or saffron') AS q
WHERE words @@ q
ORDER BY ts_rank DESC, name;
```

```text
          name          |   ts_rank
------------------------+-------------
 Aubergine parmigiana   | 0.030396355
 Bruschetta             | 0.030396355
 Butter chicken         | 0.030396355
 ...
 Lamb biryani           | 0.030396355
 ...
(14 rows)
```

Fourteen dishes, one score. Thirteen of them contain tomato, which is about as
remarkable on a menu as a fork on a table. The lamb biryani is the only dish
with saffron. Someone who typed that word almost certainly wants it, and
`ts_rank` has put it in the middle of the list, in alphabetical order.

It can't do better, because the manual is clear that the ranking functions use
no global information.[^controls] They see one row and one query. That saffron
is rare is a fact about all the other rows.

_BM25_ is the formula that uses it, and it's the default in
Elasticsearch.[^es-similarity] It scores a word by three things:[^bm25]

- **Rarity.** A word that few rows contain is worth more.
- **Saturation.** The second "tomato" in a text adds less than the first, and
  the tenth adds next to nothing.
- **Length.** A match in a short text counts for more than one in a long text.

Our dishes can show you the first and a little of the third. For the second you
need longer texts than a menu has. Core Postgres has no BM25, and in
[chapter 0](./premise-and-setup.md#what-replaces-what) we promised to show you
where text search in Postgres is weak.

## Three solutions

### 1. One index over the reviews

Ruben runs customer support, and he wants to know if soups still leak in the
bags. He needs the newest reviews that mention it, and he needs them this
afternoon. This takes one statement:

```sql
CREATE INDEX reviews_body_search_idx ON reviews
  USING gin (to_tsvector('english', body));
```

```sql
SELECT order_id, body
FROM reviews
WHERE to_tsvector('english', body)
      @@ websearch_to_tsquery('english', 'leaking soup')
ORDER BY created_at DESC
LIMIT 3;
```

```text
 order_id |                              body
----------+----------------------------------------------------------------
   998874 | The soup had leaked into the bag. Ask for extra sauce.
   998293 | The soup had leaked into the bag. The courier was friendly.
   997976 | The soup had leaked into the bag. The app said twenty minutes.
```

He typed "leaking" and found "leaked". The soups, it seems, still do.

This index is on an expression, so nothing is added to the table. The price is
that your query has to repeat the expression exactly, down to `'english'`. Leave
that argument out and Postgres can't use the index, because the one-argument
form depends on a setting that may change.[^tables]

For an internal tool, stop here. Newest first is an order that nobody has to
tune. For customers it isn't enough. There are no weights, a typing error still
finds nothing, and ranking such a result would have to build the tsvector of
every match again. We'll put a number on that under
[Failure modes](#failure-modes).

### 2. Weights, corrections, and one Go endpoint

For the menus, we store the tsvector in the table:

```sql
ALTER TABLE menu_items ADD COLUMN search tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', name), 'A') ||
  setweight(to_tsvector('english', coalesce(description, '')), 'B')
) STORED;

CREATE INDEX menu_items_search_idx ON menu_items USING gin (search);
```

Because the column is generated, no code has to remember it. When a restaurant
renames a dish, the same `UPDATE` changes the lexemes, and the index with them.
The `coalesce` is there because one `NULL` would turn the whole vector into
`NULL`, and five of our dishes have no description.

`STORED` matters. In Postgres 18 a generated column is virtual unless you say
otherwise, and a virtual one is computed when you read it.[^generated] Adding a
stored one rewrites the table.[^alter] That's nothing for 40,000 rows. For a
large, busy table, build solution 1's expression index with `CONCURRENTLY`. Or
fill an ordinary column in batches, as in
[chapter 3](./writing-data-and-schemas.md), and keep it current with a trigger.

**Weights** mark where a lexeme came from. By default, `ts_rank` counts an `A`
as 1.0 and a `B` as 0.4.[^controls] That puts the dishes that are called cheese
in front of the ones that contain some:

```sql
SELECT DISTINCT name, ts_rank(search, q)
FROM menu_items, websearch_to_tsquery('english', 'cheese') AS q
WHERE search @@ q
ORDER BY ts_rank DESC, name
LIMIT 4;
```

```text
         name         |  ts_rank
----------------------+------------
 Cheese pide          | 0.66871977
 Cheese quesadilla    | 0.66871977
 Aubergine parmigiana | 0.24317084
 Borek                | 0.24317084
```

Then there are the ties. A search for "margherita" gives 400 rows, and as text
they're identical. No ranking formula on earth can choose between them. What
comes second in your `ORDER BY` decides what the customer sees, so choose it on
purpose. We take the price. With the rating from [chapter 9](./cache.md) or the
distance from [chapter 15](./geospatial.md) you can do better.

**A typing error** needs a different tool, because "margerita" is a perfectly
good lexeme that happens to be in no row. The extension `pg_trgm` compares words
by their trigrams.[^trgm] Both spellings share most of theirs, such as `mar` and
`rit`. Only the ones around the missing `h` differ, such as `rge` in one and
`rgh` in the other. The obvious thing is to compare the input with the names:

```sql
SELECT DISTINCT typed, name, similarity(name, typed)
FROM menu_items, unnest(ARRAY['margerita', 'chiken curry']) AS typed
WHERE name % typed
ORDER BY typed, similarity DESC;
```

```text
    typed     |        name         | similarity
--------------+---------------------+------------
 chiken curry | Chicken katsu curry | 0.47619048
 chiken curry | Fish curry          |  0.3529412
 margerita    | Margherita pizza    | 0.42105263
```

Femke gets her pizza. But whoever asked for a chicken curry is offered fish, and
never sees the vindaloo or the butter chicken, whose names don't say "curry".
Compare with the descriptions as well, and long texts drown the similarity. We'd
also have to do weights, facets, and highlighting a second time for this kind of
result, and end up maintaining two search engines after all.

It's easier to fix the typing error first, and then search as usual. For that we
need a list of all correct words, and `ts_stat` can produce one from any query
that returns tsvectors:

```sql
CREATE MATERIALIZED VIEW menu_words AS
SELECT word, ndoc
FROM ts_stat($$
  SELECT to_tsvector('simple', name || ' ' || coalesce(description, ''))
  FROM delivery.menu_items
$$)
WHERE to_tsvector('english', word) <> '';

CREATE UNIQUE INDEX menu_words_word_idx ON menu_words (word);
CREATE INDEX menu_words_trgm_idx ON menu_words USING gin (word gin_trgm_ops);
```

The list uses `simple`, because we want to suggest "margherita" to people and
not some stump of it. The last line of the view removes stop words. The inner
query is a string that runs without our `search_path`, which is why it spells
out `delivery.menu_items`.[^matview]

Now each word that no dish contains can be replaced by its nearest neighbor.
This is [`correct.sql`](./code/search/correct.sql), with the customer's text as
`$1`:

```sql
SELECT string_agg(
         coalesce(regexp_replace(typed.word, '\w+', near.word), typed.word),
         ' ' ORDER BY typed.n)
FROM regexp_split_to_table($1, '\s+') WITH ORDINALITY AS typed (word, n)
LEFT JOIN LATERAL (
  SELECT w.word
  FROM menu_words AS w
  WHERE w.word % typed.word
    AND similarity(w.word, typed.word) >= 0.4
    AND to_tsvector('english', typed.word) <> ''
    AND NOT EXISTS (
      SELECT FROM menu_items
      WHERE search @@ plainto_tsquery('english', typed.word))
  ORDER BY similarity(w.word, typed.word) DESC, w.ndoc DESC, w.word
  LIMIT 1
) AS near ON true;
```

`regexp_replace` swaps only the letters, so a quote or a minus sign in front of
the word survives. Forget that, and "curry -chiken" becomes a search for exactly
what the customer didn't want. The test for an empty tsvector leaves stop words
alone. No dish contains "on" either, as far as the index knows, and without the
test a "margerita on thin crust" comes back with onion.

The 0.4 is there because the default of 0.3 is generous.[^trgm] "Coke" and
"cooked" score 0.33. With the default, a customer who wants a Coke would be
offered osso buco, a veal shank cooked for four hours. It's no guarantee. "Beer"
and "beef" score 0.43, so whoever asks us for a beer is shown 2,000 plates of
beef. The right value depends on your vocabulary, so try it on your own failed
searches.

When to correct is a question of manners. If you correct every search, you will
one day overrule a customer who was right. We do it only after a search has
found nothing, when there is nothing left to lose. We also say so. If the second
search finds something, the answer carries the corrected text, and the app can
write "Showing results for margherita".

```mermaid
flowchart TB
  accTitle: A search with one correction
  accDescr: The customer's text is searched. If something is found, the page is returned. If nothing is found, unknown words are corrected and the search runs once more.
  T[Typed text] --> S[Search]
  S -->|found| P[Page of dishes]
  S -->|nothing| C[Correct words]
  C --> A[Search again]
  A --> P
```

_Figure: A search that works never pays for the correction, and is never changed
by it._

The search itself is one statement, [`search.sql`](./code/search/search.sql).
Its first half finds and counts:

```sql
WITH found AS MATERIALIZED (
  SELECT m.id, m.name, m.description, m.price,
         r.name AS restaurant, r.cuisine,
         q, ts_rank(m.search, q) AS rank
  FROM websearch_to_tsquery('english', $1) AS q
  JOIN menu_items AS m ON m.search @@ q
  JOIN restaurants AS r ON r.id = m.restaurant_id
), page AS (
  SELECT * FROM found
  WHERE $2 IN ('', cuisine)
  ORDER BY rank DESC, price, id
  LIMIT 20
), facet AS (
  SELECT cuisine, count(*) AS items FROM found GROUP BY cuisine
)
```

A _facet_ is a count of the results by one of their properties, such as 800
Indian and 400 Japanese. Both `page` and `facet` read from `found`, so the menu
is searched once. They also see the same snapshot, and the numbers always fit
the list. The cuisine filter sits in `page` and not in `found`. Otherwise
choosing "indian" would make all the other cuisines vanish from the very list
that the customer chose it from.

The second half turns this into JSON and calls `ts_headline`, which marks the
matching words. It works on the original text and the manual warns that it can
be slow,[^controls] so we let it see only the 20 rows of the page.

It also comes with a security warning: its output isn't safe to put into a web
page.[^controls] Dish names are typed by strangers. That's why we mark words
with `[[` and `]]` where the default is an HTML tag. The client escapes the text
first and turns the markers into tags afterwards.

On the Go side, not much is left to do:

```go
func Dishes(ctx context.Context, db DB, text, cuisine string,
) (json.RawMessage, error) {
	found, page, err := run(ctx, db, text, cuisine)
	if err != nil || found > 0 {
		return page, err
	}
	var corrected string
	err = db.QueryRow(ctx, correctSQL, text).Scan(&corrected)
	if err != nil {
		return nil, fmt.Errorf("correct %q: %w", text, err)
	}
	retried := page
	if corrected != text {
		found, retried, err = run(ctx, db, corrected, cuisine)
		if err != nil {
			return nil, err
		}
	}
	slog.InfoContext(ctx, "search found nothing",
		"query", text, "corrected", corrected, "found_then", found)
	if found == 0 {
		return page, nil
	}
	return retried, nil
}
```

`found` counts the matches in all cuisines. So a search for margherita among the
Turkish restaurants is an honest empty page, and nobody tries to correct it. The
handler around this function limits the input to 200 bytes and the whole search
to one second. All of it is in [`search.go`](./code/search/search.go).

Load everything from this section with
[`search/schema.sql`](./code/search/schema.sql), start the server, and be Femke:

```sh
docker compose exec db psql -U delivery -f /code/search/schema.sql
go run ./cmd/menu-search
```

```text
$ curl -s 'localhost:8080/search?q=margerita' | jq '.query, .cuisines, .hits[0]'
"margherita"
{
  "italian": 400
}
{
  "id": 1181,
  "name": "[[Margherita]] pizza",
  "price": 4.00,
  "restaurant": "Blue Table 60",
  "description": "Tomato, mozzarella and basil on a thin crust"
}
```

Four euros. She'd have been happy with that.

### 3. A BM25 index

Now suppose somebody types what they'd really like: lamb, saffron, yoghurt. No
dish has all three, so our search finds nothing. The words are spelled
correctly, so there's nothing to fix either. We could join the words with "or",
but then ten dishes match, and everything depends on their order. That's the job
`ts_rank` isn't good at.

[pg_textsearch](https://github.com/timescale/pg_textsearch) adds an index that
ranks with BM25. It works on Postgres 17 to 19, uses the same text search
configurations as core, and has the PostgreSQL license.[^pgts] It has to be
preloaded, so start the image with the extensions. The index is also in
[`bm25.sql`](./code/search/bm25.sql):

```sh
PRELOAD=pg_stat_statements,pg_textsearch docker compose -f compose.yaml \
  -f compose.extensions.yaml up -d --build --wait
```

```sql
CREATE EXTENSION IF NOT EXISTS pg_textsearch WITH SCHEMA public;

CREATE INDEX menu_items_bm25_idx ON menu_items
  USING bm25 ((name || ' ' || coalesce(description, '')))
  WITH (text_config = 'english');
```

The operator `<@>` returns the score as a negative number, so that the best
result comes first in an ordinary ascending sort. Here are both formulas on the
same ten dishes:

```sql
SELECT name,
       round(ts_rank(search, q)::numeric, 2) AS ts_rank,
       round(-((name || ' ' || coalesce(description, ''))
         <@> to_bm25query('lamb saffron yoghurt', 'menu_items_bm25_idx')
       )::numeric, 2) AS bm25
FROM menu_items,
     websearch_to_tsquery('english', 'lamb or saffron or yoghurt') AS q
WHERE id <= 100 AND search @@ q
ORDER BY bm25 DESC, name;
```

```text
       name       | ts_rank | bm25
------------------+---------+------
 Lamb biryani     |    0.30 | 7.66
 Manti            |    0.16 | 5.96
 Iskender kebab   |    0.16 | 5.18
 Raita            |    0.08 | 3.42
 Mango lassi      |    0.08 | 3.16
 Tandoori chicken |    0.08 | 3.16
 Lamb chops       |    0.20 | 3.03
 Adana kebab      |    0.08 | 2.61
 Lahmacun         |    0.08 | 2.61
 Rogan josh       |    0.08 | 2.44
```

Look at the lamb chops. `ts_rank` has them in second place, because "lamb" is in
the name and we gave names more weight. BM25 prefers the manti and the iskender
kebab, which have lamb and yoghurt. It also puts a yoghurt dish above a lamb
dish, since fewer dishes have yoghurt. On ten dishes you may argue about each of
these, but at least there are now differences to argue about.

You lose the weights. Version 1.6.1, which we use here, indexes one text and
can't tell a name from a description. The project's current README describes
version 1.7.0, which can weight several fields.[^pgts-main]

What you gain, besides the order, is work that doesn't happen. `ts_rank` has to
score every match before it knows the best twenty. The BM25 index can skip
blocks of rows that have no chance of making the page.[^pgts]

```chart
type: bar
title: Pages touched to return the best 20 dishes
subtitle: One-word searches on 40,000 menu items, by number of matching rows
unit: " pages"
labels: ["saffron (400)", "lamb (2,800)", "chicken (3,600)", "tomato (5,200)"]
series:
  - name: ts_rank
    values: [403, 832, 878, 878]
  - name: BM25 index
    values: [63, 130, 160, 200]
source: Our run of `EXPLAIN (ANALYZE)` on the seed, PostgreSQL 18.7 with pg_textsearch 1.6.1.
```

_Figure: ts_rank reads nearly the whole table for a common word, and the BM25
index doesn't have to._

The advantage turns around when you filter by something that isn't in the index.
Our cuisine is in another table:

```sql
EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF)
SELECT m.id, m.name
FROM menu_items AS m
JOIN restaurants AS r ON r.id = m.restaurant_id
WHERE r.cuisine = 'mexican'
ORDER BY (m.name || ' ' || coalesce(m.description, ''))
         <@> to_bm25query('tomato', 'menu_items_bm25_idx')
LIMIT 5;
```

To find its five Mexican dishes, Postgres took 1,231 rows from the BM25 index,
threw nearly all of them away, and touched about 7,300 pages. With `ts_rank` it
needs about 900. Facets don't profit either, because a count has to visit every
match. So our endpoint would get the better order from BM25, and none of the
saved work. The queries behind these numbers are in
[`measure.sql`](./code/search/measure.sql).

The better-known extension of this kind is `pg_search` by ParadeDB. It brings
facets, highlighting, and tokenizers of its own, and its community edition is
under the AGPL.[^paradedb] If your legal department is fine with that, look at
it when you need the larger feature set. We chose the smaller one because its
license raises no questions.

> [!WARNING]
> Once this index exists, the table depends on the library. If the server starts
> without it, even a plain `SELECT` from `menu_items` fails. That includes a
> standby that takes over with an older configuration. Put the preload into the
> configuration of every server first, and create the index second.

The rest of the book runs without the library, so drop the index while it's
still loaded:

```sql
DROP INDEX menu_items_bm25_idx;
```

## Comparison

|                       | One index           | The endpoint             | pg_textsearch                |
| --------------------- | ------------------- | ------------------------ | ---------------------------- |
| Order of results      | newest first        | weights, then price      | BM25                         |
| Typing errors         | no                  | corrected with `pg_trgm` | combine with solution 2      |
| Facets, highlighting  | no                  | yes                      | from solution 2, at its cost |
| Languages             | 29 built in         | 29 built in              | the same 29                  |
| Index size            | 1.3 MB for reviews  | 0.6 MB for menus         | 0.9 MB for menus             |
| Extra to maintain     | nothing             | a word list, some Go     | a preloaded extension        |
| License, availability | core, runs anywhere | core and contrib         | PostgreSQL license, preload  |

Freshness isn't in the table, because all three have the same answer: a change
can be found when it commits. Elasticsearch makes changes visible by refreshing,
by default every second while an index is being searched.[^es-nrt] And that
comes after your sync worker has done its part.

## Recommendation

Take the second solution for anything that people search by name: dishes,
products, customers, settings. The texts are short, the order within the results
comes mostly from price or popularity, and a forgiven typing error is worth more
than a better formula.

Add the BM25 index when customers describe what they want in several words, or
when the texts are long and differ in length. Help pages and recipes are like
that. Then the order is the product, and `ts_rank` will embarrass you. You can
keep the corrections, facets, and highlighting from solution 2, and the pages
they cost.

The first solution is right more often than it gets used. Before you build a
search page for your support team, try one index and `ORDER BY created_at DESC`.

## Failure modes

**Two dictionaries.** This fails without an error message. The index is English,
and one query forgets to say so:

```sql
SET default_text_search_config = 'simple';
SELECT count(*) FROM menu_items WHERE search @@ websearch_to_tsquery('cheeses');
RESET default_text_search_config;
```

It counts 0. The right answer is 3,600. The setting is chosen when the database
cluster is created, to fit its locale,[^config] so this query can work on your
laptop and find nothing on the server. Write `'english'` in every call.

**A stored vector that's out of date.** A generated column follows its own row
and nothing else. It can't contain the restaurant's name, because that's in
another table.[^generated] And if you change a dictionary, old rows keep their
old lexemes. `ALTER TABLE … ALTER COLUMN search SET EXPRESSION AS (…)` with the
same expression computes them all again.[^alter]

> [!NOTE]
> PG 19: full-text search and `pg_trgm` classify characters with the database's
> locale provider. Before, they always used libc. If your database uses ICU or
> the builtin provider, some results can change. The release notes recommend
> that you reindex after `pg_upgrade` and recompute stored tsvectors.[^pg19] The
> database in this book uses libc. The English stemmer changed in 19 as well,
> and some words get a different stem.[^pg19] That affects libc databases too.

**A word list that lags behind.** The word list is a snapshot. If a restaurant
adds "pumpkin manti", a search for "pumpkin" works at once, since it goes to the
menus. A search for "pumpkn" finds no suggestion until the next refresh. Let
[chapter 11](./scheduler.md)'s scheduler run
`REFRESH MATERIALIZED VIEW CONCURRENTLY menu_words` every night. With our 314
words, Postgres doesn't even bother with the trigram index on the list. That
index is for a vocabulary of tens of thousands.

**Ranking a common word.** One written review in four mentions the courier.
Asking for the 20 "best" of those 33,641 reviews took 60 ms, and the 20 newest
took 5. Both read about the same number of pages. The rest is Postgres building
33,641 tsvectors again for `ts_rank`, because solution 1 doesn't store them.
(Apple M4 Pro, Postgres 18.7 in Docker, warm cache.) If you rank, store the
column. If the word is that common, ask yourself whether rank means anything.

**A word taken for its meaning.** Search for "tomato" and you get the pizza with
"no tomato". Search for "pizza without cheese" and you get nothing, because our
menus don't use the word "without". Text search matches words, and an allergy
filter needs a column that somebody fills in and answers for. Never build it on
this chapter.

**Many changes at once.** GIN collects new entries in an unsorted pending list
and merges them later, during vacuum or when the list outgrows its limit.[^gin]
Every search reads the whole list until then. After we changed 2,000
descriptions, a lookup in the index went from 3 pages to 36. That's harmless
here. On a table with constant updates, let autovacuum run more often, or switch
the list off with `fastupdate = off` and pay for each write immediately.

## Observe it

The most useful report comes from the log line "search found nothing" in
`Dishes`. Group it by query once a week. Where `found_then` is 0, you'll find
typing errors that the correction missed, words your customers use and your
menus don't, and dishes that someone should start selling. Where it isn't, check
that the correction was one the customer would thank you for.

For slow searches, `pg_stat_statements` needs to be preloaded, as we did for
solution 3:

```sql
CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;

SELECT calls, round(mean_exec_time::numeric, 1) AS mean_ms,
       round(max_exec_time::numeric, 1) AS max_ms,
       (shared_blks_hit + shared_blks_read) / calls AS pages,
       left(query, 40) AS query
FROM pg_stat_statements
WHERE query LIKE '%websearch_to_tsquery%'
ORDER BY total_exec_time DESC
LIMIT 5;
```

Compare `max_ms` with `mean_ms`. A big gap usually means that a few very common
words are doing the damage.

This one shows the pending list. You need to be a superuser for
it:[^pageinspect]

```sql
CREATE EXTENSION IF NOT EXISTS pageinspect WITH SCHEMA public;

SELECT n_pending_pages, n_pending_tuples
FROM gin_metapage_info(get_raw_page('menu_items_search_idx', 0));
```

And this one lists the words that are on a menu and not yet in the word list. If
it returns more than a handful, your refresh isn't running:

```sql
SELECT s.word, s.ndoc
FROM ts_stat($$
  SELECT to_tsvector('simple', name || ' ' || coalesce(description, ''))
  FROM delivery.menu_items
$$) AS s
LEFT JOIN menu_words AS w USING (word)
WHERE w.word IS NULL AND to_tsvector('english', s.word) <> '';
```

## When to leave Postgres

Most teams that run a search cluster beside a small catalog could switch it off.
Some couldn't, and these are the signs:

- **Someone's job is relevance.** They want to test analyzers, boost by
  freshness, and compare two rankings on last month's searches. Give them
  [Elasticsearch](../../system-design/core-technologies/elasticsearch.md) or
  something like it. They'll otherwise rebuild it in SQL, slowly.
- **Many languages in one box.** Postgres can keep a configuration per
  row.[^tables] But its parser looks for spaces and punctuation, and Japanese
  has no spaces. When we asked for "margherita pizza and salad" in Japanese, the
  whole phrase came out as one lexeme. You'd need an extension with a parser for
  that language.
- **Typing errors matter in every search.** Trigrams are weak on short words and
  swapped letters. "Kastu" and "katsu" score 0.2. With `fuzziness` switched on,
  Elasticsearch counts edits, and a swap of two neighbors is a single
  one.[^es-match]
- **You're searching logs.** That's a lot of text, written constantly, searched
  rarely, and deleted after a month. It would crowd out the data that earns your
  money.
- **Search is what keeps the database busy**, and it already reads from a
  replica ([chapter 21](./from-one-instance-to-many.md)).

When it's time, don't write to two systems from the menu service. Publish menu
changes through the outbox from [chapter 8](./event-bus.md) and let a consumer
feed the engine. Keep `Dishes` as it is, behind a switch. On the evening your
new cluster is unwell, a slightly less clever search will look very good.

## Cheat sheet

| You want to                       | Do this                                                            |
| --------------------------------- | ------------------------------------------------------------------ |
| Search raw user input             | `search @@ websearch_to_tsquery('english', $1)`                    |
| Keep the tsvector fresh           | A generated column with `STORED`, and a GIN index on it            |
| Prefer matches in the name        | `setweight(…, 'A')` for the name, `'B'` for the rest               |
| Break ties                        | `ORDER BY rank DESC`, then price, rating, or distance, then `id`   |
| See why a word doesn't match      | `SELECT * FROM ts_debug('english', '…')`                           |
| Forgive typing errors             | When nothing is found, correct the unknown words and search again  |
| List all words                    | `ts_stat('SELECT to_tsvector(…) FROM …')`                          |
| Count facets                      | Group the unfiltered matches from one materialized CTE             |
| Highlight                         | `ts_headline` on one page of results, and escape the output        |
| Rank by rarity                    | A BM25 index                                                       |
| Recompute after dictionary change | `ALTER COLUMN … SET EXPRESSION AS (…)`, then refresh the word list |

## Self-check

Answers are in [appendix A](./solutions.md).

1. Why must the query and the column use the same text search configuration, and
   what do you see when they don't?
2. A customer types three correctly spelled words and finds nothing, although
   each word is on some menu. What happened, and which two ways out are there?
3. Why does `ts_rank` give saffron and tomato the same score, and what would it
   have to know to do better?
4. The cuisine filter is applied to the page of results and not to the matches.
   What would a customer notice if you moved it?
5. Why do we correct spelling only after a search has found nothing?

## Exercises

1. **Easy.** Predict the tsquery for `spicy -chicken`, for `"red lentil" soup`,
   and for `the`. Then run them. How many different dishes does each one find?
2. **Easy.** Bram writes "künefe", the way it's spelled in Turkish, and our
   menus say "Kunefe". Does the endpoint find it? Explain which part does the
   work, and how close it was.
3. **Medium.** Customers type "eggplant" and "shrimp", and the menus say
   "aubergine" and "prawn". Read about `ts_rewrite`, and solve this with a table
   that a colleague without Go can edit.
4. **Medium.** Add a second facet to `search.sql`: the number of dishes under 8
   euros, from 8 to 12, and above. Don't read `menu_items` a second time.
5. **Medium, repair.** This query takes the slow road although
   `reviews_body_search_idx` exists. Find out why, and fix it in two different
   places:
   `SELECT count(*) FROM reviews WHERE to_tsvector(body) @@ plainto_tsquery('leaked')`.
6. **Medium, repair.** Set `statement_timeout` to `20ms` and run
   `CREATE INDEX CONCURRENTLY reviews_words_idx ON reviews USING gin (to_tsvector('english', body))`.
   It fails, as it should. Find what it left behind, say what that costs, and
   clean up.
7. **Hard.** Teach core Postgres about rarity. Rank the matches for "tomato or
   saffron" by the sum of the BM25 weights of the words they contain, with
   counts from `ts_stat`. Then say what your version still lacks, compared with
   BM25.

## Mini-project

Build the one search box that the whole platform needs. It should search dishes,
restaurants, and cuisines, and answer with a short list for each. Restaurant
names should tolerate typing errors, and a match on the first word of a name
should come first.

Add a table that counts every query without results, one row per query and week,
and a page that shows last week's top twenty. Write the aliases from exercise 3
against that list.

You're done when these hold:

- "margerita", "quiet tabel", and "eggplant" all lead somewhere sensible.
- A dish that you insert and commit is found by the next request.
- A test compares the facet counts with a plain `GROUP BY` for ten queries.
- The table of failed searches contains no query that found something.

As a stretch goal, serve the results for customers in the dish order of a BM25
index, and find ten people who will tell you honestly if it's better.

## Sources

[^controls]:
    PostgreSQL Global Development Group,
    [_Controlling Text Search_](https://www.postgresql.org/docs/18/textsearch-controls.html),
    PostgreSQL 18 Documentation, 2025.

[^gin-types]:
    PostgreSQL Global Development Group,
    [_Preferred Index Types for Text Search_](https://www.postgresql.org/docs/18/textsearch-indexes.html),
    PostgreSQL 18 Documentation, 2025.

[^tables]:
    PostgreSQL Global Development Group,
    [_Text Search: Tables and Indexes_](https://www.postgresql.org/docs/18/textsearch-tables.html),
    PostgreSQL 18 Documentation, 2025.

[^generated]:
    PostgreSQL Global Development Group,
    [_Generated Columns_](https://www.postgresql.org/docs/18/ddl-generated-columns.html),
    PostgreSQL 18 Documentation, 2025.

[^alter]:
    PostgreSQL Global Development Group,
    [_ALTER TABLE_](https://www.postgresql.org/docs/18/sql-altertable.html),
    PostgreSQL 18 Documentation, 2025.

[^trgm]:
    PostgreSQL Global Development Group,
    [_pg_trgm_](https://www.postgresql.org/docs/18/pgtrgm.html), PostgreSQL 18
    Documentation, 2025.

[^matview]:
    PostgreSQL Global Development Group,
    [_CREATE MATERIALIZED VIEW_](https://www.postgresql.org/docs/18/sql-creatematerializedview.html),
    PostgreSQL 18 Documentation, 2025.

[^config]:
    PostgreSQL Global Development Group,
    [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html),
    `default_text_search_config`, PostgreSQL 18 Documentation, 2025.

[^gin]:
    PostgreSQL Global Development Group,
    [_GIN Indexes_](https://www.postgresql.org/docs/18/gin.html), PostgreSQL 18
    Documentation, 2025.

[^pageinspect]:
    PostgreSQL Global Development Group,
    [_pageinspect_](https://www.postgresql.org/docs/18/pageinspect.html),
    PostgreSQL 18 Documentation, 2025.

[^pg19]:
    PostgreSQL Global Development Group,
    [_Release Notes: PostgreSQL 19_](https://www.postgresql.org/docs/19/release-19.html),
    section "Migration to Version 19", 2026.

[^bm25]:
    Stephen Robertson and Hugo Zaragoza,
    [_The Probabilistic Relevance Framework: BM25 and Beyond_](https://www.staff.city.ac.uk/~sbrp622/papers/foundations_bm25_review.pdf),
    Foundations and Trends in Information Retrieval 3(4), 2009.

[^pgts]:
    Timescale,
    [_pg_textsearch_](https://github.com/timescale/pg_textsearch/blob/v1.6.1/README.md),
    README and license, version 1.6.1, 2026.

[^pgts-main]:
    Timescale,
    [_pg_textsearch: Multi-Field Ranking_](https://github.com/timescale/pg_textsearch#multi-field-ranking),
    README of the main branch, 2026.

[^paradedb]:
    ParadeDB, [_ParadeDB_](https://github.com/paradedb/paradedb), README, 2026.

[^es-similarity]:
    Elastic,
    [_Similarity settings_](https://www.elastic.co/docs/reference/elasticsearch/index-settings/similarity),
    Elasticsearch reference, 2026.

[^es-nrt]:
    Elastic,
    [_Near real-time search_](https://www.elastic.co/docs/manage-data/data-store/near-real-time-search),
    Elastic Docs, 2026.

[^es-match]:
    Elastic,
    [_Match query_](https://www.elastic.co/docs/reference/query-languages/query-dsl/query-dsl-match-query),
    Elasticsearch reference, 2026.

## Further reading

- Stephen Robertson and Hugo Zaragoza's survey, cited above. The first half
  explains how BM25 came about, and why its two knobs exist, better than most
  blog posts that quote the formula.
- Christopher Manning, Prabhakar Raghavan, and Hinrich Schütze,
  [_Introduction to Information Retrieval_](https://nlp.stanford.edu/IR-book/),
  Cambridge University Press, 2008. Read its chapter 8, on evaluation, before
  you change a ranking because it feels wrong.
- The PostgreSQL chapter on
  [text search dictionaries](https://www.postgresql.org/docs/18/textsearch-dictionaries.html),
  for the day you need synonyms, accents, or a language with real grammar.
