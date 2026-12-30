---
title: Vector search
summary:
  How to search a menu by meaning with pgvector, when an approximate index is
  worth it, and how to measure what it loses.
type: role
status: reviewed
tags: [postgresql, search, indexing]
last-verified: 2026-12-30
chapter: 14
terms:
  embedding: "#a-text-becomes-a-list-of-numbers"
  cosine similarity: "#a-text-becomes-a-list-of-numbers"
  recall: "#exact-approximate-and-what-you-lose"
  HNSW: "#exact-approximate-and-what-you-lose"
  IVFFlat: "#an-index-that-guesses"
  pgvector: "#2-pgvector-beside-the-menus"
  halfvec: "#an-index-that-guesses"
  iterative scan: "#the-filter-that-empties-the-page"
  hybrid search: "#words-and-meaning-together"
  reciprocal rank fusion: "#words-and-meaning-together"
---

# Vector search

## TL;DR

- An embedding model turns a text into a list of numbers, so that texts about
  similar things get similar lists. Search by meaning is sorting by the distance
  between two lists.
- The model is good at what a text is about, and poor at "not", "without", and
  "under ten euros". Put anything that must be true into a `WHERE` clause.
- Filter first. If only a few thousand rows are left, compare them all. The
  answer is exact, and you don't need a vector index.
- An approximate index is faster and misses some of the right rows without an
  error. Measure how many, with your own queries, before and after every change.
- Search by words as well, and merge the two lists by rank. Each finds what the
  other can't.

## The problem

> something warm and not too spicy
>
> mild curry for children
>
> soup for someone with a cold
>
> something my grandmother would cook

Four people typed these into our search, and each of them got an empty page.
Since [chapter 13](./full-text-search.md) we write the failed searches down, and
Leyla, the product manager, has taken to reading them on the tram. Most are what
you'd expect: typing errors, a sushi place that isn't on the platform,
somebody's home address. These four she read twice, and Kofi had them before her
stop.

People are typing what they'd say to a waiter, and a waiter would have had an
idea.

There's no typing error in there to correct. Kofi looks at what the search makes
of the first one:

```sql
SELECT websearch_to_tsquery('english', 'something warm and not too spicy');
```

```text
    websearch_to_tsquery
-----------------------------
 'someth' & 'warm' & 'spici'
```

No menu has all three words, so nothing is found. He tries it with "warm or
spicy". Now nine dishes match, and two of them are there because they _are_
spicy. The word "not" was a stop word, and the dictionary threw it away.

The tool for this is a vector database, such as Pinecone or Qdrant. You give it
a vector for each dish, it finds the nearest ones to a query, and it's good at
that. But people don't order from all menus. They order from the restaurants
that deliver to them, that are open, at a price they like. So the vector
database needs a copy of those facts too, and somebody has to keep the copy
fresh. It may also need a moment to notice. Pinecone, for one, says that it's
eventually consistent, so new data can show up in queries with a slight
delay.[^pinecone]

```mermaid
flowchart LR
  accTitle: Search by meaning before and after this chapter
  accDescr: Before, a sync worker copies menus from Postgres through an embedding model into a vector database, which the search service asks. After, a worker writes embeddings back into Postgres, and the search service asks only Postgres.
  subgraph Before
    P1[(Postgres)] --> W1[Sync worker]
    W1 --> V1[(Vector database)]
    V1 --> S1[Search service]
  end
  subgraph After
    P2[(Menus and embeddings)] --> S2[Search service]
    P2 <--> W2[Embedding worker]
  end
```

_Figure: The copy of the menus is gone. A worker still has to call the model._

## Requirements

- A search finds dishes that fit the meaning, even if they share no word with
  it.
- Someone who types the name of a dish still gets that dish first.
- Results come only from restaurants that deliver to the customer. If ten dishes
  qualify, ten come back.
- If we search approximately, we know how good the approximation is.
- When a menu changes, the search follows within a minute. A dish that comes off
  the menu is gone at once.

We take the model as given. Which one is best for food, and where it runs, are
questions for another book. Here it's a function from text to numbers that takes
some milliseconds and is sometimes down.

## How it works

### A text becomes a list of numbers

An _embedding_ is a list of numbers that a model computes for a text. The model
has been trained so that texts which belong together get lists that are close to
each other. Ours is `all-MiniLM-L6-v2`, a small open model under the Apache
license. It returns 384 numbers for any text, and it was trained on more than a
billion pairs of sentences. By default it reads only the first 256 word pieces,
though, and ignores the rest without an error.[^minilm] That's plenty for a
dish. Cut anything longer into passages, and embed each one.

You don't have to install it. We ran it over the 100 dishes of the seed, name
and description together, and over 58 searches that we made up in the style of
Leyla's list. With [chapter 13](./full-text-search.md)'s search, 45 of those
find nothing. Two more rows are for later: a new text for one dish, and one
search by another model. The results, rounded to four decimals, are in
[`embeddings.tsv`](./code/vectors/embeddings.tsv), and
[`embed.py`](./code/vectors/embed.py) shows how we made them. Load them:

```sh
docker compose exec db psql -U delivery -f /code/vectors/load.sql
```

This is the beginning of a kunefe:

```sql
SELECT content, embedding[1:4] FROM embedded_texts WHERE content LIKE 'Kunefe%';
```

```text
               content               |            embedding
-------------------------------------+----------------------------------
 Kunefe: Warm cheese pastry in syrup | {-0.0981,-0.0756,-0.0143,0.0425}
```

