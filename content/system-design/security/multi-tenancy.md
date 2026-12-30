---
title: Multi-Tenancy
summary:
  One system that serves many customers must decide what they share, and must
  stop each customer from seeing or slowing another.
type: concept
status: reviewed
tags: [security, architecture, databases]
last-verified: 2026-12-30
aliases: [tenant isolation, multi-tenant architecture, SaaS tenancy]
terms:
  Tenant: "#what-a-tenant-is"
  Pooled tenancy: "#pool-bridge-or-silo"
  Siloed tenancy: "#pool-bridge-or-silo"
  Row-level security: "#keeping-rows-apart"
  Tenant context: "#carrying-the-tenant-through-the-system"
requires:
  - ./threat-modeling.md
---

# Multi-Tenancy

## TL;DR

- A _tenant_ is one customer whose data and work must stay apart from everyone
  else's. The design question is what tenants share: rows, schemas, databases,
  or nothing.
- Sharing everything is cheap to run and change, and one bug can show one
  customer another's data. Separating everything limits the damage, and you pay
  for and upgrade many copies.
- Being logged in does not keep tenants apart. Every place that reads or writes
  data needs the tenant: query, cache key, job, search, file path, log.
- PostgreSQL row-level security puts a second check in the database. Table
  owners, views, and pooled connections can all get around it if you set it up
  carelessly.
- Many products mix the layouts: most tenants share, and a few large or
  regulated ones get their own.

## Why it matters

Picture an invoicing product. You could install a fresh copy for every customer,
but then a hundred customers mean a hundred databases to pay for, watch, and
upgrade. Sharing servers and databases between customers costs less, and you
have only one set of infrastructure to deploy and maintain[^azure].

Sharing creates two problems that a single-customer system never has. One
customer can be shown another's data, and one customer's load can slow everybody
else.

The leak is the worse one. An outage ends when you fix it, but data that reached
the wrong company cannot be taken back. It can happen without any attacker. In
March 2023, OpenAI found that a bug in a Redis client library could leave a
cancelled request's reply on a shared connection[^openai]. The next, unrelated
request on that connection could then receive it. That usually ended in an
error, but data of the expected type looked valid, even if it belonged to
another user[^openai]. Some users saw titles from another user's chat history.
Payment details of 1.2% of the ChatGPT Plus subscribers active in a nine-hour
window may also have been visible to others[^openai]. One of OpenAI's fixes was
to check that data from the cache matches the requesting user[^openai]. The
people affected were individual users rather than companies, but a shared pool
between tenants fails in the same way.

## How it works

### What a tenant is

A _tenant_ is the unit whose data must not mix with anyone else's. In a business
product it is usually a company or a team, with many users inside it. In a
consumer product it may be one person.

This is a second question beside
[authentication and authorization](../networking-and-security/authentication-and-authorization.md).
A user can be logged in, and allowed to "read invoices", and still read another
company's invoice if nothing checks which company it belongs to[^aws-isolation].
_Tenant isolation_ is that check, applied to every resource for every user of
the tenant.

### Pool, bridge, or silo

AWS names three models[^aws-models].

- _Pooled tenancy_: tenants share a resource. All of them have rows in one
  table, marked by a `tenant_id` column.
- _Siloed tenancy_: each tenant gets a dedicated resource, such as its own
  database or its own copy of the whole system.
- _Bridge_: a mix. Some parts are pooled and others siloed.

The choice is made per layer, so you can share the web servers and separate the
databases[^azure]. For data, there are four common points on the line.

| Layout                | What keeps tenants apart     | Cost of one more tenant | A schema change runs | One bad query or migration reaches |
| --------------------- | ---------------------------- | ----------------------- | -------------------- | ---------------------------------- |
| Shared tables         | A `tenant_id` in every query | Some rows               | Once                 | Every tenant in the database       |
| A schema per tenant   | Names and permissions        | A set of tables         | Once per tenant      | One tenant, or all on that server  |
| A database per tenant | A separate connection        | A database to run       | Once per tenant      | One tenant, or all on that server  |
| A separate stack      | Separate machines and access | A whole deployment      | Once per deployment  | One tenant                         |

A _schema_ is a named set of tables inside one database. With a schema per
tenant, the application can pick the schema with `SET search_path`, which sets
where PostgreSQL looks for a table named without its
schema[^pg-set][^pg-schema]. Choosing the wrong path is then the same mistake as
choosing the wrong `tenant_id`.

