---
title: Data Modeling
summary:
  Choosing the shape of stored data (normalized tables, documents, wide rows, or
  a graph) to make the most frequent reads and writes cheap.
type: concept
status: reviewed
tags: [data-modeling, databases, schema-design]
last-verified: 2026-12-30
terms:
  Data model relationships: "#entities-relationships-and-keys"
  Normalization: "#the-relational-model-and-normalization"
  Denormalization: "#denormalization"
  Schema evolution: "#schema-evolution"
  Expand and contract: "#schema-evolution"
  Parallel change: "#schema-evolution"
---

# Data Modeling

## TL;DR

- A data model decides which facts you store, where, and how they refer to each
  other. That shape sets what every read and write costs, and it is one of the
  hardest parts of a system to change later.
- **Normalize** (store each fact once and refer to it by key), and a change
  touches one row. Reads pay with joins.
- **Denormalize** (copy or embed what you read together), and a read is one
  lookup. Every change to a copied fact fans out to all its copies, and a
  fan-out that stops half-way leaves them disagreeing.
- A copy pays while _reads × lookups saved_ outweighs _changes × copies_. Check
  the largest fan-out, not the average.
- A relational store answers questions you did not plan for. Key-value,
  document, and wide-column stores answer the ones you designed their keys for.
  So list the access patterns first, and change a schema by adding before
  removing.

## Why it matters

Every system stores facts: this user has this name, this order belongs to that
user. The same facts can be laid out in many shapes, and the shape decides what
each request costs.

Take a store that keeps every order together with the buyer's name:

| order_id | user_id | user_name | total |
| -------- | ------- | --------- | ----- |
| 101      | 1       | Ada       | $40   |
| 102      | 2       | Ben       | $15   |
| 103      | 1       | Ada       | $22   |

Showing an order is one lookup. But the fact "user 1 is called Ada" now lives in
every order that user 1 placed. That causes the problems that the normal forms
exist to prevent[^kent]:

- Renaming the user means rewriting every one of their orders.
- If you rewrite only some of those rows, the store holds two names for one
  user, and nothing says which is right. Order 101 has the new name, and 103
  still says Ada.
- A user who placed no orders has no row to keep a name in.

If you move the name into a table of its own, all three problems disappear.
Showing an order then takes two lookups instead of one.

Neither shape is wrong. Each is a bet on which operations will be common. The
bet is expensive to take back, because changing the shape means rewriting stored
data underneath a running system. Data modeling is making that bet on purpose.

## How it works

### Entities, relationships, and keys

Start with what the system must remember, before choosing a database.

An _entity_ is a thing that can be told apart from every other thing: a user, an
order, a product. A _relationship_ is an association among entities: this user
placed that order. An _attribute_ is a value recorded about either one[^chen].
Each relationship has a _cardinality_: one-to-one, one-to-many, or many-to-many.

A _primary key_ is the attribute, or combination of attributes, whose value
identifies exactly one row. A _foreign key_ is an attribute whose values are
primary-key values of some table, often another one. It is how one row refers to
another[^codd].

Choose keys that never change. Every row that refers to a record holds a copy of
its key. So when a key changes, as an email address or a username can, you have
to rewrite it in all of those rows. An
[identifier the system generates](../data-and-storage/unique-id-generation.md)
has no reason to change.

```mermaid
erDiagram
    accTitle: Users, orders, order lines, and products
    accDescr: A user places many orders. An order contains one or more order lines. A product is sold in many order lines. Each order line carries the keys of its order and its product.
    USER ||--o{ ORDER : places
    ORDER ||--|{ ORDER_LINE : contains
    PRODUCT ||--o{ ORDER_LINE : "is sold in"
    USER {
        int id PK
        string name
    }
    ORDER {
        int id PK
        int user_id FK
    }
    ORDER_LINE {
        int order_id FK
        int product_id FK
        int quantity
    }
    PRODUCT {
        int id PK
        string name
    }
```

_Figure: A many-to-many relationship becomes an entity of its own. The order
line sits between orders and products and holds the facts that belong to the
pair._

### The relational model and normalization

