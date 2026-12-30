---
title: Audit log and change capture
summary:
  How to record who changed a row and on whose behalf, show any row as it was,
  and feed the changes to other systems without filling the disk.
type: role
status: reviewed
tags: [postgresql, audit-log, change-data-capture, triggers]
last-verified: 2026-12-30
chapter: 18
terms:
  audit log: "#how-it-works"
  change data capture: "#how-it-works"
  actor: "#how-it-works"
  pgaudit: "#3-pgaudit-for-reads-wal2json-for-feeds"
  wal2json: "#3-pgaudit-for-reads-wal2json-for-feeds"
  replica identity: "#3-pgaudit-for-reads-wal2json-for-feeds"
  publication: "#3-pgaudit-for-reads-wal2json-for-feeds"
---

# Audit log and change capture

## TL;DR

- The database always knows what changed. It learns who asked for it only if the
  application says so, inside the same transaction.
- For the tables people argue about, let a trigger write the log. The change and
  its entry commit together or not at all.
- Keep the row as it was before each change. That is enough to show any row at
  any moment since the log began.
- Give the log to a role that nobody signs in as. A superuser can still edit it,
  so if that matters, keep a copy on a server of somebody else's.
- Feed other systems from the write-ahead log. Postgres remembers each reader's
  place in a replication slot. If the reader stays away, the log piles up until
  the disk is full, unless you set a limit.

## The problem

It's ten past two on Thursday, and Selma isn't shouting. Ruben, who runs
customer support, would prefer it if she did. She owns Quiet Table 1644, and her
kitchen ran out of doner before lunch was over. Since noon the platform has been
selling her doner plate for 1.20. It costs 12.00.

Ruben corrects the price while she's still on the line. Then she asks who
changed it, and he says he'll call her back.

He takes the question to Ines, who opens the row. It says 12.00, as if nothing
had ever happened. She does have the price history from
[chapter 3](./writing-data-and-schemas.md), so she can say that the price became
1.20 at 12:00:07.

That doesn't narrow it down much. The restaurant's own tablet can change a
price, and so can Ruben's support tool, the job that loads price lists, and any
engineer with `psql`. All of them sign in to the database as `delivery`. As far
as Postgres can tell, they are one very busy person.

A common answer is a change capture pipeline. Debezium reads the database's
write-ahead log and publishes every change to Kafka,[^debezium] and a consumer
files the changes somewhere for good. It's a fine tool, and at the end of this
chapter we'll say when to get it. On this Thursday it would have told Ines that
the price became 1.20 at 12:00:07.

```mermaid
flowchart LR
  accTitle: Recording changes before and after this chapter
  accDescr: Before, the services write to Postgres, and Debezium and Kafka carry the changes to an archive. After, the services name the actor in the transaction, and a trigger writes the audit log next to the data. Other systems read a feed.
  subgraph Before
    A1[Services] --> P1[(Postgres)]
    P1 --> D1[Debezium and Kafka]
    D1 --> H1[(Archive)]
  end
  subgraph After
    A2[Services] -->|change and actor| P2[(Menu and audit log)]
    P2 -->|feed| O2[Other systems]
  end
```

_Figure: The name has to travel with the change, because nobody downstream can
add it later._

## Requirements

- Every change to a menu, a restaurant, or a user account has an entry, whoever
  made it and with whatever tool. A change that rolled back has none.
- The entry names a person where there is one. "The import job" is no answer if
  somebody uploaded the file.
- The services can add to the log and can't alter it.
- We can show any of these rows as it was at a given moment.
- Other systems can follow the changes without a query against our tables, and
  they don't miss one because they were restarted.
- What we must forget, we can forget.

We assume a few hundred such changes on a busy day. Orders and payments change
far more often, and they only need the feed.

## How it works

An _audit log_ is a record of who changed what, kept for somebody who will ask
later. _Change data capture_ is the practice of reading a database's changes as
a stream, so that another system can follow along. They look alike, since both
are a list of changes, and teams often buy one and expect the other. To tell
which one you need, ask who will read it. Ines has a question about one price on
one Thursday, so she needs an audit log. A search service that has to show the
new price needs change capture, and it doesn't care whose idea the price was.

What changed is something Postgres can't help knowing. A trigger is handed the
old row and the new one. The write-ahead log has the change too, or a crash
would lose it. Pat Helland once described a database as a cache of the latest
values in its log.[^helland] The history is already being written. You only have
to keep it.

Who asked for the change is different. That lives in a session cookie, a token,
or the payload of a job, and it stops at the application. What reaches Postgres
is an `UPDATE` on a connection from a pool. So the application has to pass the
name on, and it has to do it in the transaction that makes the change. We'll
call that name the _actor_.

```mermaid
sequenceDiagram
  accTitle: How a name reaches the audit log
  accDescr: The application begins a transaction, sets the actor for that transaction, and updates the price. The trigger reads the actor and writes an entry. After the commit, a feed reader sees both rows.
  participant A as Application
  participant T as Transaction
  participant L as audit_log
  participant F as Feed reader
  A->>T: BEGIN, actor is staff:selma
  A->>T: UPDATE menu_items
  T->>L: trigger adds an entry
  A->>T: COMMIT
  Note over A,T: the actor is forgotten
  T-->>F: both changes, from the log
```

_Figure: The actor exists only until the commit. Whatever hasn't been written
down by then is gone._

There are three places from which to watch a change, and each of them is blind
to something. The one in the middle, logical decoding, turns the write-ahead log
back into rows:

|                           | A trigger          | Logical decoding          | A log of statements  |
| ------------------------- | ------------------ | ------------------------- | -------------------- |
| Old and new values        | both               | new, and old if you pay   | only the SQL text    |
| Who asked                 | if the app says so | if the app writes it down | the database role    |
| Reads                     | no                 | no                        | yes                  |
| Work that was rolled back | no                 | no                        | yes                  |
| Can stop the change       | yes                | no                        | no                   |
| Its work is done          | inside the write   | after the commit          | inside the statement |