The _blast radius_, meaning how many tenants one failure can reach, shrinks as
you move down the table. Cost and operating work grow in the same
direction[^azure]. A migration that takes three seconds is nothing once, and 100
minutes when it runs one after another for 2,000 tenants. Running copies also
means that some tenants are on the new schema while others wait, so the code
must accept both for a while.

### Keeping rows apart

Acme and Globex both keep their invoices in one `invoices` table. The usual
first defense is that every query says `WHERE tenant_id = ?`. It works until one
query forgets, in a report, an admin screen, or a join written late at night.
Then Acme's monthly total quietly includes the invoices of Globex.

_Row-level security_ (RLS) moves the condition into the database. You attach a
_policy_ to a table, and PostgreSQL adds it to every ordinary read and write,
whether or not the query asked for it[^pg-rls].

```sql
-- tenant_id is a text column. An empty value must never be a tenant.
ALTER TABLE invoices ADD CHECK (tenant_id <> '');
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices FORCE ROW LEVEL SECURITY;

CREATE POLICY one_tenant ON invoices
  USING (tenant_id = current_setting('app.tenant'));

-- For each request, in one transaction:
BEGIN;
SELECT set_config('app.tenant', $1, true);  -- true: this transaction only
SELECT * FROM invoices;                     -- returns one tenant's rows
COMMIT;
```

The `SELECT` in this transaction names no tenant, and that is the mistake from
before. With `$1` set to `acme`, it still returns only Acme's rows, because the
policy adds the condition.

The policy's `USING` expression decides which existing rows are visible. With no
separate `WITH CHECK` expression, it also rejects new or changed rows that
belong to another tenant[^pg-rls]. An insert marked `globex` would fail here.
`current_setting` reads a value you stored earlier as text, and raises an error
if the setting does not exist[^pg-admin]. So a `uuid` or integer column needs a
cast, such as `current_setting('app.tenant')::uuid`.

The documentation lists the traps, and each one has a fix.

- **Owners skip the policy.** A table's owner is normally not subject to it. If
  your application connects as the role that created the tables, nothing is
  filtered. Use a separate, less powerful role, and add
  `FORCE ROW LEVEL SECURITY`[^pg-rls].
- **Some roles always skip it.** Superusers and roles with the `BYPASSRLS`
  attribute are never filtered, forced or not[^pg-rls].
- **Views use their owner's rights.** By default, a view applies the policies of
  whoever owns the view[^pg-view]. A view owned by a superuser therefore shows
  every tenant's rows to anyone who may read it. Set `security_invoker` so that
  the view applies the caller's policies instead[^pg-view].
- **Policies add up.** Ordinary (_permissive_) policies are combined with OR, so
  a second, broad one widens access. A _restrictive_ policy is combined with
  AND[^pg-rls].
- **Constraints look at every row.** Unique and foreign key checks ignore
  policies, so a "duplicate key" error can reveal that another tenant holds a
  value[^pg-rls]. Make keys unique per tenant, such as
  `(tenant_id, invoice_number)`. Include `tenant_id` in foreign keys too,
  because otherwise one tenant's row can point at another tenant's row.
- **Not everything is row by row.** `TRUNCATE` is not subject to row
  security[^pg-rls], so do not grant it to the application role.

**Pooled connections.** A _connection pooler_ keeps a few database connections
open and lends them to many requests. A plain `SET` lasts for the whole session,
so the value can still be there when the next request borrows the connection.

A request from Globex runs `SET app.tenant = 'globex'`, finishes, and returns
its connection with the value still set. An export job for Acme borrows it, and
a bug makes the job forget to set its own tenant. Its query has no filter
either. The policy reads `globex` and fills Acme's file with Globex's invoices.

The repair is a value that cannot outlive the request. `SET LOCAL`, or
`set_config` with `true`, ends with the transaction[^pg-set][^pg-admin]. Outside
a transaction block, `SET LOCAL` only warns and does nothing[^pg-set].
PgBouncer's transaction mode gives a client a server connection for one
transaction at a time, and lists session-level `SET` as never supported
there[^pgbouncer].

The missing-setting error appears only on a connection that never had the
setting. After a transaction that set it ends, the setting still exists on that
connection and reads as empty text[^pg-guc]. A query that forgot to set the
tenant then returns no rows without any error. It would also match a row with an
empty `tenant_id`, which is why the `CHECK` above forbids one.