The relational model stores each kind of entity as a table of rows. It expresses
every relationship by matching values: an order's `user_id` equals some user's
`id`. The model nests nothing, and no row points at another row's location. A
_join_ combines rows from two tables at read time, wherever those values
match[^codd].

The point is independence. Codd's argument was that programs should keep working
when the stored representation changes, and should not depend on which access
paths happen to exist[^codd]. In practice, you do not have to know the question
when you design the table. The database can also guard the model. A foreign-key
constraint rejects a row whose reference matches nothing. This guarantee is
called _referential integrity_[^pg-constraints].

_Normalization_ is restructuring tables until every fact is stored once. The
rule of thumb fits in a sentence. Every non-key column must be a fact about the
key, the whole key, and nothing but the key[^kent].

| Normal form | Requires[^kent]                                        | A violation, in this entry's tables                                   |
| ----------- | ------------------------------------------------------ | --------------------------------------------------------------------- |
| First       | Every row has the same columns, and no repeating group | An order row that holds a list of products of varying length          |
| Second      | No column is a fact about only part of a composite key | `product_name` in `order_line`, whose key is `(order_id, product_id)` |
| Third       | No column is a fact about another non-key column       | `user_name` in `order`: it describes `user_id`, not the order         |

The payoff is on the write side: a change touches one row, and two rows cannot
disagree about a fact only one of them holds. The cost is on the read side. Data
that could have come from one record now comes from several. The rules assume
that non-key columns change often. When you weigh real performance requirements,
a design need not be fully normalized[^kent].

### Denormalization

_Denormalization_ is storing a fact in more than one place on purpose, so that a
read finds everything in one record. The opening example did it, because it
copied the buyer's name into each order.

```figure
name: denormalized-copies
alt:
  Three users and eight orders stored twice, side by side. In the normalized
  shape a name is in the users table only. In the denormalized shape every order
  also carries a copy of it. Reading an order marks two rows on the left and one
  on the right. Renaming a user marks one row on the left, and the user plus
  each of their orders on the right.
guide:
  - "**Each panel** holds the same three users and eight orders. The left stores
    a user's name once. The right also copies it into every order, as
    `user_name`."
  - "**R** in front of a row means the last step read it, and **W** means the
    last step wrote it. The outline around the row repeats the tag."
  - "**The two lines under each panel** count rows for the last step, and for
    everything since the reset."
  - "**stale** marks a copy that no longer matches its user row: the store now
    holds two answers to one question."
  - "**stop half-way** makes the next rename fail after half of its copies. The
    normalized shape writes a single row, so it has no half-way."
  - "Rename user 1, who has five orders, and compare the W tags. Then tick
    **stop half-way**, rename again, and read the next order."
```

_Figure: The copy turns a two-row read into a one-row read, and a one-row rename
into one write per order. Try a rename that stops half-way._

Ada is user 1, with five orders. Renaming her writes 1 row on the left and 6 on
the right: her user row and five copies. Stop that rename half-way, and only two
copies have the new name. The other three orders still show the old one, and
reading one of them gives no sign that it is wrong.

Count the rows. With the name stored once, a read touches 2 rows and a rename 1.
With the name copied, a read touches 1 row and a rename touches 1 + _k_, where
_k_ is the number of copies. The copy saves one row per read and costs _k_ rows
per rename. So it pays only while renames are fewer than `1/(k + 1)` of all
operations.

```chart
type: line
title: Records touched per operation, as renames become more common
subtitle: 1,000 users and 12,000 orders, so a name has 12 copies on average
labels: ["0%", "2%", "4%", "6%", "8%", "10%", "12%", "14%"]
xLabel: Share of operations that are renames
yLabel: Records touched
series:
  - name: Name stored once
    values: [2, 1.98, 1.96, 1.94, 1.92, 1.9, 1.88, 1.86]
  - name: Name copied into orders
    values: [1, 1.24, 1.48, 1.72, 1.96, 2.2, 2.44, 2.68]
source: Counted by `scripts/experiments/data-modeling.ts`.
```

_Figure: With 12 copies per name the lines cross at 7.7% renames — one operation
in 13. Past that point the copy costs more than it saves._