The row about stopping the change cuts both ways. A trigger runs in the
transaction of the statement that fired it, so if the trigger fails, the change
is undone as well.[^trigger] That's how we can promise that no change goes
unrecorded. It also means that a bug in the audit log can close the restaurant.

## Three solutions

### 1. One trigger, one table

The smallest audit log that's any use is one table and one short function.
`to_jsonb` turns a row of any table into a document, so the same function serves
them all:

```sql
CREATE TABLE audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  changed_at timestamptz NOT NULL DEFAULT now(),
  table_name text NOT NULL,
  op         text NOT NULL,
  old_row    jsonb,
  new_row    jsonb
);

CREATE FUNCTION audit_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO audit_log (table_name, op, old_row, new_row)
  VALUES (TG_TABLE_NAME, TG_OP, to_jsonb(OLD), to_jsonb(NEW));
  RETURN NULL;
END;
$$;

CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON menu_items
  FOR EACH ROW EXECUTE FUNCTION audit_row();
```

Play Thursday again. The price goes wrong, and Ruben puts it right:

```sql
UPDATE menu_items SET price = 1.20 WHERE id = 32872;
UPDATE menu_items SET price = 12.00 WHERE id = 32872;

SELECT id, op, old_row ->> 'price' AS was, new_row ->> 'price' AS became
FROM audit_log
WHERE table_name = 'menu_items' AND new_row ->> 'id' = '32872'
ORDER BY id;
```

```text
 id |   op   |  was  | became
----+--------+-------+--------
  1 | UPDATE | 12.00 | 1.20
  2 | UPDATE | 1.20  | 12.00
(2 rows)
```

For a small internal tool, this may be all you ever need. You'll know that
something happened, when, and what to put back.

Selma's question is still open, though. We could add a column for the database
role, and it would say `delivery` in every row. There are quieter flaws, too.
Anyone who can write to the menu can also delete from its log. And tonight's
import writes all twenty prices of a restaurant whether they changed or not:

```sql
UPDATE menu_items SET price = price WHERE restaurant_id = 1644;
SELECT count(*) FROM audit_log;
```

```text
 count
-------
    22
```

After a month of that, the two entries that matter are in there somewhere.

### 2. A history with names in it

Now the one to run in production. Load
[`audit/schema.sql`](./code/audit/schema.sql), which replaces what we just made:

```sh
docker compose exec db psql -U delivery -q -f /code/audit/schema.sql
```

```sql
CREATE TABLE audit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY,
  changed_at timestamptz NOT NULL,
  actor      text,
  request_id text,
  db_user    text NOT NULL,
  op         text NOT NULL CHECK (op IN ('INSERT', 'UPDATE', 'DELETE')),
  table_name text NOT NULL,
  row_id     bigint NOT NULL,
  old_row    jsonb,
  new_values jsonb,
  PRIMARY KEY (changed_at, id)
) PARTITION BY RANGE (changed_at);

CREATE INDEX audit_log_row_idx ON audit_log (table_name, row_id, changed_at);
```

There is a partition for each month, because sooner or later you'll want to
throw a month away. [Chapter 16](./time-series.md) has more on that.

#### Say it once per transaction

Postgres accepts a setting under any name that has a dot in it, even one it has
never heard of.[^custom] That gives us a place to put the actor. `SET LOCAL`
takes no query parameters, so from code we use its function form, where the last
argument means "for this transaction only":[^set-config]

```sql
BEGIN;
SELECT set_config('app.actor', 'staff:selma', true),
       set_config('app.request_id', 'price-list-4471', true);
UPDATE menu_items SET price = 1.20 WHERE id = 32872;
COMMIT;

SELECT clock_timestamp() AS lunch
\gset
```

The last statement keeps the time in a `psql` variable. We'll want it soon.

That `true` matters more than it looks. A plain `SET` lasts as long as the
session,[^set] and with a pool, the session outlives the request by hours. The
next request on that connection would then change prices in Selma's name. In a
log whose only job is to name the right person, that's worse than no name.

In Go, nobody should have to remember any of this. The middleware that checks
the session puts the actor in the context, and
[`audit.InTx`](./code/audit/audit.go) wraps the `pg.InTx` you know:

```go
func InTx(ctx context.Context, pool *pgxpool.Pool, opts pgx.TxOptions,
	fn func(pgx.Tx) error) error {
	a, _ := ctx.Value(actorKey{}).(Actor)
	if a.Name == "" {
		return ErrNoActor
	}
	return pg.InTx(ctx, pool, opts, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `
			SELECT set_config('app.actor', $1, true),
			       set_config('app.request_id', $2, true)`, a.Name, a.RequestID)
		if err != nil {
			return fmt.Errorf("set actor: %w", err)
		}
		return fn(tx)
	})
}
```

A handler that forgot to say who it works for gets an error on the developer's
laptop. The small command [`set-price`](./code/cmd/set-price/main.go) shows both
sides of it:

```text
$ go run ./cmd/set-price 32872 12.00
2026/12/28 18:23:53 audit: no actor in context
exit status 1

$ go run ./cmd/set-price -actor support:ruben 32872 12.00
```

The trigger is less strict than the Go code, on purpose. If the setting is
missing, it writes the entry with an empty actor and lets the change through.
One day somebody will repair a price by hand in the middle of the night, and the
audit log shouldn't be what stops them. You can count the empty ones afterwards.

Now Ines can answer the phone:

```sql
SELECT to_char(changed_at, 'HH24:MI:SS') AS at, actor, request_id,
       old_row ->> 'price' AS was, new_values ->> 'price' AS became
FROM audit_log
WHERE table_name = 'menu_items' AND row_id = 32872
ORDER BY changed_at;
```

```text
    at    |     actor     |         request_id         |  was  | became
----------+---------------+----------------------------+-------+--------
 14:53:52 | staff:selma   | price-list-4471            | 12.00 | 1.20
 14:53:53 | support:ruben | HUGRJXJ5GD5JIL4RWPY5I6WI56 | 1.20  | 12.00
(2 rows)
```

