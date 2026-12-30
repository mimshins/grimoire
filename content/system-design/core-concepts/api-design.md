---
title: API Design
summary:
  The contract between a client and a service. It says which operations exist,
  what a retry does, how lists are paged, and how to change it without breaking
  callers.
type: concept
status: reviewed
tags: [api, http, pagination, idempotency, distributed-systems]
last-verified: 2026-12-30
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
- Choose the style from who calls you. Use resource-oriented HTTP ("REST") for
  outside callers and anything a browser or cache touches. Use gRPC between your
  own services, and GraphQL when many different clients read one graph of data.
- The network can lose a response after the server does the work. By definition,
  you can repeat reads, `PUT`, and `DELETE`. You can repeat a `POST` only when
  the client sends an **idempotency key** and the server remembers it.
- Page lists with a **cursor** ("continue after the last row I saw"), not an
  offset. Offsets repeat and skip rows when the list changes, and each page
  costs more than the one before.
- Change the contract by adding. If you remove, rename, or change the meaning of
  anything, you break callers and need a version. Errors and rate limits are
  part of the contract too.

## Why it matters

The owners of a service can rewrite its internal code whenever they like. They
cannot do that with the interface it exposes, because other people write code
against it. An API is a contract that you cannot change without considerable
cooperation and effort[^stripe-versioning]. Callers come to depend on behavior
as well as on names and types, including behavior nobody documented[^aip180].

Three things go wrong at this boundary, and none of them is a bug in anyone's
code:

- **A response is lost.** A client asks to create an order and the connection
  drops before the answer arrives. A
  [timeout](../reliability/timeouts-and-retries.md#timeouts) does not mean the
  work did not happen[^aws-retries]. If the client retries, the customer may pay
  twice. If it does not, the order may not exist.
- **A list moves under its reader.** A client reads a list a page at a time
  while other writes add and remove rows. With the common way of paging, it
  receives some rows twice and never receives others[^slack-pagination].
- **A field is renamed.** Every caller that reads the old name stops
  working[^stripe-versioning].

You decide each outcome when you write the contract, not when you implement the
server. [Networking Essentials](./networking-essentials.md) covers how bytes
move underneath: connections, HTTP versions, and encodings.

## How it works

### Three styles of contract

A style decides what the unit of the contract is: a resource, a procedure, or a
query.

**REST** makes the unit a _resource_: anything that you can name, such as an
order or a collection of orders. Every resource has an identifier. Clients read
and change it by exchanging representations of it through one uniform interface.
Every request carries all the information needed to understand it, so the server
keeps no session between calls[^fielding]. In everyday use "REST" means this
resource-oriented core: named resources, a few standard methods, and stateless
requests. Google's API guidance has similar principles, and says that most of
them are common to recent public HTTP APIs[^aip121].

**RPC** makes the unit a _procedure_. In gRPC, a service is a list of methods
with typed request and response messages. By default you write them in Protocol
Buffers, and tooling generates client and server code from that definition. A
method can also stream in either direction, and a client can set a
[deadline](../reliability/timeouts-and-retries.md#deadline-propagation) after
which the call fails[^grpc-concepts].

**GraphQL** makes the unit a _query_. The service publishes a typed schema at a
single endpoint. The client sends a query that names the fields it wants and
gets back only those[^graphql-http][^graphql-schema].

A merchant's program needs the status and total of order 42. With REST it sends
`GET /orders/42` and gets the order as the server chose to represent it. With
gRPC it calls a method such as `GetOrder` and gets the typed message from the
definition. With GraphQL it sends `{ order(id: 42) { status total } }` and gets
those two fields. To tell the styles apart, ask what the caller names: a thing,
a method, or the fields it wants.

### Resources and operations

Start from the nouns: the resources, how they nest, and what each one looks
like. Then give each resource as few verbs as possible. Prefer the standard ones
(list, get, create, update, delete), because their meaning is the same
everywhere[^aip121][^aip136].

| Operation           | Request                             | What it promises                           |
| ------------------- | ----------------------------------- | ------------------------------------------ |
| List orders         | `GET /orders?limit=100&after=…`     | Changes nothing                            |
| Read one order      | `GET /orders/{id}`                  | Changes nothing                            |
| Create an order     | `POST /orders`                      | Creates one. The server chooses the id     |
| Replace the address | `PUT /orders/{id}/shipping-address` | Sets it to exactly what was sent           |
| Cancel an order     | `POST /orders/{id}:cancel`          | An action that does not fit the five verbs |

Cancelling is a state change with rules of its own, not an update. Model it as a
_custom method_, which is a verb after a colon that you send with `POST`. Do not
force it into a standard method whose meaning it does not have[^aip136].

Resources are what callers work with, not the tables behind them. How you store
the data is a separate decision, and [Data Modeling](./data-modeling.md) covers
it.

### What a method promises

HTTP methods carry two promises. A method is _safe_ if the client is asking for
no change of state: it is essentially read-only. A method is _idempotent_ if the
intended effect of several identical requests is the same as the effect of
one[^rfc9110].

| Method        | Safe | Idempotent |
| ------------- | ---- | ---------- |
| `GET`, `HEAD` | Yes  | Yes        |
| `PUT`         | No   | Yes        |
| `DELETE`      | No   | Yes        |
| `POST`        | No   | No         |
| `PATCH`       | No   | No         |

The first four rows are from the HTTP specification[^rfc9110], and the last row
is from the specification that defines `PATCH`[^rfc5789]. These are promises to
everything between the client and the server, which is why they matter:

- The specification marks methods as safe so that automated software, such as
  crawlers and prefetchers, may call them freely[^rfc9110]. If a `GET` changes
  state, software that was told it could not hurt anything will trigger that
  change.
- A client can repeat an idempotent request automatically when the connection
  fails before it reads the response. It should not repeat a non-idempotent one
  unless it knows that the repeat is safe. A
  [proxy](../core-technologies/api-gateway.md#gateway-balancer-proxy-mesh) must
  never do so[^rfc9110].
- Idempotent describes the intended effect, not the response[^rfc9110]. A second
  `DELETE` may answer "not found", but the resource is gone either way.

The method is only the label. Suppose the quantity is 2, and a client that lost
the response sends its request again. "Set the quantity to 3" leaves 3 after
both requests, so you can repeat it. "Add 1 to the quantity" leaves 4, so you
cannot. That holds whatever method carries each one.

### Pagination

You cannot return a list that grows without bound in one response. Decide this
on day one. If you add paging later, you change the method's behavior for
existing callers, who silently receive only the first page[^aip158].

**Offset paging** asks for rows by position: "skip 200, give me 100". It is easy
to build, and it lets a client jump to any page[^winand]. It has two flaws.

1. **The pages drift.** The server counts positions from the top on every
   request. A row inserted above the reader pushes everything down, so the next
   page starts with rows already seen. A row removed pulls everything up, so the
   next page skips one[^winand][^slack-pagination].
2. **Depth costs.** The database still has to produce the rows it skips, so a
   large offset is slow[^postgres-limit].

**Cursor paging**, also called _keyset_ or _seek_ paging[^winand-keyset], asks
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
sequential ordering[^slack-pagination]. With `created_at` alone, two rows that
share a timestamp have no defined order, and a page boundary between them loses
or repeats one. If two orders arrive at 09:14:05 and the page ends after the
first, the next page asks for orders before 09:14:05. The second order is never
sent. With an index on the same columns, the database starts reading at the
cursor instead of counting up to it. See
[Database Indexing](./database-indexing.md).

```figure
name: page-drift
alt:
  An offset client and a cursor client read a list of nine rows, newest first,
  three at a time. The top row is inserted or deleted between fetches. The
  offset client then receives a row twice or skips one, while the cursor client
  receives each row once.
guide:
  - "**Each line** is a row of the list on the server, newest first. `pos` is
    its position right now, which changes when a row above it is inserted or
    deleted."
  - "**The offset and cursor columns** say what that row is to each client.
    `next` is in the page it will fetch next, and `read` has been delivered.
    `new` arrived after the client started, so this pass does not return it."
  - "**`again`** marks a row already delivered that now sits in the next page,
    so it is about to arrive twice. **`read ×2`** means it has."
  - "**`missed`**, with a dashed mark, is a row that slid above the offset
    client's position before it was read. It will not be sent, unless an insert
    pushes it back down."
  - "Try this: fetch one page, insert a row, and fetch again. The offset client
    gets id 7 twice. Reset, fetch one page, delete the top row, and fetch again.
    It never gets id 6. The cursor column never shows `again` or `missed`."
```

_Figure: An offset names a position, and positions move. A cursor names a row,
and the row stays where it is._

Watch id 6 in the figure. After the first page of 9, 8, and 7, it is at position
3, where the offset client will continue. Delete id 9, and id 6 moves up to
position 2. The offset client still asks from position 3, so it gets 5, 4,
and 3. Every response looks normal, so nothing tells it that a row is missing.
The cursor client asks for the rows after id 7 and gets 6, 5, and 4.

Hand the cursor to the client as an opaque token, not as raw column values.
Callers take apart anything they can read. Once they do, the way you page is
part of your API, and you cannot change it[^aip158].

A cursor is not a snapshot. The client receives each row that stays present for
the whole traversal once. If someone edits a row after the client reads it, the
client does not receive it again.

### Retries and idempotency keys

When a call times out, the client cannot tell "the request never arrived" from
"the work was done and the response was lost"[^aws-retries]. For a safe or
idempotent request, the client can send it again. For a `POST` that creates
something, sending it again may create it twice.

An _idempotency key_ closes the gap. The client generates a unique value,
usually a [random UUID](../data-and-storage/unique-id-generation.md#uuids). The
client sends the value with the request, typically in an `Idempotency-Key`
header[^idempotency-draft]. The server stores the key with the outcome of the
first attempt. It answers later attempts that carry the same key from that
record instead of doing the work again[^stripe-idempotency].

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

A merchant's request arrives with the key `k-81`. The server has not seen that
key, so it creates order 42 and stores the key with the answer. Then the answer
is lost. The retry carries `k-81` and the same payload, and the first attempt is
finished, so the client gets the stored answer for order 42. Without the key,
the retry would look like a new request and create order 43. A retry that
arrives while the first attempt is still running gets `409`, because there is no
result to return yet.

Four details decide whether the key protects anything:

- **Key and effect are written together.** The server must record the key and
  make the change in one atomic step. Otherwise a crash between the two leaves a
  key with no order or an order with no key[^aws-idempotency]. In the first
  case, the server has seen the key, so it does not run the retry, and the order
  never exists. In the second, the retry creates the order again. The atomic
  step is a database transaction: see [Transactions](./transactions.md). Until
  it commits, a second request cannot see the key. To answer `409`, the server
  also needs a lock on the key that the second request can test.
- **Same key, different request.** A key that arrives with a different payload
  is a client bug, not a retry. Reject it rather than guess which request the
  client meant[^aws-idempotency].
- **Keys belong to a caller.** The server finds the record by caller and key
  together, so two customers who pick the same value do not
  collide[^aws-idempotency].
- **Keys expire.** The API publishes how long it remembers a
  key[^idempotency-draft]. After that, the same key is a new request.

> [!IMPORTANT]
> The client creates the key once per operation, before the first attempt, and
> reuses it on every retry. A fresh key per attempt protects nothing.

How clients retry is part of the contract as well, because retries make an
overload worse[^aws-retries]. Say how long to wait between attempts. See
[Timeouts, Retries, and Jitter](../reliability/timeouts-and-retries.md#jitter).

### Changing the contract

A change is _compatible_ if code written against the old contract keeps working.
In practice that means adding: a new operation, an optional parameter, a field
in a response[^github-versions][^stripe-versioning]. A change is _breaking_ if
it takes away or alters something. Examples are:

- removing or renaming a field
- changing a type
- making an optional parameter required
- adding a validation rule[^github-versions]

Behavior counts as much as shape. A different default value breaks callers
without changing a single field name[^aip180].

Adding is safe only if clients ignore what they do not recognize:

- **Protocol Buffers** identify fields on the wire by number. Old code ignores
  numbers it does not know, so adding a field is safe. Never reuse the number of
  a deleted field[^protobuf].
- **GraphQL** returns only what a query names, so existing queries never see a
  new field. That is why GraphQL services commonly have no versions at
  all[^graphql-schema].
- **JSON over HTTP** has no such rule built in. Write it into the contract, as
  the standard error format does for its own extensions[^rfc9457].

Enumerations are the trap. Adding a value looks additive, and some APIs list it
as non-breaking[^github-versions]. Yet it breaks any caller whose code handles
every known value and nothing else[^protobuf]. A merchant's import accepts
`paid`, `shipped`, and `cancelled`, and stops on anything else. It fails on the
first order that you mark `on_hold`. Say in the contract which enums may
grow[^aip180].

When a change has to break, versions let callers choose when to take it. A major
version in the path (`/v1/orders`) is the blunt form, because every caller
migrates to a new API. The finer form is dated versions. Stripe names each
version by its release date, and since 2024 adds a release name[^stripe-api]. It
pins an account to the version that was current when the account first called,
and a `Stripe-Version` header can override that for one
request[^stripe-versioning]. GitHub's REST API selects a dated version with a
header. It supports the previous version for at least 24 months after a new one
appears[^github-versions].

### Errors and rate limits

An error is a response a program has to act on. **The status code** is the layer
every proxy, library, and monitor reads. A client must understand at least its
class, which is the first digit[^rfc9110].

| Status      | It says                                                                                                                       | Retry?                            |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `400`       | The request is malformed                                                                                                      | No, fix it                        |
| `401`/`403` | [No valid credentials / not allowed](../networking-and-security/authentication-and-authorization.md#two-questions-two-checks) | Not with the same credentials     |
| `404`       | No such resource                                                                                                              | No                                |
| `409`       | Conflicts with the resource's current state                                                                                   | After resolving the conflict      |
| `422`       | Well-formed, but the server cannot run the instructions                                                                       | No, fix it                        |
| `429`       | Too many requests in a period of time                                                                                         | Yes, after `Retry-After`          |
| `500`       | The server hit an unexpected condition                                                                                        | Yes, if the request is idempotent |
| `503`       | Overloaded or under maintenance                                                                                               | Yes, later                        |

The meanings are from the specifications[^rfc9110][^rfc6585]. The "Retry?"
column is this handbook's reading of them.

**A machine-readable type** says which problem it is. The standard shape is
_problem details_, a JSON object served as `application/problem+json`[^rfc9457].
Its main members are:

- a `type` URI that identifies the kind of problem
- a `title` that stays the same for that type
- the `status`
- a `detail` for people about this occurrence
- room for extension members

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

Clients should branch on `type`, not on the wording of `detail`. Anything a
program needs, here `sku` and `available`, goes in extension members. And the
status in the body must match the status on the wire, because generic HTTP
software acts only on the latter[^rfc9457]. GraphQL is the exception to know. A
server answers `2xx` whenever the response contains any data, even alongside
errors. So a GraphQL client must read the body to learn whether a call
succeeded[^graphql-http].

**A [rate limit](../reliability/rate-limiting.md#rate-limits-and-quotas)**
belongs in the contract because a limit the client cannot see is an outage it
cannot avoid. Document who counts as one caller, and see
[Telling the client](../reliability/rate-limiting.md#telling-the-client) for
what a `429` carries. Better still, warn clients early: GitHub's REST API
returns the limit, the requests remaining, and the reset time as headers on
every response[^github-rate-limits].

## Trade-offs

### Which style

|                             | Resource-oriented HTTP                                               | gRPC                                                                       | GraphQL                                                                    |
| --------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| The contract is             | Resources and standard methods                                       | Methods in a service definition                                            | A typed schema that clients query                                          |
| Response shape is chosen by | The server                                                           | The server                                                                 | The client, per query                                                      |
| Fits                        | Public APIs, and anything reached via browsers, proxies, or caches   | Calls between services you own, and streaming                              | Many clients with different read needs over the same data                  |
| Costs                       | A caller gets more than it needs in one call, or needs several calls | Browsers need a translating proxy, and callers work through generated code | One backend call per list item unless batched, and query cost needs limits |

- **REST's cost is by design.** A uniform interface transfers information in a
  standard form rather than one fitted to each application's needs, and gives up
  some efficiency for it[^fielding].
- **gRPC stops at the browser.** According to a 2019 post on the gRPC blog, you
  cannot implement the HTTP/2 form of the protocol in a browser. So browser
  clients use the gRPC-Web variant through a proxy[^grpc-web].
- **GraphQL moves work to the server.** A naive resolver for a list makes one
  backend request per item. This is the
  [N+1 problem](../data-and-storage/n-plus-one.md). A client can also compose a
  query expensive enough to need depth and complexity limits. Because everything
  goes to one endpoint,
  [HTTP caches](../networking-and-security/cdn.md#http-caching-at-the-edge) help
  only when clients send queries with `GET`[^graphql-performance].

The styles combine. A common arrangement is gRPC between internal services and
resource-oriented HTTP at the edge. GitHub offers both a REST API and a GraphQL
API[^github-rate-limits].

### Offset or cursor

Offset keeps two things a cursor gives up: jumping straight to page _n_, and
paging backwards without reversing every comparison[^winand]. That makes it
acceptable for a short list that changes rarely, where people browse and want
page numbers. A cursor is the default for anything a program walks from end to
end. It needs a unique order that does not change, and an index on it.

### Key or natural idempotency

An idempotency key is server-side state. The server keeps one record per write
for the retention window, and writes it in the same transaction as the change it
protects. Sometimes you can make an operation idempotent by its meaning, with a
`PUT` to an id the client chose, or with "set" instead of "increment". That is
cheaper and cannot expire. Prefer it when the client can state the result it
wants. Use a key when the request creates something and the server chooses the
id.

## Failure modes

- **The key that does not protect.** The customer can then pay twice. This
  happens in three ways. The client generates a new key for each attempt. The
  server records the key outside the transaction that makes the
  change[^aws-idempotency]. Or a retry arrives after the key expired, and the
  server treats it as a new request[^stripe-idempotency].
- **Retry storms.** A struggling service answers slowly, every client retries at
  once, and the extra load keeps it down after the original cause is gone.
  Backoff, jitter, and a limit on retries at the client reduce that
  load[^aws-retries].
- **An unstable cursor.** A sort key that is not unique, or that changes (such
  as "last updated"), lets rows cross the cursor while a client uses it. The
  client skips or repeats them exactly as with an offset.
- **The silent break.** A change nobody thought of as part of the contract — a
  default, a format, a new enum value — breaks callers who depended on
  it[^aip180].
- **A state change behind a safe method.** Something that assumes `GET` is
  harmless will eventually fetch `GET /orders/42/cancel`[^rfc9110].
- **Success on the wire, failure in the body.** A `200` whose body says "error"
  is invisible to every retry policy, cache, and dashboard that reads only the
  status code[^rfc9457].

## In practice

- **Stripe** accepts an idempotency key on every `POST` in its v1 API. It saves
  the status code and body of the first request made with a key, including a
  `500`, and returns that result to every retry. It saves nothing when the
  parameters fail validation or a concurrent request conflicts. It rejects a
  retry whose parameters differ from the original. It removes keys after they
  are at least 24 hours old[^stripe-idempotency].
- **Stripe's versioning**, as described in 2017, had kept every version since
  2011 working through almost a hundred backwards-incompatible changes. It did
  this by keeping one current code path and transforming responses backwards,
  one version at a time[^stripe-versioning].
- **Slack** added cursor paging to its APIs once lists designed for hundreds of
  records were returning hundreds of thousands[^slack-pagination].
- **AWS** puts a caller-supplied request token into its API contracts. EC2's
  `RunInstances` takes one, and the AWS SDK and CLI generate it automatically
  and reuse it when they retry[^aws-idempotency].

## Worked example

**The situation.** A marketplace is opening an Orders API to the merchants who
sell on it. Each merchant's back-office system will create orders through it,
and a job at each merchant will export the list of unfulfilled orders. The
numbers below are givens of the exercise, not measurements of a real system:

- The largest merchant has 50,000 unfulfilled orders. While its export runs,
  orders keep arriving, and the merchant keeps fulfilling them. For every page
  the job fetches, up to one order arrives and up to one is fulfilled.
- The platform accepts 400,000 order creations a day. In one call in a thousand,
  the client times out although the server already committed the order. Clients
  retry on a timeout, for up to 48 hours after an outage.

The goal: an export that returns every order once, and a create call that can be
retried without creating a second order.

**Step 1 — Choose the style and name the operations.** The callers are third
parties, in many languages, often behind corporate proxies. That points to
resource-oriented HTTP with JSON. Callers need no generated client, and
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

"Twice" counts extra deliveries of an order. "Never" counts orders that were in
the list from start to end that the client did not receive. Source:
`scripts/experiments/api-design.ts`.

Arrivals turn into duplicates and departures into gaps. When both happen they
partly cancel, which is worse than it sounds. The error depends on the mix of
writes, so you cannot predict it or correct it afterwards. The cursor is exact
in every row. The offset export is also slow. Its last page makes the database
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
  Model, `scripts/experiments/api-design.ts` — a scan in sort order, in which
  an offset page walks every entry before it.
```

_Figure: Each offset page costs more than the one before, while every cursor
page costs the same._

Over the whole export the offset client reads 12,525,000 index entries and the
cursor client 50,000, which is about 250 times fewer. So order the list by
`(created_at, id)`, newest first. The cursor is an opaque token that encodes the
last pair returned.

**Step 3 — Make create safe to retry.** 400,000 creations a day × 1 in 1,000 is
400 calls a day in which the order exists and the client does not know it. The
client retries every one. Without a key, each retry creates a second order: 400
duplicate orders a day. So `POST /orders` requires an `Idempotency-Key` header,
and answers `400` without one[^idempotency-draft].

```figure
name: retry-ledger
alt:
  A client sends the same create-order request up to four times. The reader
  chooses whether each attempt is delivered, loses its request, or loses its
  response, and whether it carries an idempotency key. Without a key, every
  attempt that reaches the server creates another order. With a key, only the
  first one does.
guide:
  - "**Each numbered band** is one attempt at the same checkout. The upper arrow
    is the request, the lower one the response."
  - "**An arrow that stops at a cross** is a message the network lost. The
    client cannot tell a lost request from a lost response, because both are a
    timeout."
  - "**A filled square** beside the server is the order the checkout wanted.
    **A dashed square** is an extra order created by a retry."
  - "**`(replay)`** on a response means the server recognized the key, created
    nothing, and sent the stored answer again."
  - "**Next attempt** sets what the network does to the next request you send.
    **Idempotency key** makes every attempt carry the same key, and restarts the
    run."
  - "Try this: send twice with the response lost, and you get two orders. Turn
    the key on and do the same. You get one order, and the second response is a
    replay."
```

_Figure: Without a key the server counts attempts. With one, it counts
checkouts._

**Step 4 — Size the key store and check its expiry.** There is one record per
creation. Assume about 1 KB each for the key, a hash of the payload, and the
stored response, which is another given. If the server keeps keys for 24 hours,
that is 400,000 records, or 400 MB. But clients retry for up to 48 hours. A
retry in hour 30 arrives with a key the server forgot, and creates a second
order. That is the failure the key was meant to prevent. Retention has to exceed
the longest retry the contract allows. Keep keys for 72 hours, which is 3 × 400
MB = 1.2 GB. Publish that number, and tell clients to stop retrying after 48.

**Step 5 — Name what the contract did not solve.**

- The export is not a snapshot. If an order changes after the server reads its
  page, the client does not receive it again. Orders that arrive during the run
  wait for the next one. A merchant who needs a consistent picture needs a
  different operation. That could be an export that the server builds at one
  point in time, or a feed of changes.
- The key works only if the server writes the key and the order in one
  transaction. The API promises it, and [Transactions](./transactions.md)
  deliver it. And one key covers one call. A checkout that spans several
  services needs each step to be idempotent on its own.

**The result.** You get a resource-oriented HTTP API with a list paged by
cursor. That is about 500 requests of 100 index entries each, and every order
arrives once. Its create call takes an idempotency key that the server remembers
for 72 hours. So 400 ambiguous timeouts a day produce no duplicate orders.

## In an interview

**Bring it up when** you sketch the API, straight after the requirements and
before you draw any boxes. Two operations usually need a second sentence: the
write that must not happen twice, and the list that can grow without bound.

**Say it in one breath:** "Creating an order is a `POST` with an idempotency
key. So a client that times out can retry without creating a second one. Listing
orders is cursor-paginated, because the list is long and changes while it is
being read."

**Then name the cost you are accepting.** The server stores every key with its
result for the retention window. Clients cannot jump to page 37. And you have to
keep every field that you publish.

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

It knows nothing about the outcome. The request may never have arrived, or the
server may have made the payment and the response got lost. A retry is safe only
if the client sends the same idempotency key as on the first attempt. The server
must also have recorded that key in the same transaction as the payment. Then
the second attempt gets the stored result instead of a second payment.

</details>

<details>
<summary>A feed shows 10 posts per page using an offset. A user loads page 1, three new posts are published, and the user loads page 2. What do they see — and what if three posts from page 1 had been deleted instead?</summary>

After three inserts everything moved down three positions, so page 2 starts with
the last three posts of page 1 again. After three deletions everything moved up
three. The three posts that should have opened page 2 now sit inside page 1's
range, so the user never sees them. A cursor avoids both, because "after post X"
does not depend on how many rows sit above X.

</details>

<details>
<summary>Why does a cursor need a unique sort key, and what goes wrong with <code>created_at</code> alone?</summary>

The cursor means "everything that sorts after this value". If several rows share
the value, a page can end in the middle of them. The next page starts strictly
after the value, so it skips the rest. Adding a unique column such as the id as
a tiebreaker gives every row its own place in the order.

</details>

<details>
<summary>Which of these changes can break an existing client? Think of a new optional response field, a new enum value in a response, a changed default page size, and a newly required parameter.</summary>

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
- [News Feed](../interview-problems/news-feed.md) — cursor pagination over a
  list that new posts keep pushing down while the reader pages through it.
- [Payment System](../interview-problems/payment-system.md) — idempotency keys
  where a request sent twice must not charge twice.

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
    Internet-Draft `draft-ietf-httpapi-idempotency-key-header-09`, 2026. A work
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

[^stripe-api]:
    Stripe. "Versioning." Stripe API Reference, 2026.
    <https://docs.stripe.com/api/versioning>

[^postgres-limit]:
    PostgreSQL Global Development Group. "LIMIT and OFFSET." PostgreSQL 18
    documentation, section 7.6.
    <https://www.postgresql.org/docs/18/queries-limit.html>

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
    <https://builder.aws.com/content/3EumjoZascWd1oZiEgL8ORlv3qE/timeouts-retries-and-backoff-with-jitter>