None of these numbers means anything by itself. There is no "sweet" column. What
means something is how two lists compare. Think of each as an arrow in a space
with 384 directions, and compare where the arrows point. If they point the same
way, their _cosine similarity_ is 1, and if they have nothing to do with each
other, it's near 0.

All our arrows have length 1. In that case the similarity is easy to compute:
multiply the two lists number by number, and add up the products. The borek, a
layered pastry with cheese, gets 0.75 against the kunefe. Plain basmati rice
gets 0.09.

### Close is not the same as right

Here is what the model thinks of four searches. These are the closest dishes of
all 100, in order:

| Search                           | Closest dishes                                                     |
| -------------------------------- | ------------------------------------------------------------------ |
| warm dessert with syrup          | kunefe, baklava, affogato, gulab jamun                             |
| mild curry for children          | butter chicken, chicken katsu curry, vegetable korma, **vindaloo** |
| something warm and not too spicy | mole poblano, chicken shish, soba noodles, pizza diavola, vindaloo |
| a light lunch without meat       | doner plate, kofte, lahmacun, lasagne, iskender kebab              |

The first row is why people love embeddings. All four are desserts, and not one
of them says so on the menu. Chapter 13's search finds nothing.

The second starts very well. Then comes the vindaloo, whose description reads
"The hottest curry on this menu". The model put it there because it's a curry,
and a curry is what the search is mostly about. "Mild" and "hottest" both talk
about how hot a curry is, which makes them more alike than you'd want.

By the fourth row we're recommending five meat dishes to a vegetarian. The text
is about lunch and meat, so that's where the arrow points, and the small word
"without" hardly turns it. The first entry on Leyla's list has the same problem.
It gets spicy sausage, the vindaloo, and cold noodles.

So an embedding tells you what a text is about, and it can't promise anything.
If a customer is allergic to nuts, or has 12 euros, that belongs in a column and
in a `WHERE` clause. The similarity decides only the order of what's left.

### Exact, approximate, and what you lose

The simplest way to find the ten nearest dishes is to compute the distance to
every dish and keep the best ten. That's an _exact_ search. It's always right,
and its cost grows with the number of rows.

A B-tree can't help. It sorts by one value, and there are 384 here, none of them
more important than the rest. What helps is to give up on being always right.
The best-known index of this kind is _HNSW_, which stands for hierarchical
navigable small world. It links each vector to some of its near neighbors, and
the result is a graph. A few of the vectors are also in a second, sparser layer,
fewer still in a third.[^hnsw]

```text A search in an HNSW graph goes from the sparse top layer down to the full one
 layer 2    A ─────────────────────── B            start at A, B is closer
                                      ↓
 layer 1    A ───── C ───── D ─────── B            D is closer than B
                            ↓
 layer 0    A ─ E ─ C ─ F ─ D ─ G ─ H ─ I ─ B      look around D: G, F, H, ...
```

_Figure: The upper layers take long steps to get to the right area, and the
bottom layer holds every vector._

A search starts at the top, moves to whichever neighbor is closest to the query,
and goes down a layer when it can't get any closer. At the bottom it looks
around, keeping a list of the best candidates found so far, until none of them
leads to a better one.[^hnsw]

It never looks at most of the vectors, so it can miss one. In the drawing, say
the search stops after G, F, and H. It has never compared the query with E. If E
is a dish that belongs in the answer, you'll get another one in its place. The
number for this is _recall_: the share of the true nearest neighbors that the
search found.[^hnsw] If an exact search returns ten dishes, and the index
returns eight of them and two others, recall is 80%.

Remember that those two others look fine. They're dishes, they're similar, and
nobody who sees the page can tell. Every other index in this book changes how
fast you get the answer. This kind also changes the answer.

## Three solutions

### 1. Arrays and a sum

Core Postgres has arrays, and it can add. [`load.sql`](./code/vectors/load.sql)
stores each embedding as a `real[]` and defines the similarity in one line of
SQL:

```sql
CREATE OR REPLACE FUNCTION dot_product(a real[], b real[])
RETURNS double precision
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN (SELECT sum(x::double precision * y) FROM unnest(a, b) AS t (x, y));
```

Now a search is a join and a sort. The first five restaurants have a different
cuisine each, so their menus contain every dish once:

```sql
SELECT m.name, round(dot_product(d.embedding, q.embedding)::numeric, 3)
         AS similarity
FROM embedded_texts AS q
JOIN embedded_texts AS d ON d.model = q.model
JOIN menu_items AS m ON concat_ws(': ', m.name, m.description) = d.content
WHERE q.content = 'mild curry for children'
  AND q.model = 'all-MiniLM-L6-v2'
  AND m.restaurant_id <= 5
ORDER BY similarity DESC
LIMIT 5;
```

```text
        name         | similarity
---------------------+------------
 Butter chicken      |      0.623
 Chicken katsu curry |      0.569
 Vegetable korma     |      0.567
 Chicken vindaloo    |      0.535
 Prawn madras        |      0.518
```

There's no extension and no index, and recall is 100%. For a few hundred rows,
such as the answers on a help page, you can ship this today.

It stops being funny with more rows, because SQL takes each list apart into 384
rows and adds them up again. For 40,000 vectors that took 1.3 seconds. (Our
times are from an Apple M4 Pro, with Postgres 18.7 in Docker, limited to one
CPU.) It's a poor use of a processor that can multiply many numbers in one
instruction.

### 2. pgvector, beside the menus