The times are from our run, but the names are the point. It was Selma. Price
list 4471 is the spreadsheet she uploaded at half past eleven, and it says 1.20,
because that's what she typed. Ruben is going to need a careful sentence for
this.

Look at what the log would have said if we had named the program: a job called
`price-import` changed the price. That's true, and it would have sent Ines
through the import code for an afternoon. When a job works for a person, put the
person in its payload and act in their name.

#### Keep the old row

The first version stored each row twice, before and after. Half of that is
waste, since the row after one change is the row before the next one. So we
store the old row whole, and of the new one only the values that differ. This is
the middle of the trigger function:

```sql
INSERT INTO audit_log (changed_at, actor, request_id, db_user, op,
                       table_name, row_id, old_row, new_values)
VALUES (
  clock_timestamp(),
  nullif(current_setting('app.actor', true), ''),
  nullif(current_setting('app.request_id', true), ''),
  session_user,
  TG_OP,
  TG_TABLE_NAME,
  (coalesce(after, before) ->> 'id')::bigint,
  before,
  CASE TG_OP
    WHEN 'INSERT' THEN after
    WHEN 'UPDATE' THEN (
      SELECT coalesce(jsonb_object_agg(n.key, n.value), '{}')
      FROM jsonb_each(after) AS n
      WHERE n.value IS DISTINCT FROM before -> n.key)
  END
);
```

Two lines need a word. Once a session has used a custom setting, it comes back
as an empty string and never again as a null. `nullif` treats both alike. And
the time is `clock_timestamp()`, for the reason we met in
[chapter 3](./writing-data-and-schemas.md). With `now()`, a transaction that had
to wait for the row would log itself before the change it waited for.

The old row can tell you more than you'd expect. To see a dish as it was at one
o'clock, find the first entry _after_ one o'clock. Its old row is what stood
there until then. If there's no such entry, nothing has changed since, and the
answer is in the table itself.

```text The price of the doner plate over a day, cut by two log entries
          entry 1                entry 2             menu_items
       old_row 12.00          old_row 1.20           price 12.00
             │                      │                     │
 ────────────┼──────────────────────┼─────────────────────┤
    12.00    │         1.20         │        12.00        │
          12:00:07               14:12:30               19:00
```

_Figure: Each entry closes the stretch before it, and the row itself is the last
stretch._

For one o'clock, the first entry to the right is entry 2, and its old row says
1.20. For three o'clock there is none, so `menu_items` answers with 12.00.

This also means we never had to copy 40,000 dishes into the log on the first
day. `row_as_of` in the schema file does the lookup for any table with an `id`,
and `jsonb_populate_record` turns the document back into a row:

```sql
SELECT p.name, p.price
FROM jsonb_populate_record(
  NULL::menu_items, row_as_of('menu_items', 32872, :'lunch')) AS p;
```

```text
    name     | price
-------------+-------
 Doner plate |  1.20
(1 row)
```

A row that didn't exist yet comes back as null. The function has two limits you
should know. It goes by the moment a row was written, and in a long transaction
that's well before anyone else could see it. If an import writes 1.20 at 12:00
and commits at 12:05, the function says 1.20 for 12:03. A customer who looked at
12:03 saw 12.00. And if you ask about a time before the log began, or before the
oldest month you still keep, it returns the oldest thing it knows. It doesn't
tell you that it's guessing.

#### Give the log to nobody

The table belongs to a role called `audit_owner`, which can't sign in. So does
each of its partitions, and that didn't happen by itself. Postgres gives a new
partition to whoever creates it, and the owner of a month can rewrite that
month. `add_audit_partition` therefore hands it over at once. The job that adds
and drops months needs the rights of `audit_owner`, and nothing else does.

The trigger function has the same owner and is marked `SECURITY DEFINER`, so it
writes with the owner's rights whoever fired it. A service then needs no rights
on the log at all. It does have to stop signing in as `delivery`, which is a
superuser here and may do anything. Create a role for it and sign in.
[Chapter 19](./auth-and-multi-tenancy.md) does this properly for the whole
platform:

```sql
CREATE ROLE menu_service LOGIN;
ALTER ROLE menu_service SET search_path = delivery;
GRANT USAGE ON SCHEMA delivery TO menu_service;
GRANT SELECT, UPDATE ON menu_items TO menu_service;
```

```sh
docker compose exec db psql -U menu_service -d delivery
```

```sql
UPDATE menu_items SET price = 12.50 WHERE id = 32872;
DELETE FROM audit_log;
ALTER TABLE menu_items DISABLE TRIGGER audit_row;
```

```text
UPDATE 1
ERROR:  permission denied for table audit_log
ERROR:  must be owner of table menu_items
```

The price changed and the entry is there, with `menu_service` in the `db_user`
column. That column and `actor` deserve different amounts of trust. Where the
server asks for a password, Postgres has checked the first one for every
connection. (Our container asks for none when `psql` runs inside it.) The second
is what the application told us, and an attacker who can run SQL as
`menu_service` can claim to be Selma. Keep both, and when they disagree, believe
the first.

A function that runs with its owner's rights is worth a second look before you
copy it. Ours has a fixed `search_path` that ends in `pg_temp`, so that nobody
can slip in a table of the same name.[^definer] And we took the right to execute
it away from everyone else. Otherwise a role that may create tables could make
its own `menu_items`, attach our trigger, and write whatever entries it liked.

None of this stops a superuser, who can switch off the trigger, edit the log,
and switch it on again. No table can defend itself against the person who runs
the server. If your auditors worry about that person, keep a copy of the log on
a machine they can't reach. The feed in solution 3 is a way to get it there.

#### Leave people out of it