There are two cautions. First, records touched is a rough measure. It treats a
read and a write as equal. It also ignores that two rows fetched in one query
are cheaper than two round trips. It is still the right first count, because it
shows how each shape's cost grows. Second, the average hides the tail. In the
dataset behind the chart the mean user has 12 orders, the median user 6, and the
busiest 747. One rename of that user is 748 writes.

Not everything that looks like a copy is one. A _snapshot_, such as the unit
price on an order line, records the price at the time of the order. That is a
different fact from the product's price today. You write it once and never
update it, so it has no fan-out. Data that never changes is a good candidate for
duplication[^mongo-practices]. A _derived value_, such as an order total or a
count of orders, is the opposite, because it goes stale exactly as a copy does.

### Other shapes for the same facts

A table of flat rows is one shape. Four others are in common use. Three of them
(key-value, document, and wide-column) share an idea. You store a cluster of
closely related data as one unit, an
[_aggregate_](../../software-engineering/architecture/ddd-building-blocks.md#aggregates),
and fetch it whole. That works well when reads line up with the aggregate, and
badly when a question cuts across it[^aggregate]. If each order is stored with
its lines, "show order 104" is one read. "Who bought a kettle?" has to open
every order, unless a second structure leads from products to orders.

| Model       | The unit you read and write                                                | Makes cheap                                            | Makes expensive                                                                     |
| ----------- | -------------------------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Relational  | A row, joined with other rows at read time[^codd]                          | Any question over the stored facts, or changing a fact | Assembling one screen from many tables on every read                                |
| Key-value   | An opaque value under a key[^dynamo]                                       | Get and put by key                                     | Everything else: a store that does not interpret the value cannot query inside it   |
| Document    | A document of nested documents and arrays. Fields may differ[^mongo-model] | Reading or writing one whole aggregate                 | Facts shared between documents: fetched separately, or duplicated[^mongo-practices] |
| Wide-column | A row of columns under a row key, with rows sorted by key[^bigtable]       | One row, or a short run of neighboring keys            | Any question the key does not lead to: there are no joins[^cassandra]               |
| Graph       | Nodes and typed, directed relationships, both with properties[^neo4j]      | Paths: following relationships from a starting node    | Splitting across machines: it has no aggregate to use as the unit[^aggregate]       |

In a wide-column store the key carries most of the model.
[Cassandra](../core-technologies/cassandra.md#the-data-model) splits a table's
primary key in two. The _partition key_ decides where a group of rows lives, and
the _clustering keys_ sort the rows inside that group[^cassandra]. Choosing them
is choosing which reads are a single lookup. How partitions spread over machines
belongs to [Sharding](./sharding.md).

### Design from the access patterns

The store decides which direction you design in.

**Entities first.** In a relational database you can normalize the entities
without knowing the queries, and extend the model when new questions
arrive[^ddb-design]. Joins make up the difference at read time.

**Queries first.** In a store without joins, the shape has to match the question
in advance. The guidance for
[DynamoDB](../core-technologies/dynamodb.md#tables-items-and-keys) is to know
those questions before you start on a schema. The reason is that you can query
data efficiently in only a limited number of ways[^ddb-design]. Cassandra's
guidance is the same: a table backs each query, so you write one entity into
several tables[^cassandra].

An _access pattern_ is one such question, stated precisely: what the caller
knows, what it gets back, and how often it asks.

1. List every access pattern, with its rate and how fresh the answer must be.
2. For each, name the key it starts from and count the records it touches.
3. Shape the records so the frequent patterns touch one record, or one run of
   neighboring keys.
4. For every copy this introduces, write down who updates it and how large its
   fan-out can get.
5. Find the question the shape cannot answer, and decide now what it will cost.

The same pass is worth doing on a relational schema, where the question becomes
which index serves each pattern. See
[Database Indexing](./database-indexing.md).

### Embed or reference

In a document, the decision repeats for every relationship. You put the related
record inside its parent (_embed_), or store it separately and keep its key
(_reference_). In the order below the lines are embedded, the user is
referenced, and the product is referenced with two of its fields copied in.

```json
{
  "id": 104,
  "user_id": 1,
  "lines": [
    { "product_id": 7, "name": "Kettle", "unit_price": 9, "quantity": 1 }
  ]
}
```

Embedding suits a child that its parent contains and that you query with it.
Referencing suits a child that grows without bound, is high in number, or can
exist without the parent[^mongo-practices].

```mermaid
flowchart TD
    accTitle: Embed or reference a related record
    accDescr: Three questions in order. If the child is not read together with its parent, reference it. If it is not bounded in count and size, reference it. If other parents share it, reference it and copy the few fields the read needs. Otherwise embed it in the parent.
    Q1{{"Read together with the parent?"}}
    Q2{{"Bounded in count and size?"}}
    Q3{{"Shared with other parents?"}}
    E["Embed in the parent"]
    R["Reference by key"]
    C["Reference, and copy the fields a read needs"]
    Q1 -- no --> R
    Q1 -- yes --> Q2
    Q2 -- no --> R
    Q2 -- yes --> Q3
    Q3 -- no --> E
    Q3 -- yes --> C
```

_Figure: Embed only what the parent owns, reads, and can hold. Reference
anything shared, and remember that a copied field brings its fan-out with it._

Ask the questions about Ada's record. You could put all her orders inside it and
show her history with one read. The first answer is yes, but the second is no,
because she can keep ordering for years. So each order stays separate and holds
her key. The kettle passes the first two questions and stops at the third, since
other orders contain it too. That is why the line keeps its key and copies two
fields.

The second question is strict for two reasons. Stores cap the size of a record:
a MongoDB document at 16 mebibytes[^mongo-limits], a DynamoDB item at 400
KB[^ddb-limits]. And long before the list reaches the cap, every read and write
of the parent also reads and writes the list.

Embedding also buys something: a change inside one document is a single atomic
write, where the same change across referenced documents takes several separate
operations[^mongo-practices]. Changes that must span records are the subject of
[Transactions](./transactions.md).

### Schema evolution

The model will change, under two constraints. During a deploy, old code and new
code run side by side. And data written years ago is still stored in its
original shape. So old and new code both have to be able to read every change.

Where the schema lives decides what a change involves:

- **In the database.** A relational database checks writes against the schema,
  and a change is a statement it executes. In
  [PostgreSQL](../core-technologies/postgresql.md), adding a column with a
  non-volatile default does not rewrite the table. Changing a column's type
  normally rewrites the whole table and its indexes. `ALTER TABLE` also takes an
  [exclusive lock](../concurrency-and-transactions/locks-and-deadlocks.md#shared-and-exclusive-locks)
  unless a form says otherwise[^pg-alter].
- **In the code.** Documents in one MongoDB collection need not share a set of
  fields, and MongoDB enforces structure only where you turn on
  validation[^mongo-model]. A new field needs no migration[^mongo-practices].
  But the old shapes stay, and every reader has to handle each shape ever
  written.

Either way, the safe changes are additive. Protocol Buffers states the rule for
records in its binary format[^protobuf]:

- Adding a field is safe in both directions, because new code can parse old
  records and old code ignores a field it does not know.
- Changing a field's number is not safe.
- A deleted field's number is reserved, so it is never reused.

A rename, a split, or a new type is not additive. If you rename `total` to
`total_cents` in one step, servers with the old code still ask for `total` until
the deploy ends. They no longer find it. So you do it in three steps, and you
can release your code after any of them[^parallel]. This is _expand and
contract_, also called _parallel change_:

- Add the new form beside the old.
- Migrate data and code to it.
- Remove the old form only when nothing reads it[^parallel].

```mermaid
flowchart TD
    accTitle: Renaming a field with expand, migrate, contract
    accDescr: Four states in order. First only the old field exists. After the expand step both fields exist and writers fill both. After the migrate step old records are backfilled and readers use the new field. After the contract step only the new field exists.
    A["Old field only"] -- expand --> B["Both fields, writers fill both"]
    B -- migrate --> C["Backfilled, readers use the new one"]
    C -- contract --> D["New field only"]
```

_Figure: Each arrow is a separate deploy, and every state works with the code on
either side of it._

## Trade-offs

The central trade is between the write side and the read side.

|                         | Each fact once, referenced by key     | Copied or embedded                           |
| ----------------------- | ------------------------------------- | -------------------------------------------- |
| Reading one aggregate   | Several lookups, or a join            | One lookup                                   |
| Changing a shared fact  | One record                            | Every copy                                   |
| Can the data disagree?  | No, there is one copy                 | Yes, until the fan-out completes             |
| A question nobody asked | A new query, usually with a new index | A scan, or a new copy that you must backfill |
| Storage                 | Each fact once                        | Each fact once per copy                      |

Start with each fact stored once. Copy one when it is read far more often than
it changes, and when you can afford its largest fan-out.

Before copying a fact by hand, ask who else could keep the copy:

- **An index** is a copy the database maintains, arranged for one kind of
  lookup. See [Database Indexing](./database-indexing.md).
- **A
  [materialized view](../data-and-storage/read-scaling.md#materialized-views-and-precomputed-aggregates)**
  is the stored result of a query. It is often much faster to read than the
  query is to run, and it is only as current as its last refresh[^pg-matview].
- **A cache** is a copy outside the database that can expire instead of being
  updated. See [Caching](./caching.md).

> [!TIP]
> "SQL or NoSQL?" is the wrong first question. List the access patterns. The
> model that makes the frequent ones cheap and the rare ones possible is the
> answer. When the questions are varied or not yet known, that is the relational
> one.

## Failure modes

- **Copies that disagree.** A fan-out stops half-way, or two writers race, and
  the store holds two values for one fact. A reader can get the wrong one
  without any error. Name one copy the
  [source of truth](../data-and-storage/polyglot-persistence.md#system-of-record-and-derived-data).
  Make the fan-out safe to run again. Where copies must change together, use a
  [transaction](./transactions.md).
- **Fan-out storms.** The average number of copies is small, but one value has
  thousands. Changing it turns a single write into a burst that competes with
  normal traffic. Check the largest fan-out before copying a field, and throttle
  the job that rewrites it.
- **Unbounded embedding.** A list embedded in its parent grows until it meets
  the store's record limit[^mongo-limits][^ddb-limits]. It slows every read and
  write of the parent on the way there.
- **The question nobody listed.** A store designed around its queries is
  expensive and slow outside them[^ddb-design]. A new question means a new table
  or index, and a
  [backfill](../data-and-storage/batch-processing.md#idempotent-jobs-and-backfills)
  of everything already stored.
- **Schema drift.** Where the store enforces no schema, each past version of the
  writer leaves its shape behind. A reader that handles only the newest one
  breaks on old data.
- **A migration that stops the system.** This can happen in three ways. A change
  rewrites a large table under an exclusive lock[^pg-alter]. New code ships
  before the field it needs exists. Someone reuses a retired field's number, and
  old records decode ambiguously[^protobuf].

## In practice

- **Dynamo**'s designers built it for services that need only primary-key
  access. Its values are opaque blobs, and no operation spans more than one
  item[^dynamo].
- **Bigtable** shows key design doing the modeling. Its web table stores each
  page under its hostname reversed, so pages from one domain sit in neighboring
  rows[^bigtable].
- **TAO**, Facebook's store for the social graph, shows that a model is not a
  storage engine. It serves a graph of typed objects and typed associations, and
  persists them in MySQL tables[^tao].
- **PostgreSQL** shows the models mixing. It stores JSON documents in a column
  of a relational table, in a binary form that supports indexing[^pg-json].

## Worked example

**The situation.** A marketplace keeps an order history. Customers buy from
independent shops. There are 50,000 customers, 1,000 shops, and 600,000 orders
of one to five lines each. The orders skew toward a few busy customers and a few
large shops. These are the givens of the exercise, not measurements of a real
system. Four access patterns matter:

| #   | Access pattern                                                       | Starts from | Rate       |
| --- | -------------------------------------------------------------------- | ----------- | ---------- |
| 1   | List a customer's 20 latest orders: date, total, shop name           | Customer id | 300 / s    |
| 2   | Show one order: its lines with product name and price, and shop name | Order id    | 150 / s    |
| 3   | Place an order                                                       | —           | 15 / s     |
| 4   | A shop changes its display name                                      | Shop id     | 20 per day |

The job: choose a shape that keeps the two reads cheap, and know what it costs.
Every count below is records touched, without index entries, from
`scripts/experiments/data-modeling.ts`.

**Step 1 — Name the entities and normalize.** Customer, shop, product, order,
order line: five tables, each fact stored once. Nine customers in ten have fewer
than 20 orders, so a list page holds 9.5 orders on average, from 8.8 different
shops: 18.3 records. An order page reads the order, its 3.0 lines on average, a
product for each line, and the shop: 8.0 records.

**Step 2 — Embed what the order owns.** Run the lines through the three
questions. The system reads them with the order, they are bounded at five, and
no other order shares them. So embed them. Put the product's name and unit price
into each line as a snapshot. The reason is that the order must keep showing
what was sold, and at what price, after the product changes. An order page falls
from 8.0 records to 2: the order and its shop. The list page does not improve at
all, because its cost was never the lines.

**Step 3 — Decide the shop name by the rates.** The shop name must be current,
so copying it into orders is real denormalization. The copy removes 8.8 lookups
from each list and 1 from each order page, about 2,780 lookups per second. It
adds one shop read to each order placed (15 per second) and a fan-out on each
rename. A shop has 600 orders on average, so 20 renames a day rewrite 12,000
orders, or 0.14 records per second. The copy removes about 184 lookups for every
record it adds. Copy the name.

| Records touched per request    | Normalized | Order aggregate | Aggregate + shop name |
| ------------------------------ | ---------- | --------------- | --------------------- |
| 1. List 20 latest orders       | 18.3       | 18.3            | 9.5                   |
| 2. Show one order              | 8.0        | 2.0             | 1.0                   |
| 3. Place an order              | 4.0        | 1.0             | 2.0                   |
| 4. Rename a shop               | 1.0        | 1.0             | 601.0                 |
| **Whole workload, per second** | **6,737**  | **5,791**       | **3,024**             |

The last row weights each pattern by its rate, using the unrounded means.
Placing an order also reads each product for its price. That cost is the same in
every shape, so the table leaves it out.

```figure
name: copy-break-even
alt:
  Two bars compare one day of work. One shows the shop lookups that a copied
  shop name removes from reads. The other shows the records the copy adds to
  writes. Two sliders set how many times a day a shop is renamed and how many
  orders one rename rewrites. A sentence states which shape does less work, and
  the rename rate at which that flips.
saved: 2782
overhead: 15
writes: 20
copies: 600
largest: 57022
guide:
  - "**The top bar** is what the reference shape pays: the shop lookups the
    copy would remove in a day. It does not move, because the exercise fixes
    the read rates."
  - "**The bottom bar** is what the copy pays: one rewritten order per copy per
    rename, plus one shop read for every order placed."
  - "**The longer bar** is drawn at full width and the other in proportion. When
    one side is hundreds of times smaller its bar is a sliver. The numbers on
    the right are exact."
  - "**The sliders** set how often a shop is renamed, which is a change to the
    source. They also set how many orders one rename rewrites, which are its
    copies."
  - "**The sentence above the bars** gives the verdict, and the rate of change
    at which it would flip."
  - "Set the copies to 57,022, the largest shop. Then raise the changes per day
    until the verdict flips."
```

_Figure: At the exercise's rates the copy is not a close call. Shops would have
to rename hundreds of thousands of times a day before it stopped paying._

**Step 4 — Check the failure: the largest shop.** The mean shop has 600 orders,
the median 212, and the largest 57,022. Renaming that shop is 57,022 writes. As
one burst it competes with every reader. Throttled to 500 writes per second
(another given), it takes 1.9 minutes, and for that long some orders show the
old name. For a display name that is acceptable. So the shop row is the source
of truth, and you write it first. A background job then finds the copies through
an index on shop id and rewrites them. The job is throttled and safe to run
again. A field that must never be wrong, such as the account that receives a
shop's payments, would be referenced, not copied.

**Step 5 — Plan the change itself.** The 600,000 existing orders have no
`shop_name`.

- Expand: new orders write it, and readers fall back to a shop lookup when it is
  missing.
- Migrate: backfill the old orders. 600,000 records at 500 per second is 20
  minutes.
- Contract: remove the fallback.

**Step 6 — Name what the model did not solve.**

- A product is recalled, and support asks for every order that contains it. No
  key leads from a product to an order aggregate. So you must read all 600,000
  orders, or keep a second structure keyed by product, which you must backfill
  and keep current. In the normalized shape this was one
  [index](./database-indexing.md) on the order lines.
- The rename and its fan-out are not one atomic change. Making them one is a
  [transaction](./transactions.md) question. And the largest shop's orders may
  outgrow one machine, which is [Sharding](./sharding.md).

**The result.** Store orders as aggregates, with lines embedded, product details
snapshotted, and the shop name copied. This cuts the workload from 6,737 records
touched per second to 3,024. The price is a background fan-out that reaches
57,022 writes for one rename.

## In an interview

**Bring it up when** the requirements and the API are on the board and the
design stores nothing yet. Name the entities and the access patterns before
naming a database.

**Say it in one breath:** "The entities are customers, shops, and orders with
their lines. The hot read is a customer's recent orders, so I'll key orders by
customer and time. I'll embed the lines because the order owns them and they're
bounded. I'll reference the shop by id with its name copied in."

**Then name the cost you are accepting.** When the copied name changes, it fans
out to every order of that shop. So the rename runs in the background, and some
orders show the old name for a short while.

**Expect these follow-ups:**

- Why not normalize everything and join?
- The fan-out dies half-way. What does a reader see, and how does it heal?
- A new query arrives that none of your keys serves. What do you do?
- That embedded list — what bounds it?
- How do you rename a field without downtime?
- SQL or NoSQL? (Answer with the access patterns, not with a product.)

## Self-check

<details>
<summary>A field is copied into 50 records on average. By this entry's count, how rare must changes to it be for the copy to pay, and what else should you check?</summary>

Rarer than one operation in 51, about 2%. The copy saves one record per read and
costs 50 extra records per change, so it breaks even when changes are
`1/(k + 1)` of the operations. Then check the largest fan-out, not the mean. One
value with tens of thousands of copies turns a single change into a burst of
writes.

</details>

<details>
<summary>An order line stores the unit price, although the product already has a price. Is that denormalization?</summary>

No. It is a snapshot. The price at the time of the order is a different fact
from the product's price today. It must not change when the product does. You
write it once and never update it, so it has no fan-out and cannot go stale.

</details>

<details>
<summary>Comments on a post: embed them in the post, or reference them?</summary>

Reference them. You read comments with the post, but they are not bounded. A
popular post collects them without limit, so an embedded list would grow toward
the record size limit. It would also make every read and write of the post
heavier on the way. Store each comment separately with the post's key. A small
bounded copy, such as a comment count or the latest few, can still live in the
post.

</details>

<details>
<summary>Why can a relational design begin without knowing the queries, while a key-value or wide-column design cannot?</summary>

A relational database joins tables at read time, so you can write any question
over the stored facts later. A store without joins can only start from a key. So
a question is cheap only if you designed a key that leads to it. Anything else
is a scan, or a new copy of the data keyed for that question.

</details>

<details>
<summary>You must rename a field while the service stays up. In what order do the changes go out, and why not rename it in one step?</summary>

Go in this order:

- Add the new field and write both.
- Backfill old records.
- Switch readers to the new field.
- Stop writing the old field.
- Remove it.

A one-step rename breaks during the deploy, because old code is still running
and still reads and writes the old name.

</details>

## Related

- [Database Indexing](./database-indexing.md) — how a database serves the
  lookups counted here, and the copy it keeps for you.
- [Transactions](./transactions.md) — making a change that spans records
  all-or-nothing, which a fan-out is not.
- [Sharding](./sharding.md) — the key chosen for the access patterns also
  decides how the data splits across machines.
- [Caching](./caching.md) — the other place to keep a copy: one that can expire
  instead of being updated.
- [API Design](./api-design.md) — the same compatibility rules, applied to the
  shapes that cross the network.
- [Polyglot Persistence](../data-and-storage/polyglot-persistence.md) — giving
  each access pattern a store of its own, and keeping the copies in sync.
- [CQRS and Event Sourcing](../data-and-storage/cqrs-and-event-sourcing.md) — a
  write model and read models shaped separately, each for its own side.
- [The N+1 Problem](../data-and-storage/n-plus-one.md) — what a normalized read
  costs when the code fetches each referenced row on its own.
- [Zero-Downtime Migration](../interview-problems/zero-downtime-migration.md) —
  changing the schema or the database underneath a service that keeps running.

## Sources

[^codd]:
    Codd. "A Relational Model of Data for Large Shared Data Banks."
    Communications of the ACM 13(6), 1970.
    <https://doi.org/10.1145/362384.362685>

[^chen]:
    Chen. "The Entity-Relationship Model — Toward a Unified View of Data." ACM
    Transactions on Database Systems 1(1), 1976.
    <https://doi.org/10.1145/320434.320440>

[^kent]:
    Kent. "A Simple Guide to Five Normal Forms in Relational Database Theory."
    Communications of the ACM 26(2), 1983.
    <https://www.bkent.net/Doc/simple5.htm>

[^dynamo]:
    DeCandia et al. "Dynamo: Amazon's Highly Available Key-value Store."
    SOSP 2007.
    <https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf>

[^bigtable]:
    Chang et al. "Bigtable: A Distributed Storage System for Structured Data."
    OSDI 2006.
    <https://research.google/pubs/bigtable-a-distributed-storage-system-for-structured-data/>

[^tao]:
    Bronson et al. "TAO: Facebook's Distributed Data Store for the Social
    Graph." USENIX ATC 2013.
    <https://www.usenix.org/conference/atc13/technical-sessions/presentation/bronson>

[^aggregate]:
    Fowler. "Aggregate Oriented Database." martinfowler.com, 2012.
    <https://martinfowler.com/bliki/AggregateOrientedDatabase.html>

[^parallel]:
    Sato. "Parallel Change." martinfowler.com, 2014.
    <https://martinfowler.com/bliki/ParallelChange.html>

[^cassandra]:
    Apache Cassandra. "Data Modeling: Introduction." Apache Cassandra
    documentation.
    <https://cassandra.apache.org/doc/latest/cassandra/developing/data-modeling/intro.html>

[^ddb-design]:
    Amazon Web Services. "NoSQL design for DynamoDB." Amazon DynamoDB Developer
    Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/bp-general-nosql-design.html>

[^ddb-limits]:
    Amazon Web Services. "Constraints in Amazon DynamoDB." Amazon DynamoDB
    Developer Guide.
    <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Constraints.html>

[^mongo-model]:
    MongoDB. "Data Modeling in MongoDB." MongoDB Manual.
    <https://www.mongodb.com/docs/manual/data-modeling/>

[^mongo-practices]:
    MongoDB. "Best Practices for Data Modeling in MongoDB." MongoDB Manual.
    <https://www.mongodb.com/docs/manual/data-modeling/best-practices/>

[^mongo-limits]:
    MongoDB. "MongoDB Limits and Thresholds." MongoDB Manual.
    <https://www.mongodb.com/docs/manual/reference/limits/>

[^neo4j]:
    Neo4j. "Graph database concepts." Neo4j Getting Started guide.
    <https://neo4j.com/docs/getting-started/appendix/graphdb-concepts/>

[^pg-constraints]:
    PostgreSQL Global Development Group. "Constraints." PostgreSQL 18
    Documentation, section 5.5.
    <https://www.postgresql.org/docs/18/ddl-constraints.html>

[^pg-alter]:
    PostgreSQL Global Development Group. "ALTER TABLE." PostgreSQL 18
    Documentation, SQL commands.
    <https://www.postgresql.org/docs/18/sql-altertable.html>

[^pg-json]:
    PostgreSQL Global Development Group. "JSON Types." PostgreSQL 18
    Documentation, section 8.14.
    <https://www.postgresql.org/docs/18/datatype-json.html>

[^pg-matview]:
    PostgreSQL Global Development Group. "Materialized Views." PostgreSQL 18
    Documentation, section 39.3.
    <https://www.postgresql.org/docs/18/rules-materializedviews.html>

[^protobuf]:
    Google. "Language Guide (proto 3)", section "Updating A Message Type."
    Protocol Buffers documentation.
    <https://protobuf.dev/programming-guides/proto3/>
