---
title: API Design
summary:
  The contract between a client and a service — which operations exist, what a
  retry does, how lists are paged, and how the contract changes without breaking
  its callers.
type: concept
status: draft
tags: [api, http, pagination, idempotency, distributed-systems]
last-verified: 2026-11-19
terms:
  REST: "#three-styles-of-contract"
  gRPC: "#three-styles-of-contract"
  GraphQL: "#three-styles-of-contract"
  Pagination: "#pagination"
  Cursor pagination: "#pagination"
  Idempotency: "#retries-and-idempotency-keys"
  Idempotency key: "#retries-and-idempotency-keys"
  API versioning: "#changing-the-contract"
---

# API Design

## TL;DR

- An API is a contract: the operations a service offers and the promises it
  makes about them. Callers you do not control build on every promise, so it is
  the part of a system that is hardest to change.
- Choose the style from who calls you. Resource-oriented HTTP ("REST") for
  outside callers and anything a browser or cache touches; gRPC between your own
  services; GraphQL when many different clients read one graph of data.
- The network can lose a response after the work is done. Reads, `PUT`, and
  `DELETE` can be repeated by definition. A `POST` can be repeated only when the
  client sends an **idempotency key** and the server remembers it.
- Page lists with a **cursor** — "continue after the last row I saw" — not an
  offset. Offsets repeat and skip rows when the list changes, and each page
  costs more than the one before.
- Change the contract by adding. Removing, renaming, or changing the meaning of
  anything breaks callers and needs a version. Errors and rate limits are part
  of the contract too.

## Why it matters

Code inside a service can be rewritten whenever its owners like. The interface
it exposes cannot, because other people's code is written against it: an API is
a contract that cannot be changed without the cooperation of everyone who
depends on it[^stripe-versioning]. Callers come to depend on behavior as well as
on names and types, including behavior nobody documented[^aip180].

Three things go wrong at this boundary, and none of them is a bug in anyone's
code:

- **A response is lost.** A client asks to create an order and the connection
  drops before the answer arrives. A
  [timeout](../reliability/timeouts-and-retries.md#timeouts) does not mean the
  work did not happen[^aws-retries]. If the client retries, the customer may pay
  twice; if it does not, the order may not exist.
- **A list moves under its reader.** A client reads a list a page at a time
  while rows are being written. With the common way of paging, it receives some
  rows twice and never receives others[^slack-pagination].
- **A field is renamed.** Every caller that reads the old name stops
  working[^stripe-versioning].

Each outcome is decided when the contract is written, not when the server is
implemented. How bytes move underneath — connections, HTTP versions, encodings —
is in [Networking Essentials](./networking-essentials.md).

## How it works

### Three styles of contract

A style decides what the unit of the contract is: a resource, a procedure, or a
query.

**REST** makes the unit a _resource_ — anything that can be named, such as an
order or a collection of orders. Every resource has an identifier, is read and
changed by exchanging representations of it through one uniform interface, and
every request carries all the information needed to understand it, so the server
keeps no session between calls[^fielding]. In everyday use "REST" means this
resource-oriented core: named resources, a few standard methods, stateless
requests — principles that Google's API guidance describes as common to recent
public HTTP APIs[^aip121].

**RPC** makes the unit a _procedure_. In gRPC, a service is a list of methods
with typed request and response messages, written by default in Protocol
Buffers, and tooling generates client and server code from that definition. A
method can also stream in either direction, and a client can set a
[deadline](../reliability/timeouts-and-retries.md#deadline-propagation) after
which the call fails[^grpc-concepts].

**GraphQL** makes the unit a _query_. The service publishes a typed schema at a
single endpoint; the client sends a query that names the fields it wants and
gets back only those[^graphql-http][^graphql-schema].

### Resources and operations

Start from the nouns: the resources, how they nest, and what each one looks
like. Then give each resource as few verbs as possible, preferring the standard
ones — list, get, create, update, delete — because their meaning is the same
everywhere[^aip121][^aip136].

| Operation           | Request                             | What it promises                           |
| ------------------- | ----------------------------------- | ------------------------------------------ |
| List orders         | `GET /orders?limit=100&after=…`     | Changes nothing                            |
| Read one order      | `GET /orders/{id}`                  | Changes nothing                            |
| Create an order     | `POST /orders`                      | Creates one; the server chooses the id     |
| Replace the address | `PUT /orders/{id}/shipping-address` | Sets it to exactly what was sent           |
| Cancel an order     | `POST /orders/{id}:cancel`          | An action that does not fit the five verbs |

Cancelling is a state change with rules of its own, not an update. Model it as a
_custom method_ — a verb after a colon, sent with `POST` — rather than forcing
it into a standard method whose meaning it does not have[^aip136].

Resources are what callers work with, not the tables behind them. How the data
is stored is a separate decision, covered in
[Data Modeling](./data-modeling.md).

### What a method promises

HTTP methods carry two promises. A method is _safe_ if the client is asking for
no change of state: it is essentially read-only. A method is _idempotent_ if
several identical requests are intended to have the same effect as
one[^rfc9110].

| Method        | Safe | Idempotent |
| ------------- | ---- | ---------- |
| `GET`, `HEAD` | Yes  | Yes        |
| `PUT`         | No   | Yes        |
| `DELETE`      | No   | Yes        |
| `POST`        | No   | No         |
| `PATCH`       | No   | No         |

The first four rows are from the HTTP specification[^rfc9110], the last from the
one that defines `PATCH`[^rfc5789]. These are promises to everything between the
client and the server, which is why they matter:

- Methods are marked safe so that automated software — crawlers, prefetchers —
  may call them freely[^rfc9110]. A state change behind a `GET` will be
  triggered by software that was told it could not hurt anything.
- An idempotent request can be repeated automatically when the connection fails
  before the response is read. A non-idempotent one should not be, and a
  [proxy](../core-technologies/api-gateway.md#gateway-balancer-proxy-mesh) must
  never do so[^rfc9110].
- Idempotent describes the intended effect, not the response[^rfc9110]. A second
  `DELETE` may answer "not found"; the resource is gone either way.

The method is only the label. "Set the quantity to 3" can be repeated; "add 1 to
the quantity" cannot, whatever method carries it.

### Pagination

A list that can grow without bound cannot be returned in one response. Decide
this on day one: adding paging later changes the method's behavior for existing
callers, who silently receive only the first page[^aip158].

**Offset paging** asks for rows by position: "skip 200, give me 100". It is easy
to build, and it lets a client jump to any page[^winand]. It has two flaws.

1. **The pages drift.** Positions are counted from the top on every request. A
   row inserted above the reader pushes everything down, so the next page starts
   with rows already seen; a row removed pulls everything up, so the next page
   skips one[^winand][^slack-pagination].
2. **Depth costs.** The database still has to produce the rows it skips, so a
   large offset is slow[^postgres-limit].

**Cursor paging** — also called _keyset_ or _seek_ paging[^winand-keyset] — asks
by value: "give me the 100 rows after this one". The server uses the last row of
the previous page as the starting point and does not select anything before
it[^winand].

```sql
-- PostgreSQL. Offset: produces 20,100 rows to return 100.
SELECT * FROM orders
ORDER BY created_at DESC, id DESC
LIMIT 100 OFFSET 20000;

-- Cursor: $1 and $2 are created_at and id of the last row already returned.
SELECT * FROM orders
WHERE (created_at, id) < ($1, $2)
ORDER BY created_at DESC, id DESC
LIMIT 100;
```

The `id` in the ordering is not decoration. A cursor has to rest on a unique,
sequential ordering[^slack-pagination]; with `created_at` alone, two rows that
share a timestamp have no defined order, and a page boundary between them loses
or repeats one. With an index on the same columns the database starts reading at
the cursor instead of counting up to it — see
[Database Indexing](./database-indexing.md).

```figure
name: page-drift
alt:
  A list of nine rows, newest first, read three at a time by an offset client
  and a cursor client. Inserting or deleting the top row between fetches makes
  the offset client receive a row twice or skip one, while the cursor client
  receives each row once.
guide:
  - "**Each line** is a row of the list on the server, newest first. `pos` is
    its position right now; it changes when a row above it is inserted or
    deleted."
  - "**The offset and cursor columns** say what that row is to each client:
    `next` is in the page it will fetch next, `read` has been delivered, and
    `new` arrived after the client started, so this pass does not return it."
  - "**`again`** marks a row already delivered that now sits in the next page —
    it is about to arrive twice. **`read ×2`** means it has."
  - "**`missed`**, with a dashed mark, is a row that slid above the offset
    client's position before it was read. It will never be sent."
  - "Try this: fetch one page, insert a row, fetch again — the offset client
    gets id 7 twice. Reset, fetch one page, delete the top row, fetch again — it
    never gets id 6. The cursor column never shows `again` or `missed`."
```

_Figure: An offset names a position, and positions move; a cursor names a row,
and the row stays where it is._

Hand the cursor to the client as an opaque token, not as raw column values.
Callers take apart anything they can read, and once they do, the way you page is
part of your API and cannot change[^aip158].

A cursor is not a snapshot. A row present for the whole traversal is returned
once, but a row edited after it was read is not sent again.

### Retries and idempotency keys

When a call times out, the client cannot tell "the request never arrived" from
"the work was done and the response was lost"[^aws-retries]. For a safe or
idempotent request the answer is to send it again. For a `POST` that creates
something, sending it again may create it twice.

An _idempotency key_ closes the gap. The client generates a unique value — a
random UUID is the usual choice — and sends it with the request, typically in an
`Idempotency-Key` header[^idempotency-draft]. The server stores the key with the
outcome of the first attempt, and answers later attempts that carry the same key
from that record instead of doing the work again[^stripe-idempotency].

```mermaid
flowchart TD
    accTitle: How a server handles a request that carries an idempotency key
    accDescr: The server looks the key up. An unseen key runs the operation and stores the key with the result in one transaction. A seen key with a different payload is rejected, one still being processed gets a conflict, and a finished one gets the stored result again.
    A[Request with key] --> B{Key seen before?}
    B -- no --> C[Run it and store key with result, atomically]
    B -- yes --> D{Same payload?}
    D -- no --> E[422 key reused]
    D -- yes --> F{First attempt finished?}
    F -- no --> G[409 still in progress]
    F -- yes --> H[Return the stored result]
```

_Figure: Only an unseen key does any work. The status codes are the ones the
IETF draft for the header recommends[^idempotency-draft]._

Four details decide whether the key protects anything:

- **Key and effect are written together.** Recording the key and making the
  change must be one atomic step, or a crash between the two leaves a key with
  no order or an order with no key[^aws-idempotency]. That step is a database
  transaction: see [Transactions](./transactions.md).
- **Same key, different request.** A key that arrives with a different payload
  is a client bug, not a retry. Reject it rather than guess which request was
  meant[^aws-idempotency].
- **Keys belong to a caller.** The record is found by caller and key together,
  so two customers who pick the same value do not collide[^aws-idempotency].
- **Keys expire.** The API publishes how long a key is
  remembered[^idempotency-draft]. After that, the same key is a new request.

> [!IMPORTANT]
> The client creates the key once per operation, before the first attempt, and
> reuses it on every retry. A fresh key per attempt protects nothing.

How clients retry is part of the contract as well. A retry spends more of the
server's time to raise one client's chance of success, and when the failure is
overload, retries make it worse. Clients should wait longer after each attempt
and [add randomness to the wait](../reliability/timeouts-and-retries.md#jitter),
so they do not all return at the same moment[^aws-retries].

### Changing the contract

A change is _compatible_ if code written against the old contract keeps working.
In practice that means adding: a new operation, an optional parameter, a field
in a response[^github-versions][^stripe-versioning]. A change is _breaking_ if
it takes away or alters something: removing or renaming a field, changing a
type, making an optional parameter required, adding a validation
rule[^github-versions]. Behavior counts as much as shape — a different default
value breaks callers without changing a single field name[^aip180].

Adding is safe only if clients ignore what they do not recognize:

- **Protocol Buffers** identify fields on the wire by number. Old code ignores
  numbers it does not know, so adding a field is safe; a deleted field's number
  must never be reused[^protobuf].
- **GraphQL** returns only what a query names, so a new field is invisible to
  existing queries — which is why GraphQL services commonly have no versions at
  all[^graphql-schema].
- **JSON over HTTP** has no such rule built in. Write it into the contract, as
  the standard error format does for its own extensions[^rfc9457].

Enumerations are the trap. Adding a value looks additive, and some APIs list it
as non-breaking[^github-versions], yet it breaks any caller whose code handles
every known value and nothing else[^protobuf]. Say in the contract which enums
may grow[^aip180].

When a change has to break, callers choose when to take it, by version. A major
version in the path (`/v1/orders`) is the blunt form: every caller migrates to a
new API. The finer form is dated versions. Stripe names each version by its
release date, pins an account to the version that was current when it first
called, and lets a `Stripe-Version` header override that for one
request[^stripe-versioning]. GitHub's REST API selects a dated version with a
header and supports the previous one for at least 24 months after a new one
appears[^github-versions].

### Errors and rate limits

An error is a response a program has to act on. **The status code** is the layer
every proxy, library, and monitor reads; a client must understand at least its
class — the first digit[^rfc9110].

| Status      | It says                                                                                                                       | Retry?                            |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `400`       | The request is malformed                                                                                                      | No — fix it                       |
| `401`/`403` | [No valid credentials / not allowed](../networking-and-security/authentication-and-authorization.md#two-questions-two-checks) | Not with the same credentials     |
| `404`       | No such resource                                                                                                              | No                                |
| `409`       | Conflicts with the resource's current state                                                                                   | After resolving the conflict      |
| `422`       | Well-formed, but the instructions cannot be run                                                                               | No — fix it                       |
| `429`       | Too many requests in a period of time                                                                                         | Yes, after `Retry-After`          |
| `500`       | The server hit an unexpected condition                                                                                        | Yes, if the request is idempotent |
| `503`       | Overloaded or under maintenance                                                                                               | Yes, later                        |

The meanings are from the specifications[^rfc9110][^rfc6585]; the "Retry?"
column is this handbook's reading of them.

**A machine-readable type** says which problem it is. The standard shape is
_problem details_: a JSON object served as `application/problem+json`, with a
`type` URI that identifies the kind of problem, a `title` that stays the same
for that type, the `status`, a `detail` for people about this occurrence, and
room for extension members[^rfc9457].

```json
{
  "type": "https://api.example.com/problems/insufficient-stock",
  "title": "Not enough stock to fulfil the order.",
  "status": 409,
  "detail": "Item sku_8841 has 2 units left; the order asks for 5.",
  "sku": "sku_8841",
  "available": 2
}
```

Clients branch on `type`, never on the wording of `detail`. Anything a program
needs — here `sku` and `available` — goes in extension members. And the status
in the body must match the status on the wire, because generic HTTP software
acts only on the latter[^rfc9457]. GraphQL is the exception to know: a server
answers `2xx` whenever the response contains any data, even alongside errors, so
a GraphQL client must read the body to learn whether a call
succeeded[^graphql-http].

**A [rate limit](../reliability/rate-limiting.md#rate-limits-and-quotas)**
belongs in the contract because a limit the client cannot see is an outage it
cannot avoid. The signal is `429 Too Many Requests`, which may carry a
`Retry-After` header; the specification leaves it to the server how requests are
counted and who counts as one caller[^rfc6585], so the documentation has to say.
Better still, tell clients before they hit the wall: GitHub's REST API returns
the limit, the requests remaining, and the reset time as headers on every
response[^github-rate-limits].

## Trade-offs

### Which style

|                             | Resource-oriented HTTP                                               | gRPC                                                                   | GraphQL                                                                   |
| --------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| The contract is             | Resources and standard methods                                       | Methods in a service definition                                        | A typed schema that clients query                                         |
| Response shape is chosen by | The server                                                           | The server                                                             | The client, per query                                                     |
| Fits                        | Public APIs; anything reached through browsers, proxies, or caches   | Calls between services you own; streaming                              | Many clients with different read needs over the same data                 |
| Costs                       | A caller gets more than it needs in one call, or needs several calls | Browsers need a translating proxy; callers work through generated code | One backend call per list item unless batched; query cost must be limited |

- **REST's cost is by design.** A uniform interface transfers information in a
  standard form rather than one fitted to each application's needs, and gives up
  some efficiency for it[^fielding].
- **gRPC stops at the browser.** According to a 2019 post on the gRPC blog, the
  HTTP/2 form of the protocol cannot be implemented in a browser, so browser
  clients use the gRPC-Web variant through a proxy[^grpc-web].
- **GraphQL moves work to the server.** Resolving a list naively makes one
  backend request per item — the
  [N+1 problem](../data-and-storage/n-plus-one.md) — and a client can compose a
  query expensive enough to need depth and complexity limits. Because everything
  goes to one endpoint,
  [HTTP caches](../networking-and-security/cdn.md#http-caching-at-the-edge) help
  only when queries are sent with `GET`[^graphql-performance].

The styles combine: gRPC between internal services and resource-oriented HTTP at
the edge is a common arrangement, and GitHub offers both a REST API and a
GraphQL API[^github-rate-limits].

### Offset or cursor

Offset keeps two things a cursor gives up: jumping straight to page _n_, and
paging backwards without reversing every comparison[^winand]. That makes it
acceptable for a short list that changes rarely and is browsed by people who
want page numbers. A cursor is the default for anything a program walks from end
to end. It needs a unique order that does not change, and an index on it.

### Key or natural idempotency

An idempotency key is server-side state: one record per write, kept for the
retention window, written in the same transaction as the change it protects.
Where an operation can be made idempotent by its meaning — a `PUT` to an id the
client chose, "set" instead of "increment" — that is cheaper and cannot expire.

## Failure modes

- **The key that does not protect.** A new key generated for each attempt; a key
  recorded outside the transaction that makes the change[^aws-idempotency]; a
  retry that arrives after the key has expired and is treated as a new
  request[^stripe-idempotency].
- **Retry storms.** A struggling service answers slowly, every client retries at
  once, and the extra load keeps it down after the original cause is gone.
  Backoff and jitter on the client break the loop[^aws-retries].
- **An unstable cursor.** A sort key that is not unique, or that changes (such
  as "last updated"), lets rows cross the cursor while it is in use. They are
  skipped or repeated exactly as with an offset.
- **The silent break.** A change nobody thought of as part of the contract — a
  default, a format, a new enum value — breaks callers who depended on
  it[^aip180].
- **A state change behind a safe method.** `GET /orders/42/cancel` will
  eventually be fetched by something that assumes `GET` is harmless[^rfc9110].
- **Success on the wire, failure in the body.** A `200` whose body says "error"
  is invisible to every retry policy, cache, and dashboard that reads only the
  status code[^rfc9457].

## In practice

- **Stripe** accepts an idempotency key on every `POST`. In its v1 API it saves
  the status code and body of the first request made with a key — including a
  `500` — and returns that to every retry; it rejects a retry whose parameters
  differ from the original; and keys may be removed once they are at least 24
  hours old[^stripe-idempotency].
- **Stripe's versioning**, as described in 2017, had kept every version since
  2011 working through almost a hundred backwards-incompatible changes, by
  keeping one current code path and transforming responses backwards, one
  version at a time[^stripe-versioning].
- **Slack** moved its APIs from offset paging to cursors once lists designed for
  hundreds of records were returning hundreds of thousands[^slack-pagination].
- **AWS** puts a caller-supplied request token into its API contracts; EC2's
  `RunInstances` takes one, and the AWS SDK and CLI generate it automatically
  and reuse it when they retry[^aws-idempotency].

## Worked example

**The situation.** A marketplace is opening an Orders API to the merchants who
sell on it. Each merchant's back-office system will create orders through it,
and a job at each merchant will export the list of unfulfilled orders. The
numbers below are givens of the exercise, not measurements of a real system:

- The largest merchant has 50,000 unfulfilled orders. While its export runs,
  orders keep arriving and being fulfilled — up to one of each for every page
  the job fetches.
- The platform accepts 400,000 order creations a day. In one call in a thousand,
  the client times out although the server has already committed the order.
  Clients retry on a timeout, for up to 48 hours after an outage.

The goal: an export that returns every order once, and a create call that can be
retried without creating a second order.

**Step 1 — Choose the style and name the operations.** The callers are third
parties, in many languages, often behind corporate proxies. That points to
resource-oriented HTTP with JSON: no generated client is required, and
everything in between understands the methods and status codes. The operations
are the ones in the table under
[Resources and operations](#resources-and-operations).

**Step 2 — Page the export with a cursor.** At 100 orders per page the export is
500 requests. A simulation of it under three kinds of write shows what each
paging scheme delivers:

| Writes while the export runs    | Offset: twice | Offset: never | Cursor: twice | Cursor: never |
| ------------------------------- | ------------- | ------------- | ------------- | ------------- |
| None                            | 0             | 0             | 0             | 0             |
| 1 order arrives per page        | 505           | 0             | 0             | 0             |
| 1 order leaves per page         | 0             | 248           | 0             | 0             |
| 1 arrives and 1 leaves per page | 247           | 0             | 0             | 0             |

"Twice" counts extra deliveries of an order; "never" counts orders that were in
the list from start to end and were not delivered. Source:
`scripts/experiments/api-design.mjs`.

Arrivals turn into duplicates and departures into gaps. When both happen they
partly cancel, which is worse than it sounds: the error depends on the mix of
writes, so it cannot be predicted or corrected afterwards. The cursor is exact
in every row. The offset export is also slow — its last page makes the database
walk all 50,000 index entries to return 100:

```chart
type: line
title: Index entries read to serve one page of the export
subtitle: 50,000 orders, 100 per page, no writes during the run
labels: [1, 100, 200, 300, 400, 500]
xLabel: Page number (the first step is 99 pages, the rest are 100)
yLabel: Index entries read
series:
  - name: Offset
    values: [100, 10000, 20000, 30000, 40000, 50000]
  - name: Cursor
    values: [100, 100, 100, 100, 100, 100]
source:
  Model, `scripts/experiments/api-design.mjs` — a scan in sort order, in which
  an offset page walks every entry before it.
```

_Figure: Each offset page costs more than the one before; every cursor page
costs the same._

Over the whole export the offset client reads 12,525,000 index entries and the
cursor client 50,000 — about 250 times fewer. So the list is ordered by
`(created_at, id)`, newest first, and the cursor is an opaque token that encodes
the last pair returned.

**Step 3 — Make create safe to retry.** 400,000 creations a day × 1 in 1,000 is
400 calls a day in which the order exists and the client does not know it. Every
one is retried. Without a key, each retry creates a second order: 400 duplicate
orders a day. So `POST /orders` requires an `Idempotency-Key` header, and
answers `400` without one[^idempotency-draft].

```figure
name: retry-ledger
alt:
  A client sends the same create-order request up to four times. The reader
  chooses whether each attempt is delivered, loses its request, or loses its
  response, and whether it carries an idempotency key. Without a key, every
  attempt that reaches the server creates another order; with a key, only the
  first one does.
guide:
  - "**Each numbered band** is one attempt at the same checkout. The upper arrow
    is the request, the lower one the response."
  - "**An arrow that stops at a cross** is a message the network lost. The
    client cannot tell a lost request from a lost response — both are a
    timeout."
  - "**A filled square** beside the server is the order the checkout wanted.
    **A dashed square** is an extra order created by a retry."
  - "**`(replay)`** on a response means the server recognized the key, created
    nothing, and sent the stored answer again."
  - "**Next attempt** sets what the network does to the next request you send.
    **Idempotency key** makes every attempt carry the same key, and restarts the
    run."
  - "Try this: send twice with the response lost — two orders. Turn the key on
    and do the same — one order, and the second response is a replay."
```

_Figure: Without a key the server counts attempts; with one it counts
checkouts._

**Step 4 — Size the key store and check its expiry.** There is one record per
creation. Assume about 1 KB each for the key, a hash of the payload, and the
stored response — another given. With keys kept for 24 hours that is 400,000
records, or 400 MB. But clients retry for up to 48 hours: a retry in hour 30
arrives with a key the server has forgotten and creates a second order, the very
failure the key was meant to prevent. Retention has to exceed the longest retry
the contract allows. Keep keys for 72 hours — 3 × 400 MB = 1.2 GB — publish that
number, and tell clients to stop retrying after 48.

**Step 5 — Name what the contract did not solve.**

- The export is not a snapshot. An order edited after its page was read is not
  sent again, and orders that arrive during the run wait for the next one. A
  merchant who needs a consistent picture needs a different operation: an export
  built by the server at one point in time, or a feed of changes.
- The key works only if the server writes the key and the order in one
  transaction — the API promises it, [Transactions](./transactions.md) deliver
  it. And one key covers one call: a checkout that spans several services needs
  each step to be idempotent on its own.

**The result.** A resource-oriented HTTP API whose list is paged by cursor —
about 500 requests of 100 index entries each, every order delivered once — and
whose create call takes an idempotency key remembered for 72 hours, so that 400
ambiguous timeouts a day produce no duplicate orders.

## In an interview

**Bring it up when** you sketch the API, straight after the requirements and
before any boxes are drawn. Two operations usually need a second sentence: the
write that must not happen twice, and the list that can grow without bound.

**Say it in one breath:** "Creating an order is a `POST` with an idempotency
key, so a client that times out can retry without creating a second one; listing
orders is cursor-paginated, because the list is long and changes while it is
being read."

**Then name the cost you are accepting:** the server stores every key with its
result for the retention window, clients cannot jump to page 37, and every field
published is one that has to be kept.

**Expect these follow-ups:**

- Where is the key stored, and what if the server crashes between saving the
  order and saving the key?
- Two requests with the same key arrive at the same moment. What does each get
  back?
- What is in the cursor, and what happens to it if you later change the sort
  order?
- You need to rename a field. How do you ship that without breaking callers?
- Why REST here and not gRPC or GraphQL? (Answer from who the callers are, not
  from which is newer.)

## Self-check

<details>
<summary>A client's <code>POST /payments</code> times out. What does the client know, and what has to be true of the API for a retry to be safe?</summary>

It knows nothing about the outcome: the request may never have arrived, or the
payment may have been made and the response lost. A retry is safe only if the
client sends the same idempotency key as on the first attempt and the server
recorded that key in the same transaction as the payment, so the second attempt
gets the stored result instead of a second payment.

</details>

<details>
<summary>A feed shows 10 posts per page using an offset. A user loads page 1, three new posts are published, and the user loads page 2. What do they see — and what if three posts from page 1 had been deleted instead?</summary>

After three inserts everything has moved down three positions, so page 2 starts
with the last three posts of page 1 again. After three deletions everything has
moved up three, so the three posts that should have opened page 2 now sit inside
page 1's range and are never shown. A cursor avoids both, because "after post X"
does not depend on how many rows sit above X.

</details>

<details>
<summary>Why does a cursor need a unique sort key, and what goes wrong with <code>created_at</code> alone?</summary>

The cursor means "everything that sorts after this value". If several rows share
the value, a page can end in the middle of them, and the next page — which
starts strictly after the value — skips the rest. Adding a unique column such as
the id as a tiebreaker gives every row its own place in the order.

</details>

<details>
<summary>Which of these can break an existing client: adding an optional response field, adding a value to an enum in a response, changing a default page size, making an optional parameter required?</summary>

The last three. A required parameter rejects requests that used to succeed. A
changed default changes behavior for every caller who relied on it. A new enum
value breaks clients that handle a fixed set of values and fail on anything
else. A new optional response field is safe only if clients ignore fields they
do not know, which the contract should state.

</details>

## Related

- [Networking Essentials](./networking-essentials.md) — the transport under the
  contract: connections, HTTP versions, and where requests get lost.
- [Transactions](./transactions.md) — the atomic write that makes an idempotency
  key trustworthy.
- [Database Indexing](./database-indexing.md) — why a cursor page is cheap only
  when an index matches its sort order.
- [Data Modeling](./data-modeling.md) — the storage schema behind the resources,
  and why the two should not mirror each other.
- [Caching](./caching.md) — what safe, repeatable reads make possible once
  responses can be reused.
- [Timeouts, Retries, and Jitter](../reliability/timeouts-and-retries.md) — the
  client side of a retry: how long to wait, how often, and when to stop.
- [Rate Limiting and Load Shedding](../reliability/rate-limiting.md) — how the
  server decides when to answer `429`, and what it counts.
- [The N+1 Problem](../data-and-storage/n-plus-one.md) — the per-item backend
  calls a list or a GraphQL query makes unless it batches them.

## Sources

[^rfc9110]:
    Fielding, Nottingham, Reschke (eds.). "HTTP Semantics." RFC 9110,
    IETF, 2022. Sections 9.2 and 15.
    <https://www.rfc-editor.org/rfc/rfc9110.html>

[^rfc5789]:
    Dusseault, Snell. "PATCH Method for HTTP." RFC 5789, IETF, 2010.
    <https://www.rfc-editor.org/rfc/rfc5789.html>

[^rfc9457]:
    Nottingham, Wilde, Dalal. "Problem Details for HTTP APIs." RFC 9457,
    IETF, 2023. <https://www.rfc-editor.org/rfc/rfc9457.html>

[^rfc6585]:
    Nottingham, Fielding. "Additional HTTP Status Codes." RFC 6585, IETF, 2012.
    <https://www.rfc-editor.org/rfc/rfc6585.html>

[^idempotency-draft]:
    Jena, Dalal, Tishkin. "The Idempotency-Key HTTP Header Field." IETF
    Internet-Draft `draft-ietf-httpapi-idempotency-key-header-08`, 2026. A work
    in progress, not a standard.
    <https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/>

[^fielding]:
    Fielding. "Architectural Styles and the Design of Network-based Software
    Architectures", chapter 5. Doctoral dissertation, University of California,
    Irvine, 2000.
    <https://ics.uci.edu/~fielding/pubs/dissertation/rest_arch_style.htm>

[^aip121]:
    Google. "AIP-121: Resource-oriented design." API Improvement Proposals.
    <https://google.aip.dev/121>

[^aip136]:
    Google. "AIP-136: Custom methods." API Improvement Proposals.
    <https://google.aip.dev/136>

[^aip158]:
    Google. "AIP-158: Pagination." API Improvement Proposals.
    <https://google.aip.dev/158>

[^aip180]:
    Google. "AIP-180: Backwards compatibility." API Improvement Proposals.
    <https://google.aip.dev/180>

[^grpc-concepts]:
    gRPC Authors. "Core concepts, architecture and lifecycle." gRPC
    documentation. <https://grpc.io/docs/what-is-grpc/core-concepts/>

[^grpc-web]:
    Brandhorst. "The state of gRPC in the browser." gRPC blog, 2019.
    <https://grpc.io/blog/state-of-grpc-web/>

[^protobuf]:
    Google. "Language Guide (proto 3)." Protocol Buffers documentation.
    <https://protobuf.dev/programming-guides/proto3/>

[^graphql-http]:
    GraphQL Foundation. "Serving over HTTP." GraphQL documentation.
    <https://graphql.org/learn/serving-over-http/>

[^graphql-schema]:
    GraphQL Foundation. "Schema Design." GraphQL documentation.
    <https://graphql.org/learn/schema-design/>

[^graphql-performance]:
    GraphQL Foundation. "Performance." GraphQL documentation.
    <https://graphql.org/learn/performance/>

[^stripe-idempotency]:
    Stripe. "Idempotent requests." Stripe API reference.
    <https://docs.stripe.com/api/idempotent_requests>

[^stripe-versioning]:
    Leach. "APIs as infrastructure: future-proofing Stripe with versioning."
    Stripe blog, 2017. <https://stripe.com/blog/api-versioning>

[^postgres-limit]:
    PostgreSQL Global Development Group. "LIMIT and OFFSET." PostgreSQL 18
    documentation, section 7.6.
    <https://www.postgresql.org/docs/current/queries-limit.html>

[^winand]:
    Winand. "Paging Through Results." Use The Index, Luke.
    <https://use-the-index-luke.com/sql/partial-results/fetch-next-page>

[^winand-keyset]:
    Winand. "We need tool support for keyset pagination." Use The Index, Luke,
    2014, updated 2023. <https://use-the-index-luke.com/no-offset>

[^slack-pagination]:
    Hahn. "Evolving API Pagination at Slack." Slack Engineering, 2017.
    <https://slack.engineering/evolving-api-pagination-at-slack/>

[^github-versions]:
    GitHub. "API Versions." GitHub REST API documentation.
    <https://docs.github.com/en/rest/about-the-rest-api/api-versions>

[^github-rate-limits]:
    GitHub. "Rate limits for the REST API." GitHub REST API documentation.
    <https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api>

[^aws-idempotency]:
    Featonby. "Making retries safe with idempotent APIs." Amazon Builders'
    Library.
    <https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/>

[^aws-retries]:
    Brooker. "Timeouts, retries, and backoff with jitter." Amazon Builders'
    Library.
    <https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/>