An audit log is very good at remembering, and some of what it remembers is Bram.
In the European Union, a person can ask you to erase their data under certain
conditions. Even if nobody asks, you may keep data that identifies people only
for as long as its purpose needs.[^gdpr] The same law has exceptions, for legal
obligations and legal claims among others. Which of them cover your log is a
question for a lawyer. Make it an easy one, by logging less.

The arguments of our trigger are columns that stay out of the log:

```sql
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION audit_row('email', 'full_name');
```

The arguments name what to hide, so a new `phone` column would be logged in full
until somebody remembers this trigger. One of the tests in
[`audit_test.go`](./code/audit/audit_test.go) does the remembering. It fails
when the log starts to keep a column of `users` that nobody has decided about.

So when customer 4711 asks to be forgotten, the log doesn't undo it. The new
address has the `id` in it, because no two users may share one:

```sql
UPDATE users
SET email = 'deleted-' || id || '@example.invalid',
    full_name = 'Deleted user'
WHERE id = 4711;

SELECT op, old_row, new_values FROM audit_log
WHERE table_name = 'users' AND row_id = 4711;
```

```text
   op   |                         old_row                         | new_values
--------+---------------------------------------------------------+------------
 UPDATE | {"id": 4711, "created_at": "2025-02-26T06:59:37+00:00"} | {}
(1 row)
```

The empty `new_values` says that something changed in a column we don't keep.
The `id` is still there, though, and so are actors like `user:4711`. A number
that can lead you to a person is personal data too.[^gdpr] So decide how long
you need the log, write that down, and drop the months that are older.

Dropping a month is quick, but it needs an exclusive lock on the whole
log,[^partition] and every change to a menu waits for it. Set a `lock_timeout`
and do it when nobody's cooking. If you ever have to erase a single entry,
remember that it has copies: in the archive, in the feeds, and in the backups.

#### What it costs

Nobody notices this trigger when they change one price. In a session that had
just started, it took about a millisecond for one row. Bulk work is another
matter. [`cost.sql`](./code/audit/cost.sql) raises all 40,000 prices three times
each way, on a copy of the menu:

```sh
docker compose exec db psql -U delivery -q -f /code/audit/cost.sql
```

```text
  variant   | wal_bytes_per_change | microseconds_per_change
------------+----------------------+-------------------------
 no trigger |                  267 |                     1.5
 one log    |                  740 |                     6.6
 history    |                  743 |                    17.1
(3 rows)
```

`one log` is the trigger from solution 1. The bytes hardly move between runs, so
trust that column. An audited change writes nearly three times as much to the
write-ahead log as a plain one. The times are from Postgres 18.7 in a container
with one CPU, on an Apple M4 Pro. There the history made a bulk update about
eleven times as slow.

For a few hundred changes a day, that's nothing. For the nightly import it's a
reason to stop rewriting prices that are the same. Our trigger compares the two
rows and skips those, but a `WHERE price IS DISTINCT FROM` in the import saves
the write too.

### 3. pgaudit for reads, wal2json for feeds