[pgvector](https://github.com/pgvector/pgvector) is an extension with a type for
vectors, distance operators written in C, and two kinds of index. It has the
license of Postgres itself, and many hosting providers offer it.[^pgvector] We
use version 1.0, from December 2026. You need the image with the extensions, and
the files of chapters 7 and 13:

```sh
docker compose -f compose.yaml -f compose.extensions.yaml up -d --build --wait
docker compose exec db psql -U delivery -f /code/queue/schema.sql
docker compose exec db psql -U delivery -f /code/search/schema.sql
docker compose exec db psql -U delivery -f /code/vectors/schema.sql
```

The last of them, [`vectors/schema.sql`](./code/vectors/schema.sql), creates
this table:

```sql
CREATE TABLE menu_embeddings (
  menu_item_id bigint PRIMARY KEY REFERENCES menu_items (id) ON DELETE CASCADE,
  model        text NOT NULL,
  content      text NOT NULL,
  embedding    vector(384) NOT NULL
);
```

Then it fills the table, and you should know with what. We have 40,000 menu
items and only 100 different dishes. With 400 identical vectors for each dish,
every measurement would be meaningless. So the script lets each item's vector
lean a random bit toward another dish, and adds some noise. **These 40,000
vectors are synthetic.** They show how the index behaves. They don't show how
good the search is, and your recall will be different from ours.

#### Keeping the embedding true

The model is slow, and it's somebody else's service. It can't be a generated
column, and it has no business in the transaction in which Selma edits her menu.
So the edit commits together with a job for [chapter 7](./message-queue.md)'s
queue, and a worker does the rest. A trigger in the same file queues the job, so
that nobody who writes to a menu has to think of it:

```sql
CREATE OR REPLACE FUNCTION queue_embedding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = delivery, pg_temp AS $$
BEGIN
  INSERT INTO jobs (kind, payload)
  VALUES ('embed_menu_item', jsonb_build_object('menu_item_id', NEW.id));
  RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER queue_embedding
  AFTER INSERT OR UPDATE OF name, description ON menu_items
  FOR EACH ROW EXECUTE FUNCTION queue_embedding();
```

A new price doesn't queue anything, because the price isn't part of the text.

The interesting part is what happens when Selma saves twice. One worker has read
the first text and is waiting for the model. She corrects the text, and a second
worker takes the new job and happens to finish first. If the first worker now
stored its vector, it would overwrite the newer one. The menu would show the new
text, and the search would go by the old. So the worker remembers which text it
sent to the model, and stores the vector only if the dish still has that text:

```go
vector, err := model.Embed(ctx, content) // slow, and no transaction is open
if err != nil {
	return nil, fmt.Errorf("embed menu item %d: %w", p.MenuItemID, err)
}
return func(ctx context.Context, tx pgx.Tx) error {
	tag, err := tx.Exec(ctx, `
		INSERT INTO menu_embeddings (menu_item_id, model, content, embedding)
		SELECT id, $2, $3, $4::real[]::vector
		FROM menu_items
		WHERE id = $1 AND concat_ws(': ', name, description) = $3
		FOR SHARE
		ON CONFLICT (menu_item_id) DO UPDATE
		SET model = EXCLUDED.model, content = EXCLUDED.content,
		    embedding = EXCLUDED.embedding`,
		p.MenuItemID, model.Name, content, vector)
	if err == nil && tag.RowsAffected() == 0 {
		return errors.New("the dish changed while the model ran")
	}
	return err
}, nil
```

The error sends the job back to the queue, and the next attempt reads the new
text.

The table keeps the text too, in `content`, and that finds whatever slipped
through, such as an import that ran with the triggers disabled. A dish needs a
new embedding when its `model` or its `content` isn't what it should be.
`QueueStale` in [`vectors.go`](./code/vectors/vectors.go) queues a job for each
of those. Let [chapter 11](./scheduler.md)'s scheduler run it every night.

Selma would like to sell more to families, so she changes the text of her lentil
soup:

```sql
UPDATE menu_items
SET description = 'Warm red lentil soup with lemon, mild enough for children'
WHERE id = 32866;
```

```text
$ go run ./cmd/embed-menus
2026/12/28 21:03:52 queued 0
2026/12/28 21:03:52 INFO done job=1 kind=embed_menu_item attempt=1
```

The program sweeps once when it starts, and found nothing to add, because the
trigger had been there first. Then it works until you press Ctrl-C. It looks its
vectors up in `embedded_texts`. In your code, `Model.Embed` calls a service.

Dishes also leave. If you delete one, its embedding goes with it. But Postgres
won't let you delete a dish that somebody has ordered, because `order_items`
refers to it, and here that's all of them. Take such a dish off the menu with a
column of its own, and check that column in the `WHERE` clause of every search.

#### Search without an index

The operator `<=>` is the cosine _distance_, which is 1 minus the similarity, so
the best dishes come first in an ordinary sort. This is a search in the five
restaurants that deliver to somebody:

```sql
EXPLAIN (ANALYZE, COSTS OFF)
SELECT m.name, m.price
FROM menu_embeddings AS e
JOIN menu_items AS m ON m.id = e.menu_item_id
WHERE m.restaurant_id = ANY ('{1,2,3,4,5}')
ORDER BY e.embedding <=> (
  SELECT embedding::vector FROM embedded_texts
  WHERE content = 'mild curry for children' AND model = 'all-MiniLM-L6-v2')
LIMIT 10;
```

```text
 Limit (actual time=0.915..0.918 rows=10.00 loops=1)
   Buffers: shared hit=288 read=26
   ...
   ->  Sort (actual time=0.912..0.913 rows=10.00 loops=1)
         Sort Key: ((e.embedding <=> (InitPlan 1).col1))
         ->  Nested Loop (actual time=0.362..0.841 rows=100.00 loops=1)
               ->  Index Scan using menu_items_restaurant_idx on menu_items m
               ->  Index Scan using menu_embeddings_pkey on menu_embeddings e
```

314 pages for an exact answer. Postgres took the 100 dishes from an ordinary
B-tree on `restaurant_id`, computed 100 distances, and sorted them.

Even without the filter it isn't bad. All 40,000 distances took 13 ms, about a
hundred times faster than our array function on the same rows. It read 10,000
pages for that, though, because only four of these vectors fit on a page. One
such search keeps a processor busy for 13 ms and wants 78 MB in memory. That's
fine for a tool that five people use. A search box on every phone in the city
needs something better.

So ask first how many rows are left after your filter. An order platform, a help
desk with separate customers, a shop with categories: most searches are only
about a small part of the table. If it's a few thousand rows, stop here, even if
your vectors are longer than ours and cost a few more pages each. Your recall is
100%, and there's nothing to tune.

#### An index that guesses

Some searches do go across everything. Leyla wants a page of dishes from the
whole city, and that one needs an index:

```sql
SET maintenance_work_mem = '256MB';

CREATE INDEX menu_embeddings_hnsw_idx ON menu_embeddings
  USING hnsw (embedding vector_cosine_ops);
```

The operator class has to fit the operator. An index with `vector_cosine_ops`
serves `<=>` and no other distance.

With the default of 64 MB we got a notice first: "hnsw graph no longer fits into
maintenance_work_mem after 28364 tuples". Building took 13.1 seconds that way,
and 6.4 with 256 MB. On a real table, that notice is the difference between a
coffee and a night.

The page count for our curry falls from 10,000 to about 530. And the recall?
[`recall.sql`](./code/vectors/recall.sql) finds out. It asks the 58 searches
twice, once exactly and once through the index, and counts how many of the ten
results agree:

```sh
docker compose exec db psql -U delivery -f /code/vectors/recall.sql
```

```chart
type: line
title: Recall of the ten best dishes, by ef_search
subtitle: 58 searches on 40,000 synthetic vectors with 384 dimensions, HNSW with default options
unit: "%"
labels: ["10", "20", "40", "80", "160", "400"]
xLabel: hnsw.ef_search (each step roughly doubles)
yLabel: Recall
series:
  - name: HNSW
    values: [52.1, 66.7, 75.9, 84.3, 90.7, 96.6]
source: Our run of `code/vectors/recall.sql`, PostgreSQL 18.7 with pgvector 1.0.0.
```

_Figure: With the default of 40, about a quarter of the right dishes were
missing, and nothing said so._

The knob is `hnsw.ef_search`, the length of the candidate list from
[How it works](#exact-approximate-and-what-you-lose). A longer list means more
looking around. At 160 the curry search touched 930 pages, and at 400 it was
1,900, still a fifth of the full scan. At the default, 10 of our 58 searches
lost at least half of their results. The average hides that, so `recall.sql`
prints it next to the average.

These numbers are worse than you'll usually read, and our data is probably part
of the reason. It consists of 100 tight clumps, with real questions that lie
somewhere between them. Yours will have some other shape, which nobody else's
benchmark knows about.

Measure first, then set the knob in the transaction of the search, with
`SET LOCAL hnsw.ef_search = 160`.

**The index is as large as the table**, 78 MB for 40,000 dishes, and it wants to
be in memory. A `halfvec` stores each number in two bytes where `vector` takes
four.[^pgvector] An HNSW index also takes a `halfvec` of up to 4,000 dimensions,
and a `vector` only up to 2,000.[^pgvector] The table can keep the full numbers
while the index has the short ones:

```sql
DROP INDEX menu_embeddings_hnsw_idx;
CREATE INDEX menu_embeddings_hnsw_idx ON menu_embeddings
  USING hnsw ((embedding::halfvec(384)) halfvec_cosine_ops);
```

It's an expression index, so your `ORDER BY` has to say
`embedding::halfvec(384) <=> …` too. Forget that, and you get the full scan
back.

**The other kind of index is _IVFFlat_.** It sorts the vectors into lists around
a number of centers, and a search reads the few lists whose centers are
nearest.[^pgvector] The knob is the number of lists it reads, `ivfflat.probes`.
Here are all of them on our data, with the settings at the default and once at a
higher value:

| Index                 | Size  | Build | Recall, default | Recall, more effort |
| --------------------- | ----- | ----- | --------------- | ------------------- |
| None, exact           | 0     | 0     | 100%            |                     |
| HNSW on `vector`      | 78 MB | 6.4 s | 76%             | 97% at 400          |
| HNSW on `halfvec`     | 45 MB | 5.6 s | 73%             | 97% at 400          |
| IVFFlat with 40 lists | 63 MB | 0.4 s | 93%             | 99% at 12 probes    |

Build times are the middle of three runs. Recall moves a little with every
build. Four builds of the index on `vector` gave us between 72 and 80% at the
default, so the `halfvec` index loses nothing that we could measure, at a little
more than half the size. Use it by default.

IVFFlat looks like the winner, and on this table it is. It's quick to build, and
the 100 clumps in our data are a gift to any method that looks for centers. We
still use HNSW, for a reason that isn't in the table. IVFFlat chooses its
centers when you create the index, so you have to fill the table first, and they
don't move when the menus do. HNSW has no such training step, and the project
rates it higher for speed at the same recall.[^pgvector] Take IVFFlat if you
rebuild the whole table every night anyway.

#### The filter that empties the page

Leyla opens the new page, searches for a mild curry in the whole city, and
narrows it down to Mexican restaurants. She expects to see something odd but
edible. Before version 1.0, this is what the defaults would have given her:

```sql
SET hnsw.iterative_scan = off;

EXPLAIN (ANALYZE, COSTS OFF)
SELECT m.name, r.name
FROM menu_embeddings AS e
JOIN menu_items AS m ON m.id = e.menu_item_id
JOIN restaurants AS r ON r.id = m.restaurant_id
WHERE r.cuisine = 'mexican'
ORDER BY e.embedding::halfvec(384) <=> (
  SELECT embedding::halfvec(384) FROM embedded_texts
  WHERE content = 'mild curry for children' AND model = 'all-MiniLM-L6-v2')
LIMIT 10;
```

```text
 Limit (actual time=0.715..0.716 rows=0.00 loops=1)
   Buffers: shared hit=676 read=40
   ...
   ->  Nested Loop (actual time=0.715..0.715 rows=0.00 loops=1)
         ->  Nested Loop (actual time=0.327..0.561 rows=40.00 loops=1)
               ->  Index Scan using menu_embeddings_hnsw_idx on menu_embeddings
                     (actual time=0.319..0.386 rows=40.00 loops=1)
               ->  Index Scan using menu_items_pkey on menu_items m ...
         ->  Memoize (actual time=0.004..0.004 rows=0.00 loops=40)
               ->  Index Scan using restaurants_pkey on restaurants r ...
                     Filter: (cuisine = 'mexican'::text)
```

Zero rows, out of 8,000 Mexican dishes. The index knows nothing about cuisines.
It handed over its 40 candidates, all of them Indian or Japanese, and then the
join threw them away. As far as Postgres is concerned, the query is finished.

```text The index returns 40 candidates in order of distance, and the filter removes them
 distance   ───────────────────────────────────────────────────────────>
 found by the index   │▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓│  40 Indian and Japanese dishes
 pass the filter                            ░░ ░  ░░  ░░░  Mexican dishes
                                         └ the scan ends here
```

_Figure: The Mexican dishes exist, but they're all farther away than the last
candidate._

A larger `ef_search` only moves the line. What you want is a scan that continues
until the page is full. pgvector calls it an _iterative scan_, and since version
1.0 it's on by default for HNSW:[^changelog]

```sql
RESET hnsw.iterative_scan;
```

Now the same query returns ten dishes. To find them, the scan went through about
1,800 vectors and nearly 16,000 pages, and eight of the ten are the right ones.
The exact search touches about 11,000 pages, so here the index costs more and
gives less. A filter and a query that pull in opposite directions do that, and
the planner can't see it coming.

There's an end to its patience, too. It stops after about 20,000 vectors
(`hnsw.max_scan_tuples`), or when it has used up its memory.[^pgvector] Then
you'll get a short page again. For IVFFlat, iterative scans are off unless you
switch them on.

So here is the order in which to try things:

1. If the filter leaves a few thousand rows, filter first and compute exactly.
   An ordinary index on the filter column is all it takes.
2. If there are only a few values, such as five cuisines, build one partial
   index for each. The cuisine then has to be a column in `menu_embeddings`.
3. Otherwise rely on the iterative scan, and count the pages that come up short.

#### Words and meaning together

Someone types "manti". It's the name of a dish, and a perfectly good search. The
closest dish, according to the model, is a horchata, which is a sweet rice
drink. A small English model hasn't met many Turkish dumplings.

[Chapter 13](./full-text-search.md)'s search finds the manti immediately, and is
helpless when faced with a grandmother. (The model suggests bruschetta, gyoza,
and samosas. It depends on the grandmother.) So ask both, which is known as
_hybrid search_. That leaves you with two lists, and scores that can't be
compared. A `ts_rank` of 0.6 and a distance of 0.4 have nothing to say to each
other.

_Reciprocal rank fusion_ ignores the scores. It takes a dish's place in each
list, adds up 1 / (60 + place), and sorts by the sum. The three people who
proposed it found that this simple formula beat the best of the lists it
combined in nearly all of their experiments. The 60 came from a pilot run, and
they report that the exact value isn't critical.[^rrf]

This is the end of [`hybrid.sql`](./code/vectors/hybrid.sql). `words` holds the
50 best matches from the text search with their places, and `meaning` the 50
nearest dishes with theirs:

```sql
SELECT m.id, m.name, r.name AS restaurant,
       words.place AS by_words, meaning.place AS by_meaning
FROM words
FULL JOIN meaning USING (id)
JOIN menu_items AS m USING (id)
JOIN restaurants AS r ON r.id = m.restaurant_id
ORDER BY coalesce(1.0 / (60 + words.place), 0)
       + coalesce(1.0 / (60 + meaning.place), 0) DESC,
         words.place, id
LIMIT 10;
```

The `FULL JOIN` keeps a dish that only one list knows. The best dish by words
alone and the best by meaning alone get the same sum, and then the words win. A
dish that's high in both lists can still pass the best one by words. Both lists
look at the same restaurants, in the same snapshot. If you've ever merged the
answers of two search services in application code, you'll know what that's
worth.

```text
$ go run ./cmd/ask-menu manti
words  meaning  dish
    1        4  Manti
    -        1  Horchata
    -        2  Matcha ice cream
    -        3  Basmati rice
...

$ go run ./cmd/ask-menu mild curry for children
words  meaning  dish
    -        1  Butter chicken
    -        2  Chicken katsu curry
    -        3  Vegetable korma
    -        4  Chicken vindaloo
...
```

The manti is fourth by meaning and first by words, so its sum is 1/64 + 1/61, or
about 0.032. The horchata is first by meaning only, and 1/61 is about 0.016. A
decent place in both lists beats the best place in one. For the curry, the words
found nothing, and the model carries it alone.

In Go, `Search` gives the model 300 ms. If there's no answer by then, it logs a
warning and searches by words alone. You can see that with a search of your own.
Our stand-in for the model knows only the ones in
[`queries.txt`](./code/vectors/queries.txt), and fails for any other text.

### 3. pgvector on an instance of its own

One day the menus will be a small part of your vectors. There'll be reviews,
photos, and whatever the new recommendations team is planning. An HNSW index
that doesn't fit in memory anymore will push out the pages that orders need, and
building it will compete with checkout. Then the vectors can move out, to a
second Postgres with settings of its own.

A read replica isn't enough for that. It takes the searches off the primary, but
it's a copy of the whole server. The index is still built on the primary, and it
is on both machines afterwards.

So use logical replication, and send over only what a search filters by. On the
platform's database:

```sql
ALTER SYSTEM SET wal_level = logical;
```

```sh
docker compose restart db
docker compose -f compose.yaml -f compose.extensions.yaml \
  -f vectors/compose.vectors.yaml up -d --wait vectors
```

```sql
CREATE PUBLICATION menu_texts FOR TABLE
  menu_items (id, restaurant_id, name, description, price),
  restaurants (id, name, cuisine);
```

The new instance creates its tables from [`node.sql`](./code/vectors/node.sql),
with an empty `menu_embeddings`, a queue, and a `search` column of its own for
the search by words. There, subscribe:

```sql
CREATE SUBSCRIPTION menu_texts
  CONNECTION 'host=db user=delivery password=delivery dbname=delivery'
  PUBLICATION menu_texts;
```

The copies of the menus arrive by themselves, and follow each later change. Copy
the embeddings over once, with `COPY`, and build the index there. The worker
moves too, and `hybrid.sql` runs there unchanged. But Selma's edit can't queue a
job on another server in its own transaction, and our trigger isn't there. The
sweep has to find her change, so run it every minute.

Look at what you've given up. A search returns ids, and the application fetches
the dishes from the other database, where one of them may have been deleted a
moment ago. There's a delay between Selma's edit and the copy. And the platform
now has a replication slot, which can fill its disk if the vector instance stays
away ([chapter 8](./event-bus.md)).

One trap is well hidden. `ON DELETE CASCADE` doesn't work on that side. The
process that applies the changes doesn't fire ordinary triggers,[^logical] and
foreign keys are built out of triggers.[^replica-role] We tried it: the menu
item disappeared, and its embedding stayed. That's why `node.sql` has no foreign
key. A nightly `DELETE` removes the orphans, and the join with `menu_items`
hides them until then.

If you've tried this at home, run `DROP SUBSCRIPTION menu_texts` on the new
instance before you delete it. That also removes the slot.

## Comparison

|                        | Arrays             | pgvector beside the data         | An instance of its own              |
| ---------------------- | ------------------ | -------------------------------- | ----------------------------------- |
| Recall                 | 100%               | 100%, or what you measure        | 100%, or what you measure           |
| Comfortable size       | hundreds of rows   | until the index fills memory     | the same limit, with its own memory |
| Building an index      | none               | competes with your orders        | competes only with searches         |
| Filters                | any column         | any column                       | the columns you replicate           |
| A changed or gone dish | as beside the data | hidden at once, changed by a job | after the replication delay         |
| Where it runs          | anywhere           | wherever pgvector is offered     | the same, twice                     |

## Recommendation

Use pgvector in the database that has your data, and begin without a vector
index. Filter by whatever the customer has already told you, compute the
distances exactly, and merge with the text search.

When the exact search gets too slow, add HNSW on `halfvec`, and make
`recall.sql` part of the change. Decide beforehand how much recall you need. For
"dishes like this one", 90% is plenty, because nobody can say what the right
tenth dish would have been. If you look for duplicates, or for the clause in a
contract, one missing row can be the one you needed. Then stay with exact search
for as long as you can.

Move to a second instance when the index and your orders fight over memory. The
search runs there unchanged, so there's no reason to do it early.

## Failure modes

**Recall drops, and nobody notices.** The table grows, a colleague resets
`ef_search` because it made a graph look better, and the answers get a little
worse. Customers don't report the dish they never saw. Run `recall.sql` every
week, and treat its number like a latency.

**Somebody changes the model.** The new one is better, so the search service
starts to use it, and the dishes still have the vectors of the old one. If the
dimensions differ, you're lucky, and you get an error. We put the curry search
through `all-MiniLM-L12-v2`, a sibling with 384 dimensions as well,[^l12] and
compared it with our dishes. The katsu curry came first with 0.43, then the
vindaloo with 0.41, and the butter chicken with 0.40. All curries, all
plausible, and the hottest one has moved up to second place. You could run this
for months. Two models have two different spaces, even if they're related, so
store the model's name with each vector and never compare across names.
`hybrid.sql` checks it with `e.model = $4`. (Our other examples leave that out,
since the table has only one model.) `QueueStale` with a new name is no way to
switch, because it replaces the old vectors one dish at a time, and until it's
done the search knows only part of the menu. Embed everything a second time, and
then change over at once. Exercise 7 does that.

**A distance in the `WHERE` clause.** "Nothing below a similarity of 0.65" is a
sensible wish. Written as `WHERE distance < 0.35`, it became expensive with
version 1.0. If fewer than ten rows qualify, the iterative scan goes on looking
for them, until it gives up. Our curry search touched more than 45,000 pages
that way. Take the ten nearest in a CTE marked `MATERIALIZED`, and put the
condition outside. The upgrade notes ask you to do this before you
upgrade.[^pgvector] It brought us back to about 550, which is what the plain
search costs.

**The build that blocks lunch.** `CREATE INDEX` stops all writes to the table
while it runs, and HNSW runs for long. In production, use `CONCURRENTLY`
([chapter 4](./indexes-explain-optimization.md)). Give it
`maintenance_work_mem`, but not all your memory. In Docker, the parallel build
also needs `shm_size` to be at least that large, or it fails. Vacuum can be slow
on an HNSW index as well, and the README advises to run
`REINDEX INDEX CONCURRENTLY` first.[^pgvector]

**The model is down.** New dishes wait in the queue, and if the outage outlasts
their ten attempts, `QueueStale` finds them again. The search is another matter,
since each query needs the model as well. That's what the 300 ms in `Search` are
for. Cache the vectors of common queries, too. "Pizza" won't mean something else
tomorrow.

## Observe it

Recall comes first, with `recall.sql` on a schedule and queries taken from your
own log. The second thing to know is how hard the index has to work:

```sql
SELECT i.indexrelname, i.idx_scan AS searches,
       i.idx_tup_read / nullif(i.idx_scan, 0) AS vectors_per_search,
       pg_size_pretty(pg_relation_size(i.indexrelid)) AS size,
       round(100.0 * s.idx_blks_hit
             / nullif(s.idx_blks_hit + s.idx_blks_read, 0), 1) AS cached
FROM pg_stat_user_indexes AS i
JOIN pg_statio_user_indexes AS s USING (indexrelid)
WHERE i.relname = 'menu_embeddings';
```

If you ask for 10 rows and `vectors_per_search` is in the thousands, a filter is
making most of your searches walk through the city. It's an average, so a few
long walks among many short ones won't show. If `cached` falls while `size`
grows, you're on the way to solution 3.

This one counts the dishes whose vector is missing or out of date. It should go
back to zero within a minute or so after every edit:

```sql
SELECT count(*) AS stale
FROM menu_items AS m
LEFT JOIN menu_embeddings AS e ON e.menu_item_id = m.id
WHERE (e.model, e.content) IS DISTINCT FROM
      ('all-MiniLM-L6-v2', concat_ws(': ', m.name, m.description));
```

Postgres can't tell you about pages that came up short. Log the number of
results in the application, and alert when a search that asked for ten gets
fewer.

## When to leave Postgres

Do the arithmetic before you do the migration. Many models return more numbers
than ours. For vectors with 1,536 dimensions, we measured 4.1 kB of HNSW index
per `halfvec`, because two of them fit on a page. A million of those are 4 GB,
which is a small server today. A hundred million are 410 GB, and there your
options get narrow.

These are the signs:

- **The index doesn't fit in the memory of a machine you're willing to pay
  for**, not even with one bit per number and a second pass over the real
  vectors (exercise 5).
- **Building or rebuilding takes longer than you can wait.** You'll want a new
  model once a year or so, and each one means a new index.
- **Most of your filters are of the awkward middle kind**, too wide to compute
  exactly and too narrow for the graph. Qdrant builds extra links for filtered
  values into its graph,[^qdrant] and pgvector has nothing like it.
- **Millions of customers with a small set of vectors each** can be a reason,
  but look twice. With a B-tree on the customer, exact search is quick for every
  one of them.

When you leave, the table stays. `menu_embeddings` has the vectors, the texts,
and the name of the model. That's enough to fill any vector database without
paying for the embeddings again. Feed it from the outbox in
[chapter 8](./event-bus.md). Keep the query in Postgres that checks which of the
returned dishes still exist.

## Cheat sheet

| You want to                       | Do this                                                                 |
| --------------------------------- | ----------------------------------------------------------------------- |
| Find the nearest rows             | `ORDER BY embedding <=> $1 LIMIT 10`, ascending, with nothing around it |
| Search a small part of the table  | A B-tree on the filter, and no vector index                             |
| Search everything                 | HNSW on `(embedding::halfvec(n)) halfvec_cosine_ops`                    |
| Get better recall                 | `SET LOCAL hnsw.ef_search`, and measure it                              |
| Know the recall                   | The same query with `enable_indexscan = off`, and compare               |
| Fill a filtered page              | `hnsw.iterative_scan`, on by default since 1.0                          |
| Require a minimum similarity      | Top ten in a `MATERIALIZED` CTE, the condition outside                  |
| Build faster                      | Raise `maintenance_work_mem` until the notice goes away                 |
| Merge words and meaning           | Sum of `1 / (60 + place)` over both lists                               |
| Notice a stale vector             | Store the model and the text beside it, and compare                     |
| Obey "not", "without", or a price | A column and a `WHERE` clause                                           |

## Self-check

Answers are in [appendix A](./solutions.md).

1. A search returns ten sensible dishes. Why doesn't that tell you anything
   about recall?
2. Why did the search for a mild curry in Mexican restaurants return nothing,
   and why would `ef_search = 80` probably not have helped?
3. The worker embeds a text, and the dish changes before it can store the
   vector. What would go wrong without the last condition in the `WHERE` clause
   of its `INSERT`, the one that compares the text?
4. Why does rank fusion use places, when both searches return perfectly good
   scores?
5. When is an exact search the better choice, although you have an index?

## Exercises

1. **Easy.** Before you run it: which dishes will be closest to "cheesecake",
   given that nobody sells one? And to "pizza without cheese"? Then use the
   query from solution 1.
2. **Easy.** Which two different dishes on our menus are the most alike,
   according to the model? Would you suggest one when the other is sold out?
3. **Medium, repair.** A colleague shows the similarity to customers, and sorts
   by it: `ORDER BY 1 - (embedding::halfvec(384) <=> $1) DESC LIMIT 10`. It
   returns the right dishes and reads the whole table. Explain why, and fix it
   without losing the number on the page.
4. **Medium, repair.** Replace the HNSW index by an IVFFlat index on `embedding`
   with 40 lists. An old runbook says to `SET ivfflat.probes = 1` "for speed".
   Do that, and look for "soup for someone with a cold" in Indian restaurants.
   How many results do you get? Find two ways to fix it.
5. **Medium.** `binary_quantize` keeps one bit per number. Build an HNSW index
   on it with `bit_hamming_ops`. Fetch 10, 50, and 200 candidates through it,
   sort those by the real distance, and measure the recall of the best ten. What
   do you save?
6. **Medium.** Change the description of a dish to something the recorded model
   has never seen, and start `embed-menus`. Watch the job. What does a search
   return for this dish in the meantime, and what happens after the last
   attempt?
7. **Hard.** Change the model without an hour of nonsense. Both models must have
   their vectors in the table at the same time, each with its own index, and
   each index with the vectors of one model only. The switch must be one short
   transaction. You may use the same vectors for both models, under two names.

## Mini-project

Build "dishes like this one". On the page of a dish, show five others that the
same customer can order, from restaurants other than this one.

- It takes a dish and a list of restaurants, and needs no call to the model.
- No dish appears twice, although 400 restaurants sell the same one.
- If a customer has marked a cuisine as "not for me", it never shows up.
- If a dish has no embedding yet, show the most popular dishes of the same
  cuisine.

You're done when a test compares your results with an exact search for 50 random
dishes. Also add a dish, embed it, and delete it in one session. It must be gone
from the suggestions in the next request. As a stretch goal, start from
everything the customer has ordered, with `avg(embedding)`. Compare the
suggestions for Bram, who has ordered 26 different dishes, with those for user
1, who has 3,122 orders, and explain what you see.

## Sources

[^pinecone]:
    Pinecone,
    [_Check data freshness_](https://docs.pinecone.io/guides/data/check-data-freshness),
    Pinecone documentation, 2026.

[^minilm]:
    sentence-transformers,
    [_all-MiniLM-L6-v2_](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2),
    model card, revision `1110a243`, 2026.

[^l12]:
    sentence-transformers,
    [_all-MiniLM-L12-v2_](https://huggingface.co/sentence-transformers/all-MiniLM-L12-v2),
    model card, revision `a50ef001`, 2026.

[^hnsw]:
    Yu. A. Malkov and D. A. Yashunin,
    [_Efficient and robust approximate nearest neighbor search using Hierarchical Navigable Small World graphs_](https://arxiv.org/abs/1603.09320),
    arXiv:1603.09320, 2016, revised 2018.

[^pgvector]:
    pgvector contributors,
    [_pgvector_](https://github.com/pgvector/pgvector/blob/v1.0.0/README.md),
    README and license, version 1.0.0, 2026.

[^changelog]:
    pgvector contributors,
    [_Changelog_](https://github.com/pgvector/pgvector/blob/v1.0.0/CHANGELOG.md),
    version 1.0.0, 2026.

[^rrf]:
    Gordon V. Cormack, Charles L. A. Clarke, and Stefan Büttcher,
    [_Reciprocal Rank Fusion outperforms Condorcet and individual Rank Learning Methods_](https://cormack.uwaterloo.ca/cormacksigir09-rrf.pdf),
    SIGIR 2009.

[^logical]:
    PostgreSQL Global Development Group,
    [_Logical Replication: Architecture_](https://www.postgresql.org/docs/18/logical-replication-architecture.html),
    PostgreSQL 18 Documentation, 2025.

[^replica-role]:
    PostgreSQL Global Development Group,
    [_Client Connection Defaults_](https://www.postgresql.org/docs/18/runtime-config-client.html),
    `session_replication_role`, PostgreSQL 18 Documentation, 2025.

[^qdrant]:
    Qdrant,
    [_Indexing: Filterable HNSW Index_](https://qdrant.tech/documentation/manage-data/indexing/),
    Qdrant documentation, 2026.

## Further reading

- The pgvector README, cited above. It's one page, it's kept current, and it
  answers most questions that people ask on forums.
- Malkov and Yashunin's paper, cited above. Read the first four pages for the
  idea, and look at figure 1 for longer than you think you need to.
- Christopher Manning, Prabhakar Raghavan, and Hinrich Schütze, _Introduction to
  Information Retrieval_, Cambridge University Press, 2008. The chapter on
  evaluation is about whether the results were any good. Its "recall" is the
  share of the relevant documents that were found, so it's a different number
  from ours.