**Speed.** The policy runs before the conditions in your query, so that your
functions never see hidden rows. The exception is a function marked _leakproof_,
meaning it reveals nothing about its input except its result[^pg-rls]. As a
consequence, an index cannot serve a `WHERE` clause whose operator relies on a
function that is not leakproof[^pg-rules]. Many equality operators are
leakproof, and `\dAo+` in `psql` shows which are marked[^pg-rules]. Do not
assume the same for text search such as `LIKE`: check the query plan as the
application role. Put `tenant_id` first in your
[composite indexes](../core-concepts/database-indexing.md#composite-indexes-and-the-leftmost-prefix),
so that the tenant condition itself is cheap.

> [!WARNING]
> RLS trusts whatever tenant you set. If the application sets the wrong one, the
> database faithfully returns the wrong company's rows. Injected SQL that can
> change the setting can also change the tenant, so
> [parameterized queries](./injection-attacks.md#sql-injection) still matter.

### Carrying the tenant through the system

The _tenant context_ is the answer to "which tenant is this work for?". Set it
once, from something the caller cannot edit, such as a signed token or a session
on the server. A tenant id in a URL or a header is only a request, which you
must check against the caller's memberships. Skipping that check is
[broken object level authorization](../networking-and-security/authentication-and-authorization.md#where-to-enforce).

The database is one of many places that hold tenant data, and RLS protects only
that one.

```mermaid
flowchart TD
  accTitle: The tenant context travels to every store
  accDescr: The gateway takes the tenant from a verified token. The application passes it to the cache, the search index and logs, the database and the job queue, and a worker reads it from the job.
  G[Gateway: tenant<br/>from token] --> A[Application]
  A --> C[Cache key]
  A --> D[Database]
  A --> S[Search, logs]
  A --> Q[Job message]
  Q --> W[Worker sets<br/>tenant again]
  W --> D
```

_Figure: The tenant must be named again at every store and every handover,
because none of them inherits it._

Follow the path through the job message. The gateway knows the tenant from the
token, but the worker never sees that token. If the message holds only a report
id, the worker has no tenant to set before it reaches the database.

| Place                                                          | What goes wrong                        | What to do                                                        |
| -------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------- |
| [Cache key](../networking-and-security/cdn.md#the-cache-key)   | `report:summary` serves every tenant   | Start every key with the tenant id                                |
| [Queue](../core-concepts/message-queues.md) and background job | The worker has no logged-in user       | Put the tenant in the message and set the context before any work |
| [Search index](../core-technologies/elasticsearch.md)          | A query without the filter sees it all | Add the filter in one shared layer, or use an index per tenant    |
| File and object storage                                        | A guessed path opens another's file    | Prefix by tenant and check the tenant before you issue a link     |
| [Logs](../operations/observability.md#logs) and traces         | Support staff and vendors read them    | Record the tenant id, and keep tenant data out of the message     |
| In-process memory                                              | A global holds the last request's data | Pass the context per request                                      |

For search, Elasticsearch can attach _document level security_ to a role, which
limits the documents that role can read[^elastic]. It resembles a row policy for
reads only, because it does not apply to write APIs[^elastic]. A filter that
your own code adds is only as safe as the one place that adds it.

The layer below your code can leak too. Between 27 August and 9 September 2026,
Cloudflare's hosted GLM-5.3 model returned text from other customers' requests
in 155 responses[^cloudflare]. A memory pool for the model's working data was
too small for very long prompts. A bug in the serving engine then reused pages
that still held earlier requests' data[^cloudflare]. No tenant filter in an
application could have caught it, so "what is shared?" has to include caches and
memory you did not write.

### One loud tenant

Pooled tenants also share capacity. One tenant's bulk import can fill the
connection pool or a queue, and everyone else waits. This is the _noisy
neighbor_ problem. Limit how much each tenant may ask for with
[rate limits](../reliability/rate-limiting.md), and how much it may occupy with
[per-tenant bulkheads](../reliability/bulkhead.md#per-tenant-and-per-priority-bulkheads).
To limit how many tenants one failure reaches, look at
[cells](../reliability/bulkhead.md#cells) and
[shuffle sharding](../reliability/bulkhead.md#shuffle-sharding).

One shared job queue needs the same care. Globex queues 60,000 exports, and Acme
queues one right behind them. If the workers finish 50 jobs a second, first in,
first out makes Acme wait 60,000 ÷ 50 = 1,200 seconds, or 20 minutes. Taking
turns between tenants would serve Acme's job almost at once.

_Tiers_ turn this into a product decision. Free and small customers share a
pool. Large or regulated customers can have their own database or stack at a
higher price, which recovers part of the cost[^azure]. The price of tiers is
that your code and tooling must work in both shapes, and you must know where
each tenant lives[^azure].

### Moving and deleting a tenant

Keep a _catalog_ that maps each tenant to its location. Then a tenant can move
from the pool to a database of its own while keeping the same identity[^azure].
The move is a small
[live migration](../interview-problems/zero-downtime-migration.md): copy the
rows, keep them current, switch the catalog entry, and check. It is far easier
if every table has `tenant_id`, including child tables that could reach it
through a join.

Restoring one tenant is the part people forget. A
[backup](../reliability/backups.md) of a shared database restores everyone, so
one tenant's rows have to be extracted and merged back. In April 2022, a
maintenance script at Atlassian deleted 883 sites, which represented 775
customers[^atlassian]. The data stores also held other customers' data, so
Atlassian could not simply roll them back. It had not automated restoring a
large set of customers into the running environment, and some waited up to 14
days[^atlassian].

Deleting a tenant has the same shape. Dropping a siloed database is one step,
while pooled data needs a delete in every table, cache, index, and bucket. Old
backups still hold it until they expire.

One answer is a separate encryption key per tenant. You encrypt each tenant's
data with it, usually through
[envelope encryption](../networking-and-security/hashing-encoding-encryption.md#key-management),
and destroy the key to make every copy encrypted under it unreadable. This is
[crypto-shredding](../data-and-storage/cqrs-and-event-sourcing.md#deleting-personal-data).
The step is final. AWS KMS, for example, makes you wait 7 to 30 days before it
deletes a key, because afterwards, with few exceptions, nothing encrypted under
it can be recovered[^kms]. Keys do not replace the tenant check, because an
application that may decrypt for any tenant will happily decrypt the wrong one.
Encrypted columns are also hard to search or index.

## Trade-offs

| You gain by pooling                        | You pay                                                   |
| ------------------------------------------ | --------------------------------------------------------- |
| Low cost per tenant, spare capacity shared | Every query, key, and job must carry the tenant correctly |
| One migration, one version to support      | A bad migration hits every tenant at once                 |
| Simple cross-tenant analytics              | Noisy neighbors need explicit limits                      |
| Fast onboarding: insert a row              | Restoring or deleting one tenant is custom work           |

Siloing reverses each line. It gives you a clear story for an auditor and a
natural place for per-tenant settings, region, and key. In exchange you need
automation that creates, upgrades, and monitors many copies, because doing it by
hand stops working quickly[^azure].

Start pooled with `tenant_id` everywhere and a catalog, unless a known customer
or law requires separation. That choice leaves the door open, since moving one
tenant out is much easier than merging hundreds of databases back together. This
is a judgment, and a product with a few very large regulated customers may
rightly start siloed[^azure].

## Failure modes

- **A missing filter** on one path, often a new report or an internal tool. The
  results look normal, so nobody notices until a customer does.
- **A shared cache entry**, because the key holds only the URL or the report
  name. The database is never asked, so its policy cannot help.
- **A leftover setting** on a pooled connection, which makes a job act as the
  previous tenant.
- **A hot tenant** that outgrows its shard. See
  [hot shards](../core-concepts/sharding.md#hot-shards-and-skew).
- **Drifting silos**, where per-tenant databases end up on different versions
  and a release breaks only some customers.

## Worked example

**The situation.** An invoicing product has 2,000 business customers on one
PostgreSQL database behind a transaction-mode pooler. It has a cache, a search
index, and nightly export jobs. Five large customers ask by contract for their
own database. These are givens of the exercise.

**Step 1 — Choose the layout.** A database for each of 2,000 customers gives
2,000 databases to upgrade. At a given 3 seconds per migration, one after
another, that is 6,000 seconds, or 100 minutes per release. Pool the 1,995 and
silo the five. You then run six databases and migrate them in 18 seconds. The
catalog records which database holds each tenant.

**Step 2 — Lock the pool.** Add `tenant_id` to every table and make it the first
column of the keys. Enable and force RLS with the policy above. Create an
application role that owns nothing and has no `BYPASSRLS`. Keep migrations on a
separate role. Because of `FORCE`, the policy filters the table owner too. A
data migration must therefore run as a role that bypasses RLS, or set each
tenant in turn. Otherwise it can fail, or update no rows.

**Step 3 — Set the context safely.** The gateway takes the tenant from the
signed token. One function in the data layer opens a transaction, calls
`set_config(..., true)`, and runs the query. No other code gets a raw
connection, so forgetting the context gives an error or no rows, never another
tenant's rows.

**Step 4 — Carry it everywhere else.** Cache keys start with the tenant id.
Every job message has a tenant field, and a worker rejects a job without one.
The search client adds the tenant filter itself. File paths start with the
tenant.

**Step 5 — Remove one check and see.** The figure below models one request from
a user of Acme. Switch checks off and watch whose rows come back.

```figure
name: tenant-leak
alt: A request passes a gateway, a cache or a job message, a database connection, a query filter, and a row policy. Switching a check off can return Globex invoices to an Acme user.
guide:
  - "**Request** picks a page load, which uses the cache, or an export job, which a background worker runs."
  - "**Each checkbox** is one protection. A dimmed one does not exist on that path."
  - "**A dashed step** has its protection switched off."
  - "**The row list** shows what the Acme user receives. A tall marker and the word LEAKED mean another tenant's row."
  - "**Without tenant from token**, the gateway believes a request header that says Globex."
  - "**The model is simplified.** With a transaction pooler, a session setting can also land on a different connection from the query."
  - "Switch off only **tenant in cache key**: every database check is on, and it still leaks. Then run the export job without **tenant in job**, **setting ends with transaction**, and **filter in query**, so a leftover setting decides."
```

_Figure: A second layer saves you from a forgotten filter. No database check
helps when the cache answers first or the tenant itself is wrong._

Start with the page load and switch off only **filter in query**. The row policy
still allows only Acme, so nothing leaks. With only **tenant in cache key** off,
two Globex invoices come back, and the row policy says that it was not reached.

**Step 6 — Test it.** Create two tenants with marked data. Call every route and
job as the first tenant with the second tenant's ids, and fail the build if a
marker comes back. Run the database tests as the application role, because a
superuser, or an owner without `FORCE`, skips the policy[^pg-rls]. Add a test
that a job without a tenant fails.

**What this did not solve.** A bug that reads the wrong tenant from a correct
token passes every later check. Restoring one pooled tenant still needs a tool
that extracts its rows, so write and rehearse it before you need it. Load limits
are a separate task.

**The result.** The pool has two independent checks on rows and one rule for
every other store. Five customers who pay for silos get them, and a test fails
when a route leaks.

## In an interview

**Bring it up when** the product serves organizations, or the design has one
store that holds many customers' data.

**Say it in one breath:** "I'll pool tenants in shared tables with a `tenant_id`
and take the tenant from the verified token. I'll add row-level security as a
second check. The tenant goes into cache keys, job messages, and search filters
too. Large customers can move to their own database through a catalog."

**Then name the cost you accept.** A pool is cheap and simple to change, and it
needs discipline on every path, limits per tenant, and a plan to restore one
tenant.

**Expect these follow-ups:**

- A developer forgets the `WHERE` clause. What happens?
- How does a background worker know the tenant?
- One customer is half of your traffic. What do you do?
- A customer asks you to delete everything, including backups.
- How would you [shard](../core-concepts/sharding.md#choosing-a-shard-key) this?
  (Usually by tenant, with a directory for the large ones.)

## Self-check

<details>
<summary>RLS is on and a policy exists, but the application still sees every row. Why might that be?</summary>

The application probably connects as the table's owner, which is normally
exempt, or as a superuser or a `BYPASSRLS` role, which are always exempt. Use a
separate role, and force row security on the table. Also look for a view that
runs with its owner's rights, and for a second, broad permissive policy.

</details>

<details>
<summary>Why is a plain <code>SET</code> dangerous behind a connection pooler?</summary>

It lasts for the session, and the pooler gives that session's connection to
other requests. Use a transaction with `SET LOCAL` or `set_config(..., true)`,
so the value ends with the transaction.

</details>

<details>
<summary>Every query has RLS. Can one tenant still see another's data?</summary>

Yes. A cache key without the tenant answers before the database is asked. A
wrong tenant context makes the policy return the wrong rows. Search, files, and
logs are outside the database's reach.

</details>

## Related

- [Threat Modeling](./threat-modeling.md) — how to find the places where tenant
  data crosses a boundary.
- [Authentication and Authorization](../networking-and-security/authentication-and-authorization.md)
  — who the user is and what they may do, which isolation builds on.
- [Bulkhead](../reliability/bulkhead.md) — noisy neighbors, cells, and shuffle
  sharding.
- [Sharding](../core-concepts/sharding.md) — spreading tenants over servers when
  one database is not enough.
- [Handling Personal Data](./personal-data.md) — deletion and access duties that
  apply inside each tenant too.
- [Prompt Caching](../../ai-engineering/building-with-models/prompt-caching.md)
  — a shared cache between tenants can leak through timing.
- [Rate Limiting](../reliability/rate-limiting.md) — the per-tenant budget that
  keeps a pool fair.

## Sources

[^azure]:
    Microsoft. "Tenancy models for a multitenant solution." Azure Architecture
    Center. Accessed December 2026.
    <https://learn.microsoft.com/en-us/azure/architecture/guide/multitenant/considerations/tenancy-models>

[^aws-isolation]:
    Amazon Web Services. "Tenant isolation." SaaS Architecture Fundamentals
    (marked by AWS as historical reference). Accessed December 2026.
    <https://docs.aws.amazon.com/whitepapers/latest/saas-architecture-fundamentals/tenant-isolation.html>

[^aws-models]:
    Amazon Web Services. "Silo, Pool, and Bridge Models." AWS Well-Architected
    SaaS Lens. Accessed December 2026.
    <https://docs.aws.amazon.com/wellarchitected/latest/saas-lens/silo-pool-and-bridge-models.html>

[^pg-rls]:
    PostgreSQL Global Development Group. "Row Security Policies." PostgreSQL 19
    documentation, 2026.
    <https://www.postgresql.org/docs/19/ddl-rowsecurity.html>

[^pg-view]:
    PostgreSQL Global Development Group. "CREATE VIEW." PostgreSQL 19
    documentation, 2026.
    <https://www.postgresql.org/docs/19/sql-createview.html>

[^pg-rules]:
    PostgreSQL Global Development Group. "Rules and Privileges." PostgreSQL 19
    documentation, 2026.
    <https://www.postgresql.org/docs/19/rules-privileges.html>

[^pg-set]:
    PostgreSQL Global Development Group. "SET." PostgreSQL 19
    documentation, 2026. <https://www.postgresql.org/docs/19/sql-set.html>

[^pg-schema]:
    PostgreSQL Global Development Group. "Schemas." PostgreSQL 19
    documentation, 2026. <https://www.postgresql.org/docs/19/ddl-schemas.html>

[^pg-guc]:
    Tom Lane. "Re: SET LOCAL &lt;var&gt; doesn't become undefined after
    transaction is commited." pgsql-general mailing list, 2020.
    <https://www.postgresql.org/message-id/745.1584540983@sss.pgh.pa.us>

[^pg-admin]:
    PostgreSQL Global Development Group. "System Administration Functions."
    PostgreSQL 19 documentation, 2026.
    <https://www.postgresql.org/docs/19/functions-admin.html>

[^pgbouncer]:
    PgBouncer. "Features." Accessed December 2026.
    <https://www.pgbouncer.org/features.html>

[^openai]:
    OpenAI. "March 20 ChatGPT outage: Here's what happened." 2023.
    <https://openai.com/index/march-20-chatgpt-outage/>

[^cloudflare]:
    Flansburg, Chen. "Cross-request KV cache exposure in the GLM-5.3 Workers AI
    model, and our remediation with SGLang." Cloudflare Blog, 2026.
    <https://blog.cloudflare.com/kv-cache-exposure-remediation/>

[^atlassian]:
    Atlassian. "Post-Incident Review on the Atlassian April 2022 outage." 2022.
    <https://www.atlassian.com/blog/how-we-build/post-incident-review-april-2022-outage>

[^kms]:
    Amazon Web Services. "Delete an AWS KMS key." AWS Key Management Service
    Developer Guide. Accessed December 2026.
    <https://docs.aws.amazon.com/kms/latest/developerguide/deleting-keys.html>

[^elastic]:
    Elastic. "Control access at the document and field level." Elastic
    documentation. Accessed December 2026.
    <https://www.elastic.co/docs/deploy-manage/users-roles/cluster-or-deployment-auth/controlling-access-at-document-field-level>