There's a question that no trigger can answer, because there's no such thing as
a trigger on `SELECT`. Who looked up Bram's e-mail address? The extension
[pgaudit](https://github.com/pgaudit/pgaudit) answers it by writing statements
to the server's log. And there are systems outside, such as the search service
of a partner, that want every price change and don't care who made it. For them
there's [wal2json](https://github.com/eulerto/wal2json), a plugin that turns the
write-ahead log into JSON.

Both are in the image we use for extensions. A feed also needs more in the
write-ahead log than the default, and that takes a restart.[^wal-level] Changing
the image is one, so do it on the way:

```sql
ALTER SYSTEM SET wal_level = logical;
```

```sh
export PRELOAD=pg_stat_statements,pgaudit
docker compose -f compose.yaml -f compose.extensions.yaml up -d --build --wait
```

> [!NOTE]
> PG 19: with `wal_level = replica`, logical decoding is switched on when it is
> needed, without a restart.[^pg19]

#### Who looked

pgaudit can log everything a role does, but the volume may be enormous, and its
authors say so.[^pgaudit] It's better to name what's sensitive. You do that with
a role that nobody uses. Whatever `auditor` has been granted is watched:

```sql
CREATE EXTENSION pgaudit;
CREATE ROLE auditor NOLOGIN;
GRANT SELECT (email) ON users TO auditor;
ALTER SYSTEM SET pgaudit.role = 'auditor';
ALTER SYSTEM SET log_line_prefix = '%m %u ';
SELECT pg_reload_conf();

GRANT SELECT (id, email) ON users TO menu_service;
```

Then, as `menu_service`:

```sql
SELECT id FROM users WHERE id = 14571;
SELECT email FROM users WHERE id = 14571;
```

```sh
docker compose logs db --no-log-prefix | grep AUDIT
```

```text
2026-12-28 14:54:04.339 UTC menu_service LOG:  AUDIT: OBJECT,1,1,READ,SELECT,
  TABLE,delivery.users,SELECT email FROM users WHERE id = 14571,<not logged>
```

Only the second query touched the column we watch, and only it was logged. The
last field would hold the query parameters, if we had asked for them.

There's a way around it, and you can take it by accident.
`SELECT to_jsonb(u) FROM users AS u` returns every address and never names the
column, so pgaudit logs nothing. That's why `menu_service` got two columns and
not the table. Reading a whole row takes the right to every column in it, so for
the service that query fails. A role that may read all of `users` still gets
through unseen.

Know what you're getting. The entry goes to the server's log and isn't part of
the transaction. A crash can lose it, and work that was rolled back is logged
all the same. The README also warns that superusers can't be audited
reliably.[^pgaudit] And the text of a statement holds whatever somebody typed
into it, e-mail addresses included.

#### A feed of changes

[Chapter 8](./event-bus.md) explained logical decoding and the replication slot,
so here we only put them to work. First, wal2json has to be allowed:

```sql
ALTER SYSTEM SET output_plugin_libraries = pgoutput, test_decoding, wal2json;
SELECT pg_reload_conf();
```

An older tutorial won't mention this. Since release 18.6, and the minor releases
that came out with it, Postgres loads only the decoding plugins on this
list.[^plugins] In `ALTER SYSTEM`, put no quotes around the list, or you'll have
allowed one plugin with a very long name. In `postgresql.conf` it's the other
way round, and the list needs them.

Now create a slot, change a price, and look at what wal2json makes of it. This
time the transaction also writes a message into the log, which costs one line
and answers Selma's question for feeds:

```sql
SELECT slot_name
FROM pg_create_logical_replication_slot('price_feed', 'wal2json');

BEGIN;
SELECT pg_logical_emit_message(true, 'actor', 'staff:selma') \g /dev/null
UPDATE menu_items SET price = 13.00 WHERE id = 32872;
COMMIT;

SELECT data
FROM pg_logical_slot_peek_changes('price_feed', NULL, NULL,
  'format-version', '2', 'include-types', 'false',
  'add-tables', 'delivery.menu_items');
```

```text
{"action":"B"}
{"action":"M","transactional":true,"prefix":"actor","content":"staff:selma"}
{"action":"U","schema":"delivery","table":"menu_items","columns":[
  {"name":"id","value":32872}, ... {"name":"price","value":13.00}],
  "identity":[{"name":"id","value":32872}]}
{"action":"C"}
```

The third line has the new price and no old one. What the log says about the row
that was replaced is the table's _replica identity_, and by default that's only
the primary key. `ALTER TABLE menu_items REPLICA IDENTITY FULL` makes it the
whole old row,[^identity] and every update then writes more log. Leave it alone
unless a reader needs the old values. We have them in `audit_log`.

A long text can be missing too. If Postgres stores it outside the row and the
update didn't touch it, the line leaves it out without a word. A reader should
change the columns it gets and keep the others.

The second line is the message. It's part of the transaction,[^emit] so it shows
up in front of the changes it belongs to and disappears if they roll back. A
table with too many writes for a trigger can get its names this way. But a
message belongs to no table, so every feed gets all of them unless it filters by
prefix. A partner has no business knowing which of our people were at work. The
reader below hides `actor` unless you tell it otherwise.

A reader has to do three things in the right order: read a batch, hand it on,
and only then move the slot. [`feed.go`](./code/audit/feed.go) does that with
two function calls and no replication protocol. This is its core:

```go
	if len(changes) > 0 {
		if err := f.Handle(ctx, changes); err != nil {
			return 0, err
		}
		upto = changes[len(changes)-1].LSN // the end of the last transaction
	}
	_, err = f.Pool.Exec(ctx,
		"SELECT pg_replication_slot_advance($1, $2::text::pg_lsn)", f.Slot, upto)
```

If the reader dies between the two steps, the batch comes again. It can also
come again after a crash of Postgres, which saves a slot's position only at
checkpoints.[^slot] So the receiver has to recognize a transaction it already
has. Every line carries a position, its `lsn`:

```text
$ go run ./cmd/change-feed
...
{"lsn":"0/B1AA84B8","data":{"action":"B"}}
{"lsn":"0/B1AA84B8","data":{"action":"U","schema":"delivery", ...
{"lsn":"0/B1AA8760","data":{"action":"C"}}
```

Go by the commit, the line with `"C"`. The receiver remembers the position of
the last commit it stored, and skips a transaction whose commit isn't later than
that. Here it remembers `0/B1AA8760`. If this transaction comes again, it ends
in the same commit, and the receiver skips all three lines.

Don't compare single lines. The first line of a transaction can have the same
position as the commit before it. The next price change may begin at
`0/B1AA8760` too, and you'd throw away a change you never saw. Compare as
`pg_lsn` or as numbers, because as text `1/9F000` comes after `1/1000000`.

If you have a standby, as in [chapter 21](./from-one-instance-to-many.md), it
doesn't know your slot by itself. The slot has to be created with `failover`,
and the standby has to synchronize slots.[^slot] Otherwise the reader loses its
place on the day the standby takes over.

Now look at `upto` when there were no changes. It's the end of the log as it was
before we read, and we move the slot there even though we have nothing to show.
Suppose we didn't. The menu doesn't change for a day, and the feed is idle and
healthy. Behind it, the slot keeps every byte that orders and couriers have
written since. Debezium has a heartbeat setting for the same
situation.[^debezium]

wal2json is told what to send by whoever reads. Debezium and Postgres's own
replication can use `pgoutput`, which takes a _publication_, a list of tables
that's kept on the server. The schema file has one ready:

```sql
CREATE PUBLICATION delivery_changes
  FOR TABLE menu_items, restaurants, orders, payments,
            users (id, created_at), audit_log
  WITH (publish_via_partition_root = true);
```

The column list keeps names and addresses at home. If a value never leaves the
database, you don't have to ask anyone to delete it.

The copy of the audit log on that second server is a feed as well, with one
catch. A publication sends deletes along with everything else, so somebody who
empties the log here would empty the copy too. Give the archive a publication of
its own, with `publish = 'insert'`. It then hears about every new entry and
never about a missing one. You'll build it in exercise 8.

## Comparison

|                             | One log            | A history with names  | pgaudit and wal2json        |
| --------------------------- | ------------------ | --------------------- | --------------------------- |
| Names a person              | no                 | yes                   | if you emit a message       |
| Safe from the services      | no                 | yes                   | yes                         |
| Shows a row as it was       | with some work     | one function call     | no                          |
| Sees reads                  | no                 | no                    | yes, with pgaudit           |
| Entry and change are atomic | yes                | yes                   | the feed yes, pgaudit no    |
| Cost to the writer          | nearly 3 × the log | nearly 3 × the log    | a little more log           |
| What you look after         | a table that grows | partitions and rights | a slot, a reader, log files |
| Hosting                     | anywhere           | anywhere              | if both plugins are offered |
| License                     | PostgreSQL         | PostgreSQL            | PostgreSQL, BSD             |

## Recommendation

Use the second solution for tables about which somebody may one day ask "who did
that?" On our platform those are menus, restaurants, and accounts. Permissions
and settings are good candidates on yours. So are bank details, if you log that
they changed and hide the number. It's one file of ordinary SQL, with no
extension in it.

Don't put it on `orders`. Every order would go into the log once for each change
of its status, and nobody asks who marked the pide as picked up. Those changes
are events, and they belong in [chapter 8](./event-bus.md)'s log or in a feed.

Add the feed on the day another system needs it, and not before, because from
then on you own a slot. Add pgaudit when reading the data is itself something
you must account for.

The first solution is right for a table you're suspicious of this week. Drop it
when you've found out.

## Failure modes

**A slot that nobody reads.** Kofi builds a feed for a trial with a partner. The
trial ends, the reader is switched off, and the slot stays, because nothing in
Postgres connects the two. [`slot.sql`](./code/audit/slot.sql) shows what
follows. It writes 50 MB of log six times with a checkpoint after each, first
without a slot and then with an abandoned one. Stop the reader and drop its slot
first, so that only one thing is being tested:

```sh
docker compose exec db psql -U delivery \
  -c "SELECT pg_drop_replication_slot('price_feed')"
docker compose exec db psql -U delivery -q -f /code/audit/slot.sql
```

```chart
type: line
title: Size of pg_wal while the database keeps writing
subtitle: 50 MB of log per round, a checkpoint after each, max_wal_size at 128 MB
labels: ["0", "1", "2", "3", "4", "5", "6"]
xLabel: Round
yLabel: Megabytes
series:
  - name: Unread slot
    values: [128, 128, 128, 160, 208, 256, 304]
  - name: No slot
    values: [128, 128, 128, 128, 128, 128, 128]
source: Our run of `code/audit/slot.sql`, PostgreSQL 18.7 in Docker on an Apple M4 Pro.
```

_Figure: Without a slot, Postgres reuses its files. With one, it runs out of
files to reuse after two rounds and has to make new ones._

What we wrote belongs to no table, and no reader had asked for it. The slot kept
it anyway, because there is one log for the whole server. If the disk that holds
it fills up, Postgres may shut down,[^disk] and then checkout is gone too. By
default nothing prevents this. Two settings do,[^repl-config] and this is the
first:

```sql
ALTER SYSTEM SET max_slot_wal_keep_size = '200MB';
SELECT pg_reload_conf();
```

```sql
CHECKPOINT;
SELECT slot_name, wal_status, invalidation_reason FROM pg_replication_slots;
```

```text
 slot_name | wal_status | invalidation_reason
-----------+------------+---------------------
 forgotten | lost       | wal_removed
(1 row)
```

Postgres gave up the slot to save the disk. For the size, start from the longest
outage that you want a reader to survive, and check that the disk has room for
it. The other setting, `idle_replication_slot_timeout`, is new in 18 and gives
up a slot that hasn't been used for some time. It's the better one for Kofi's
kind of slot. A reader that keeps asking and never gets any further doesn't
count as idle, though, so set both.

A lost slot can't be repaired, and `change-feed` exits with an error when it
meets one. The reader needs a new slot and a fresh copy of the tables, and
exercise 7 is a good place to practice. For now, drop the slot and lift the
limit:

```sql
SELECT pg_drop_replication_slot('forgotten');
ALTER SYSTEM RESET max_slot_wal_keep_size;
SELECT pg_reload_conf();
```

**A write that never met the trigger.** A row trigger doesn't fire on
`TRUNCATE`.[^truncate] It doesn't fire if the owner has disabled it. And by
default it doesn't fire in a session that sets `session_replication_role` to
`replica`,[^role] as logical replication does while it applies changes. Our
schema closes that last gap with `ENABLE ALWAYS TRIGGER`. For the others, keep
the services from owning tables and don't grant them `TRUNCATE`.

**The first of the month.** An entry for which there's no partition is an error,
and an error in the trigger undoes the price change. The schema has a default
partition that catches such rows, so a forgotten month costs you some tidying
and no menus. Make the next partitions from a schedule
([chapter 11](./scheduler.md)), and alert when the default one isn't empty.

**The wrong name.** An actor set for the session, and not for the transaction,
stays on the pooled connection for the next request. Nothing fails, and the log
looks complete, with an innocent person's name in it. A test in
[`audit_test.go`](./code/audit/audit_test.go) runs two transactions on one
connection for this reason, and yours should too.

## Observe it

Who changes things without saying who they are?

```sql
SELECT coalesce(actor, '(none)') AS actor, db_user, table_name, count(*)
FROM audit_log
WHERE changed_at > now() - interval '1 day'
GROUP BY 1, 2, 3
ORDER BY 4 DESC;
```

A few rows with `(none)` are repairs by hand. A few thousand are a service that
doesn't use `audit.InTx`. The next query lists the tables and whether they have
the trigger. `A` is what we want, `O` is the weaker default, `D` is disabled,
and a null means that nobody has thought about it yet:

```sql
SELECT c.relname AS table_name, t.tgenabled AS trigger_state
FROM pg_class AS c
LEFT JOIN pg_trigger AS t ON t.tgrelid = c.oid AND t.tgname = 'audit_row'
WHERE c.relnamespace = 'delivery'::regnamespace
  AND c.relkind IN ('r', 'p') AND NOT c.relispartition
  AND c.relname <> 'audit_log'
ORDER BY t.tgenabled, c.relname;
```

Run it in your tests, with a list of the tables that are allowed to have none.
Then a new table can't be forgotten in silence.

For the size of the log, month by month:

```sql
SELECT relid AS partition, n_live_tup AS entries,
       pg_size_pretty(pg_total_relation_size(relid)) AS size
FROM pg_partition_tree('audit_log')
JOIN pg_stat_user_tables USING (relid)
WHERE isleaf
ORDER BY 1;
```

And for the slots, the query that should wake somebody:

```sql
SELECT slot_name, wal_status, now() - inactive_since AS unread_for,
       pg_size_pretty(pg_current_wal_lsn() - restart_lsn) AS keeps
FROM pg_replication_slots;
```

Alert on `keeps`, and on any `wal_status` other than `reserved` or `extended`.
For a slot that was lost to the size limit, `keeps` is empty. An alert on that
alone would go quiet at the moment you lose data.

`unread_for` tells you that nobody calls. It can't tell you that a reader calls
and fails every time, because each look at the slot resets it. Only `keeps`
shows that. The view also has a column `active`, which is no help with a reader
like ours. It calls a function once a second and isn't connected to the slot in
between.

### Put the server back

Exercises 5, 7, and 8 and the stretch goal need this server as it is, so keep it
if you want to do them. Before you return to the plain image, remove pgaudit. It
has triggers of its own that fire on every change to the schema. Without its
library they fail, and then even the reset from
[chapter 0](./premise-and-setup.md) doesn't run.

```sql
DROP EXTENSION pgaudit;
SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots;
ALTER SYSTEM RESET ALL;
```

```sh
unset PRELOAD
docker compose up -d --wait
```

The second statement is there because Postgres refuses to start with a logical
slot and a lower `wal_level`. The third forgets everything that was ever set
with `ALTER SYSTEM`, which in our lab is what we want.

## When to leave Postgres

The audit log itself rarely has to go anywhere. It grows with the number of
decisions people make, and people are slow. If it hurts, you've probably
attached it to a table where a program does the writing.

The feed is what outgrows this chapter. Get Debezium when one of these is true:

- You have several databases, and somebody wants one stream from all of them.
- Every new reader wants a slot of its own, and you're up to the third. Each
  slot keeps its own place, and the slowest decides how much log you keep.
- Readers need the rows that existed before the feed did, together with the
  changes since. Debezium takes a consistent snapshot first and then
  streams.[^debezium] You could build that. You'd then have built Debezium.

It can use the publication you already have, so the move is small. The
publication's column list covers only the stream, though. The first snapshot
reads the tables themselves, so name `email` and `full_name` in
`column.exclude.list` before you start.[^debezium]

Give Debezium a slot of its own, let both feeds run for a day, and compare. Then
stop your reader and drop its slot. Keep the trigger, and publish `audit_log`
along with the rest. Debezium knows who it was only if your application wrote it
down.

If a regulator requires a log that your own administrators can't alter, plan for
an archive outside their reach from the first day. That's a decision about
people and access, and no database makes it for you.

## Cheat sheet

| You want to                    | Do this                                                           |
| ------------------------------ | ----------------------------------------------------------------- |
| Say who is asking              | `set_config('app.actor', $1, true)` in the transaction            |
| Read it in a trigger           | `nullif(current_setting('app.actor', true), '')`                  |
| Log any table                  | `to_jsonb(OLD)`, `to_jsonb(NEW)`, `TG_TABLE_NAME`, `TG_OP`        |
| Put entries in the right order | `clock_timestamp()`, never `now()`                                |
| See a row at time `t`          | The old row of the first entry after `t`, or else the current row |
| Keep services out of the log   | A `NOLOGIN` owner and a `SECURITY DEFINER` trigger function       |
| Make the trigger hard to avoid | `ENABLE ALWAYS TRIGGER`, and no `TRUNCATE` for services           |
| Forget                         | Leave the column out, and drop old partitions                     |
| Know who read something        | pgaudit on the sensitive columns, and no whole rows for services  |
| Get old values into a feed     | `REPLICA IDENTITY FULL`                                           |
| Name the actor in a feed       | `pg_logical_emit_message(true, 'actor', …)`                       |
| Survive a forgotten slot       | `max_slot_wal_keep_size` and `idle_replication_slot_timeout`      |
| Alert on slots                 | On the log they keep, and on `unreserved` or `lost`               |
| Alert on the audit log         | On entries without an actor, or in the default partition          |

## Self-check

Answers are in [appendix A](./solutions.md).

1. Why can't a change capture tool find out who made a change, even though it
   sees every change?
2. The service sets the actor with a plain `SET`. All tests pass. When does it
   go wrong, and what does the log look like then?
3. `row_as_of` finds no entry after the time you asked for. Why is the current
   row the right answer?
4. A feed that reads only `menu_items` has been switched off for a week, and no
   dish has changed. Why may the disk be full?
5. What does `db_user` prove that `actor` doesn't?

## Exercises

1. **Easy.** Change a price in your own name with `set-price`, and find the
   entry by its request id. Then set the same price again. How many entries are
   there now, and which line of the trigger decided that?
2. **Easy.** List every price in the log that fell by more than half in one
   change, with the actor. Would it have caught Selma's spreadsheet?
3. **Medium.** Kofi attaches the trigger to `order_items`, and within a minute
   nobody can order anything. Reproduce it, read the error, and repair the
   design so that tables with other keys can be audited.
4. **Medium.** Show the whole menu of restaurant 1644 as it was at a given
   moment, including dishes that have been deleted since.
5. **Medium.** Prove that no e-mail address leaves through `delivery_changes`.
   Create a slot with `pgoutput`, change a user's address, and search the bytes
   that come out.
6. **Hard.** Nobody made the partition for next May, and the default partition
   has caught an entry. `add_audit_partition('2027-05-01')` now fails. Repair it
   without losing the entry, and without a moment in which a price change could
   fail.
7. **Hard.** Create a slot, leave it unread, and let
   `idle_replication_slot_timeout` take it away. Then bring the reader back.
   Write down each step, and say how you know that no change fell between the
   copy and the new slot.
8. **Hard.** Keep a copy of `audit_log` in a second database with a
   subscription. Delete the log in the first one as superuser, and show that the
   copy still has every entry.

## Mini-project

Give the restaurants a price history they can read, so that next time Selma
doesn't have to call. Write an endpoint that sets a price in the name of the
signed-in person. Write another that returns the last twenty changes of a dish:
when, who, from what, to what. Load a price list in a job, and make sure that
its entries name the person who uploaded it.

Then add an undo. It puts back the old price as a new change with its own actor.
If somebody has changed the dish in the meantime, it refuses.

It's done when these hold:

- Every entry for `menu_items` since you started has an actor.
- For each dish, the price after one entry equals the price before the next one.
  After the last entry, it equals the menu.
- The role your endpoint signs in with can't read, change, or delete the log
  directly.

As a stretch, let `change-feed` write to a file and kill it with `kill -9` while
prices change. Restart it, remove the transactions that are there twice, and
show that the file has every change.

## Sources

[^debezium]:
    Debezium Community,
    [_Debezium connector for PostgreSQL_](https://debezium.io/documentation/reference/stable/connectors/postgresql.html),
    Debezium Documentation 3.8, 2026.

[^helland]:
    Pat Helland,
    [_Immutability Changes Everything_](https://www.cidrdb.org/cidr2015/Papers/CIDR15_Paper16.pdf),
    CIDR 2015.

[^trigger]:
    PostgreSQL Global Development Group,
    [_Overview of Trigger Behavior_](https://www.postgresql.org/docs/18/trigger-definition.html),
    PostgreSQL 18 Documentation, 2025.

[^custom]:
    PostgreSQL Global Development Group,
    [_Customized Options_](https://www.postgresql.org/docs/18/runtime-config-custom.html),
    PostgreSQL 18 Documentation, 2025.

[^set-config]:
    PostgreSQL Global Development Group,
    [_System Administration Functions: Configuration Settings Functions_](https://www.postgresql.org/docs/18/functions-admin.html#FUNCTIONS-ADMIN-SET),
    PostgreSQL 18 Documentation, 2025.

[^set]:
    PostgreSQL Global Development Group,
    [_SET_](https://www.postgresql.org/docs/18/sql-set.html), PostgreSQL 18
    Documentation, 2025.

[^definer]:
    PostgreSQL Global Development Group,
    [_CREATE FUNCTION: Writing SECURITY DEFINER Functions Safely_](https://www.postgresql.org/docs/18/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY),
    PostgreSQL 18 Documentation, 2025.

[^gdpr]:
    European Parliament and Council,
    [_Regulation (EU) 2016/679 (General Data Protection Regulation)_](http://publications.europa.eu/resource/celex/32016R0679),
    Articles 4(1), 5(1)(e), and 17, 2016.

[^partition]:
    PostgreSQL Global Development Group,
    [_Table Partitioning_](https://www.postgresql.org/docs/18/ddl-partitioning.html),
    PostgreSQL 18 Documentation, 2025.

[^wal-level]:
    PostgreSQL Global Development Group,
    [_Write Ahead Log: wal_level_](https://www.postgresql.org/docs/18/runtime-config-wal.html#GUC-WAL-LEVEL),
    PostgreSQL 18 Documentation, 2025.

[^plugins]:
    PostgreSQL Global Development Group,
    [_Release 18.6_](https://www.postgresql.org/docs/18/release-18-6.html),
    PostgreSQL 18 Documentation, 2026.

[^pg19]:
    PostgreSQL Global Development Group,
    [_PostgreSQL 19 Release Notes_](https://www.postgresql.org/docs/19/release-19.html),
    PostgreSQL 19 Documentation, 2026.

[^pgaudit]:
    pgaudit contributors,
    [_pgAudit: Open Source PostgreSQL Audit Logging_](https://github.com/pgaudit/pgaudit/blob/REL_18_STABLE/README.md),
    README for PostgreSQL 18, 2026.

[^identity]:
    PostgreSQL Global Development Group,
    [_ALTER TABLE: REPLICA IDENTITY_](https://www.postgresql.org/docs/18/sql-altertable.html#SQL-ALTERTABLE-REPLICA-IDENTITY),
    PostgreSQL 18 Documentation, 2025.

[^emit]:
    PostgreSQL Global Development Group,
    [_System Administration Functions: Replication Management Functions_](https://www.postgresql.org/docs/18/functions-admin.html#FUNCTIONS-REPLICATION),
    PostgreSQL 18 Documentation, 2025.

[^slot]:
    PostgreSQL Global Development Group,
    [_Logical Decoding Concepts_](https://www.postgresql.org/docs/18/logicaldecoding-explanation.html),
    PostgreSQL 18 Documentation, 2025.

[^repl-config]:
    PostgreSQL Global Development Group,
    [_Replication: Sending Servers_](https://www.postgresql.org/docs/18/runtime-config-replication.html#RUNTIME-CONFIG-REPLICATION-SENDER),
    PostgreSQL 18 Documentation, 2025.

[^disk]:
    PostgreSQL Global Development Group,
    [_Monitoring Disk Usage_](https://www.postgresql.org/docs/18/diskusage.html),
    PostgreSQL 18 Documentation, 2025.

[^truncate]:
    PostgreSQL Global Development Group,
    [_CREATE TRIGGER_](https://www.postgresql.org/docs/18/sql-createtrigger.html),
    PostgreSQL 18 Documentation, 2025.

[^role]:
    PostgreSQL Global Development Group,
    [_Client Connection Defaults: session_replication_role_](https://www.postgresql.org/docs/18/runtime-config-client.html#GUC-SESSION-REPLICATION-ROLE),
    PostgreSQL 18 Documentation, 2025.

## Further reading

- Pat Helland's paper, cited above. A few pages on why so many systems turn out
  to be a log with something on top, from somebody who enjoys telling you.
- The Debezium documentation on
  [PostgreSQL](https://debezium.io/documentation/reference/stable/connectors/postgresql.html),
  especially "WAL disk space consumption" and "Behavior when things go wrong".
  Even if you never run it, these are the problems your own feed will have.
- The
  [pgAudit README](https://github.com/pgaudit/pgaudit/blob/REL_18_STABLE/README.md).
  Read the caveats before you promise an auditor anything.
