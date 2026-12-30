---
title: Design a Ride-Hailing Service
summary:
  Match a rider with a nearby driver and show the car moving. Positions arrive
  in a flood and expire in seconds, while each assignment must be exact.
type: problem
status: reviewed
tags:
  [distributed-systems, databases, concurrency, partitioning, capacity-planning]
last-verified: 2026-12-30
requires:
  - ../data-and-storage/geospatial-indexing.md
  - ../concurrency-and-transactions/atomic-operations.md
---

# Design a Ride-Hailing Service

## TL;DR

- Keep **live driver positions in memory**, one index per city, and keep **trips
  in a durable database**. Durable means on disk, so data survives a crash. A
  new report replaces a position four seconds later, but you must never lose a
  trip.
- Treat the index as a hint. "One driver, one ride" holds only because of
  **conditional writes and a uniqueness rule in the trip database**.
- Offer the ride to the closest free driver, give them 15 seconds, and move on.
- The deciding numbers are 250,000 position reports a second against 350 ride
  requests.
- When many riders compete for the same few drivers, **match them in batches**.
  A small city can keep everything in one database.

## The problem

"Design the service behind a ride-hailing app. A rider asks for a car, a nearby
driver is found, and the rider watches the car approach."

Two kinds of data flow through it, and they want opposite things:

- **Driver positions.** Every phone reports where it is, again and again. The
  write rate is huge, and each report is worthless as soon as the next one
  arrives.
- **Assignments.** Who is driving whom must be exact. Two riders must never get
  the same driver, and a crash must not forget a ride.

One store that treats both alike either pays for durability that positions do
not need, or risks a ride to save that cost.

## Requirements

**It must:**

- accept position reports from drivers,
- take a ride request with a pickup point,
- offer it to a nearby free driver, who may accept or decline,
- show the rider the car moving,
- follow the trip until it ends or someone cancels it.

**How well.** These are givens of the exercise:

- 1,000,000 drivers online at the busiest time, each reporting every 4 seconds.
- 10 million rides a day. The busiest hour runs at three times the average.
- The largest city has 50,000 drivers online on 1,600 km².
- In normal operation, the first offer goes out within 5 seconds of a request,
  if a driver is near.
- A driver never holds two rides, and a ride never has two drivers, even after a
  crash. The system never forgets a ride that a driver accepted.

**Out of scope:**

- _Arrival times and routing._ They need a model of roads and traffic, which is
  a system of its own. They change how you rank candidate drivers, but not how
  you claim one.
- _Pricing and charging._ The price exists before the request, so it changes no
  write here. See [Design a Payment System](./payment-system.md).
- Shared rides, scheduled rides, and sign-up.

**Assumptions,** each worth saying aloud:

- _A report every 4 seconds is enough._ At 36 km/h a car moves 40 m between
  reports, and at 20 m/s, a speed Grab says its drivers sometimes
  exceed[^pharos], 80 m. That is close enough to choose a driver and draw a car.
  Reporting twice as often doubles the write load.
- _Straight-line distance can rank drivers,_ though the closest car may face a
  long detour[^pharos]. A route time can later replace it as the cost of a pair.
- _A driver holds one offer or one ride at a time,_ which keeps the rule simple.
- _Each driver and ride belongs to one city,_ which means a whole metropolitan
  area. A pickup is a few kilometres away, so cities do not need each other's
  data.

## Estimates

**How many writes?** 1,000,000 drivers ÷ 4 s = 250,000 position reports a
second. The largest city alone sends 50,000 ÷ 4 = 12,500.

**How many requests?** A day has 86,400 seconds, so 10 million rides are 116 a
second on average and about 350 at the peak. That is some 700 position reports
for every request. _Decides:_ the position path is the heavy one, and each
request can afford a careful, durable write.

**How many rides at once?** We assume a ride lasts 20 minutes. Rides in progress
equal the arrival rate times the duration, which at the peak is 350 × 1,200 ≈
420,000. So more than half of the million drivers are still free. Each rider on
a ride gets a position every 4 seconds, so the server pushes 420,000 ÷ 4 ≈
105,000 messages a second to phones.

**How much memory for positions?** In Redis, a server that keeps data in memory,
one entry per driver measured about 30 bytes with short identifiers
(`scripts/experiments/ride-hailing.ts`). That small size needs version 8.12,
which stores large sorted sets in a new, compact structure[^redis-812]. Redis
8.0 took about 96 bytes an entry in a similar test
(`scripts/experiments/news-feed.ts`). So allow 100 bytes, and two entries per
driver: 1,000,000 × 200 bytes = 200 MB. _Decides:_ positions fit in one
machine's memory. The write rate is what needs more machines.

**What does a nearby search cost?** The largest city has 50,000 ÷ 1,600 ≈ 31
drivers per km², so a 2 km circle (12.6 km²) holds about 390. Without an index,
a structure that finds rows without reading them all, the same question reads
all 50,000. We start at 2 km, a few minutes' drive in a city, and widen only
when nobody there is free.

## Three solutions

All three keep the same record of a ride, so settle that first. A ride is one
row in a database, the _trip_. Its `state` column follows a _state machine_: a
fixed set of states and allowed moves between them.

```mermaid
stateDiagram-v2
    accTitle: The states of a trip
    accDescr: A trip is searching for a driver, then offered to one. A decline or timeout sends it back to searching. An accepted trip moves to arrived, riding, and completed. It can be cancelled before the ride starts.
    [*] --> Searching: rider asks
    Searching --> Offered: driver picked
    Offered --> Searching: declined or timed out
    Offered --> Accepted: driver accepts
    Accepted --> Arrived: at pickup
    Arrived --> Riding: rider in car
    Riding --> Completed
    Searching --> Cancelled
    Offered --> Cancelled
    Accepted --> Cancelled
    Arrived --> Cancelled
```

_Figure: A driver is held from the offer until the trip ends. Only the move from
`Offered` to `Accepted` needs their consent._

Every move is an `UPDATE` that names the state it expects. This is a
[compare-and-set](../concurrency-and-transactions/atomic-operations.md#compare-and-set).
If an accept and a timeout race, one applies and the other finds no matching
row. If you read the state first and wrote later, another change could slip into
the gap between.

**"One driver, one ride"** is one more rule, and the database itself keeps it. A
_partial unique index_ forbids two equal values, but only among the rows that
match a condition[^pg-partial].

```sql
CREATE UNIQUE INDEX one_live_trip_per_driver ON trip (driver_id)
WHERE state IN ('offered', 'accepted', 'arrived', 'riding');
```

**Making an offer** writes the driver into the trip:

```sql
UPDATE trip SET state = 'offered', driver_id = :driver,
       offer_no = offer_no + 1,
       offer_until = now() + interval '15 seconds'
WHERE id = :trip AND state = 'searching';
```

Lina and Omar ask for a car at the same moment, and driver 42 is the closest to
both. Two servers read the same positions and both pick 42. Lina's update
commits first. Omar's would create a second live trip for driver 42, so the
index rejects it, and his request tries its next candidate. No lock is held
while the driver thinks.

**The offer expires,** because a phone in a tunnel never answers. It is a
[lease](../distributed-coordination/leases-and-fencing.md#from-lock-to-lease) on
the driver, which means the driver holds the offer only until a set time. The 15
seconds are a choice. That is long enough to glance at a phone at a red light
and tap. It is short enough that three silent drivers cost a rider under a
minute. Accepting checks everything at once:

```sql
UPDATE trip SET state = 'accepted'
WHERE id = :trip AND state = 'offered' AND driver_id = :driver
  AND offer_no = :offer_no AND offer_until > now();
```

`offer_no` counts the offers of one trip, so a late tap on an old offer matches
nothing. Driver 42 taps "accept" on Lina's offer 1, and a tunnel delays the tap
until the offer has timed out. If offer 2 is now with driver 57, the row names
another driver. If 57 declined and offer 3 is with 42 again, only the old number
1 stops the tap. The number works like a
[fencing token](../distributed-coordination/leases-and-fencing.md#fencing-tokens),
a number that lets the store reject a late writer. The database's clock judges
the deadline, not the phone's. A job runs every second, returns overdue offers
to `searching`, and notes who did not answer.

The same index idea on `rider_id` stops one rider from holding two live trips.
An
[idempotency key](../core-concepts/api-design.md#retries-and-idempotency-keys),
an identifier that marks a retry as the same request, makes a retried request
return the first trip.

### Solution 1 — One database with a spatial index

Put drivers and trips in one [PostgreSQL](../core-technologies/postgresql.md)
database with PostGIS, its extension for location data. A _spatial index_ finds
rows by where they are without reading them all. See
[Geospatial Indexing](../data-and-storage/geospatial-indexing.md). PostGIS
answers "within 2 km" from the index[^dwithin].

```mermaid
flowchart TD
    accTitle: One database with a spatial index
    accDescr: Driver and rider apps talk to application servers, which read and write one database holding driver positions and trips.
    D[Driver app] -->|position every 4 s| A[Application servers]
    R[Rider app] -->|ride request| A
    A --> P[(PostgreSQL with PostGIS:<br/>drivers and trips)]
```

_Figure: One store answers both "who is near" and "who is taken"._

**The main request:**

1. Each driver's app sends its position. The server updates that driver's row
   with the point and the time.
2. A rider asks for a ride. The server inserts a trip in `searching`.
3. One query returns drivers within 2 km, nearest first. It takes only drivers
   without a live trip who reported in the last 12 seconds, since a phone that
   died still has a row. The 12 seconds are three missed reports, because a
   mobile network can drop one or two.
4. The server offers the trip to the first of them, with the statement above,
   and pushes the offer to that driver's phone.
5. After the accept, the server forwards each of the driver's reports to the
   rider, over a connection the rider's app keeps open. How a server pushes to a
   phone is in
   [Real-Time Delivery](../networking-and-security/realtime-delivery.md#polling-long-polling-and-push).

- **Good at:** simplicity and exactness. Position, state, and safety rule live
  in one place, one transaction can see all of them, and there is one thing to
  back up.
- **Costs:** every report is a durable database write. PostgreSQL does not
  overwrite a row. It writes a new version and cleans up the old one later.
  Because the position is in an index, the new version also needs new index
  entries[^pg-hot].
- **Breaks when:** the reports outgrow one primary, the database server that
  takes the writes. A day at 250,000 a second would leave 21.6 billion dead row
  versions, so split the database by city. The largest city still asks one
  primary for 12,500 such writes a second, all for data nobody wants five
  seconds later. For a town with 2,000 drivers it is 500 a second, and this
  design is fine.

### Solution 2 — Positions in memory, trips in a database

Solution 1 pays for a durable write on data that expires in seconds, so split
the two kinds of data. Positions go to an index held in memory, which never
writes them to disk. Trips stay in a relational database with the rules above.

```mermaid
flowchart TD
    accTitle: Memory index for positions, database for trips
    accDescr: Driver apps and rider apps hold open connections to a gateway. Positions go to a location service that keeps a memory index per city. Ride requests go to a trip service that asks the index for candidates and writes offers to the trip database.
    D[Driver app] <--> G[Connection gateway]
    R[Rider app] <--> G
    G -->|positions| L[Location service]
    L --> I[(Memory index<br/>one per city)]
    G -->|ride request| T[Trip service]
    T -->|who is<br/>near| I
    T -->|offer and<br/>accept| B[(Trip database)]
    L -->|car<br/>position| G
```

_Figure: The flood of positions stops at memory. Only rides reach the disk._

A
[connection gateway](../networking-and-security/realtime-delivery.md#connection-gateways)
only holds the phones' open connections, 1.4 million at peak, so the server can
push an offer without waiting for a request. The **location service** writes
positions and the **trip service** matches. The **index** is
[Redis](../core-technologies/redis.md), a server that keeps data in memory. Its
geo commands keep points in a _sorted set_. The set orders points by a number
computed from the position, so nearby points tend to sit together[^geoadd]. Your
own service works too. Grab built one that holds driver locations in memory,
with replicas, and does not promise strong consistency[^pharos].

**The main request:**

1. A free driver reports. The location service writes two entries under the
   city's keys: the point, and the time it was seen.

```text
GEOADD drivers:london -0.1265 51.5007 driver:42
ZADD   seen:london    <now> driver:42
```

2. A rider asks for a ride. The trip service inserts the trip, then asks the
   city's index for the closest 20 within 2 km[^geosearch].

```text
GEOSEARCH drivers:london FROMLONLAT -0.1246 51.5010
          BYRADIUS 2 km ASC COUNT 20 WITHDIST
```

3. It drops drivers not seen for 12 seconds and offers the trip to the nearest.
   A refused write means "taken", so it tries the next.
4. On accept, the location service removes the driver from `drivers:london` with
   `ZREM`, and records which rider is watching them.
5. Each later report goes through the gateway to that rider and not into the
   index, and the rider's app draws the car. The server does not resend a lost
   report, since a newer one follows within seconds. After a reconnect the app
   asks for the trip's state and takes the next position
   ([catching up](../networking-and-security/realtime-delivery.md#reconnecting-and-catching-up)).

The index may be wrong, because it can still list a driver for a moment after
they accept. That costs one refused write and nothing else. So the claim lives
in the database and not in Redis. A claim kept in Redis could vanish. Redis
Cluster acknowledges a write without waiting for its replicas to have it. So a
failover (a replica taking over from a failed node) can lose acknowledged
writes[^redis-cluster].

The list of last-seen times is separate because Redis cannot expire one member
of a sorted set. A sweeper, a background job, removes the silent drivers from
both
([worked there](../data-and-storage/geospatial-indexing.md#worked-example)).

**Cell edges.** A spatial index cuts the map into cells. Two drivers a few
meters apart can fall in different cells. So a search
[must read the neighboring cells too](../data-and-storage/geospatial-indexing.md#searching-nearby-cells),
as Redis does inside one key[^geoadd].

**Is it fast enough?** A test on a laptop put 50,000 drivers in one key
(`scripts/experiments/ride-hailing.ts`). One 2 km search for 20 drivers took
about 0.06 ms. Then 50 clients moved drivers to random points, about 300,000 a
second on one Redis server. The largest city needs 12,500 reports a second, two
commands each, which is less than a tenth of that. Treat the margin as a best
case, because the clients ran on the same machine and no search ran at the same
time.

- **Good at:** absorbing the write flood as small in-memory updates, and keeping
  the database at trip speed. That is about six state changes a ride, at peak
  some 2,100 writes a second across all cities.
- **Costs:** two stores that can disagree, a sweeper, and code that expects
  refused claims.
- **Breaks when:** many riders want the same few drivers. Each request takes the
  closest one for itself, in arrival order, which can leave the next rider with
  a far one.

### Solution 3 — Match in batches

Keep the storage of Solution 2 and change only the matcher, the code that pairs
riders with drivers. Instead of answering each request at once, collect the
requests of one area for a short window. Then pair them with drivers all
together. Uber describes matching nearby drivers and riders in one batch to
shorten the average wait[^uber], and Lyft solves a batch every few
seconds[^lyft].

If you take riders one at a time, the first rider can get a driver whom the
second needed far more. This time Lina asks a second before Omar, and only two
drivers are free:

| Rider | To driver 42 | To driver 57 |
| ----- | ------------ | ------------ |
| Lina  | 300 m        | 400 m        |
| Omar  | 200 m        | 800 m        |

Solution 2 gives Lina her closest car, 42, and leaves Omar with 57. The two cars
drive 300 + 800 = 1,100 m. A batch that holds both requests sends 57 to Lina and
42 to Omar, for 400 + 200 = 600 m. Lina's car comes 100 m farther, and Omar's
comes 600 m less. Finding the cheapest one-to-one pairing is the _assignment
problem_, which the Hungarian method solves[^lyft].

```mermaid
flowchart TD
    accTitle: One round of batched matching
    accDescr: Every two seconds the matcher of an area takes the waiting trips and finds candidate drivers in the memory index. It solves the pairing for all of them and writes each offer with the conditional update. Refused or declined trips wait for the next round.
    W[Waiting trips of an area] --> M[Matcher, every 2 s]
    I[(Memory index)] -->|10 nearest per trip| M
    M --> S[Solve all pairs at once]
    S --> B[(Trip database:<br/>conditional offers)]
    B -->|refused or declined| W
```

_Figure: The same claim protects every pair. Only the choosing changed._

**The main request:**

1. The trip is inserted and joins its area's waiting list.
2. Every 2 seconds the area's matcher takes the list and fetches the 10 nearest
   free drivers of each trip. Far pairs are never candidates. Lyft also filters
   pairs to limit the size of the problem[^lyft].
3. It computes the cost of each candidate pair, solves the pairing, and offers
   each pair with the conditional `UPDATE`.
4. A refused or declined trip goes back into the next round.

Each area has one matcher, which holds a lease, so another server takes over if
it dies. If a stalled matcher wakes and both run, the database refuses the
second claim. The window is 2 seconds, so a request waits 1 on average. That is
well inside the 5-second promise, and a longer window would make everyone wait
longer.

**How much does it help?** A simulation places riders and free drivers at random
in a 5 km square. It compares both matchers on the same positions
(`scripts/experiments/ride-hailing.ts`):

| Riders waiting | Free drivers | One at a time | In a batch | Pickup distance saved |
| -------------- | ------------ | ------------- | ---------- | --------------------- |
| 1              | 20           | 597 m         | 597 m      | 0%                    |
| 5              | 10           | 1,042 m       | 982 m      | 6%                    |
| 20             | 20           | 1,229 m       | 985 m      | 20%                   |
| 20             | 40           | 534 m         | 491 m      | 8%                    |
| 20             | 200          | 188 m         | 186 m      | 1%                    |

The simulation ignores roads, drivers who decline, and movement during the
window. Its batch also weighs every pair, not only the 10 nearest. The shape of
the result is what matters. Batching pays when riders compete for drivers, and
does nothing for a rider who is alone.

- **Good at:** shorter pickups in crowded, under-supplied places. It is also a
  single point where you can add other goals, such as fairness between drivers.
- **Costs:** every request waits for the window, areas need an owner and a
  failover, and the matcher is new code to tune.
- **Breaks when:** you draw the areas badly. A rider near an edge should be able
  to get the driver just across it, so the matcher reads candidates beyond its
  own area. Two matchers can then want the same driver. The claim settles it,
  and one rider waits a round.

## Comparison

| Requirement                 | 1. One database                 | 2. Memory index and trip database | 3. Batched matching         |
| --------------------------- | ------------------------------- | --------------------------------- | --------------------------- |
| 250,000 reports a second    | Heavy: each is a disk write     | Easy: memory, split by city       | Same as 2                   |
| One driver, one ride        | Database rule                   | Same database rule                | Same database rule          |
| First offer within 5 s      | At once                         | At once                           | After 1 s on average        |
| Accepted rides survive      | Yes                             | Yes                               | Yes                         |
| Pickups when drivers scarce | Nearest, in arrival order       | Nearest, in arrival order         | Shorter, 20% in one test    |
| What a crash loses          | Nothing, but rides stop for now | Positions, back in seconds        | Also the round in progress  |
| Parts to run                | Database                        | Gateway, index, database          | Also matchers and ownership |

## Recommendation

**Pick Solution 2.** Two numbers decide it. First, the write rate rules out
Solution 1 at this size. There are 700 position reports for every request, each
useless within seconds, and they do not belong in a durable store. Second, the
request rate means Solution 3 is not worth its parts yet. The largest city has
5% of the drivers, so we assume it gets 5% of the peak requests, about 17 a
second over 1,600 km². A 25 km² area then sees one request every four seconds.
So a 2-second window usually holds one request or none, and there is nothing to
choose between.

**Choose differently when** riders pile up, as when a stadium empties: turn on
Solution 3 for that area, since only the matcher changes. For one town with a
few thousand drivers, take Solution 1 and move positions out later.

## Failure modes

- **The trip database fails over,** which means a replica takes over from the
  primary. A lost write here would forget an accepted ride. So keep a
  [synchronous replica](../core-concepts/replication.md#synchronous-and-asynchronous-followers),
  which has each change before the writer hears success. New rides in that city
  pause until it takes over.
- **An index node dies.** You lose only the positions of its cities, and no trip
  or offer. Every driver reports within 4 seconds, so a replacement fills in one
  interval. That is why the index saves nothing to disk. A half-empty index says
  "no drivers", so keep trips `searching` for 8 seconds after a node starts. A
  first offer can then take longer than the 5 seconds of normal operation.
- **A trip service dies after writing an offer.** The deadline is in the row, so
  the expiry job returns it to `searching`.
- **A driver's phone goes silent.** A free driver drops out after 12 seconds. A
  driver on a ride keeps the trip: a tunnel must not cancel it.
- **A hot area.** A crowd adds requests, not position reports. Claims on the
  same few cars collide, and batching relieves that.
- **A city outgrows one node.** The city is the
  [shard key](../core-concepts/sharding.md), the value that decides which node
  holds the data. Inside one city, split by large map cells, and read every key
  that a search circle touches.

## In an interview

**Open with** how many drivers report how often, how many rides there are, and
whether arrival times and prices are included.

**Say it in one breath:** "Positions are a flood of throwaway writes, so they go
to an in-memory geo index per city. Rides must be exact, so they go to a
database. There an offer is a conditional update with a deadline, and a unique
index stops a driver from holding two."

**Expect these follow-ups:**

- _Why not a lock in Redis on the driver?_ Its replicas lag behind, so a
  failover can forget the lock and hand the driver out twice[^redis-cluster].
- _The accept and the timeout arrive together. Who wins?_ Whichever `UPDATE`
  runs first. The other matches no row, and that phone is told.

## Self-check

<details>
<summary>The index still lists a driver who accepted a ride a second ago. What happens to a new request?</summary>

It tries to offer the trip to them, the unique index refuses the write, and the
request moves to the next candidate. A stale index costs a retry, never a double
booking.

</details>

<details>
<summary>Drivers must now report every second. What changes?</summary>

Reports rise to 1,000,000 a second, and messages to riders rise four times too.
Memory stays the same, since each driver still has one position. Solution 2
needs more index nodes, and Solution 1 becomes hopeless sooner.

</details>

<details>
<summary>Why not claim a driver with a lock in Redis?</summary>

Redis Cluster acknowledges a write without waiting for its replicas to have it.
So a failover can lose the lock and hand the driver out twice. A conditional
write and a unique index in the trip database cannot.

</details>

<details>
<summary>Why does batching do nothing for a rider who is alone?</summary>

With one rider there is no competing request, so there is nothing to trade off.
In the simulation, one rider and 20 free drivers gave the same 597 m either way.

</details>

## Related

- [Geospatial Indexing](../data-and-storage/geospatial-indexing.md) — how cells
  find nearby points, and why to search the neighbors.
- [Atomic and Commutative Operations](../concurrency-and-transactions/atomic-operations.md)
  — the conditional write behind every state change.
- [Leases and Fencing](../distributed-coordination/leases-and-fencing.md) — the
  offer deadline and the matcher's ownership of an area.
- [Real-Time Delivery](../networking-and-security/realtime-delivery.md) — the
  open connections that carry offers and positions.

## Sources

[^pharos]:
    Wu, Su, Le, Xu, Wang, Stroe. "Pharos - Searching Nearby Drivers on Road
    Network at Scale." Grab Tech Blog, 2020.
    <https://engineering.grab.com/pharos-searching-nearby-drivers-on-road-network-at-scale>

[^pg-partial]:
    PostgreSQL Global Development Group. "Partial Indexes." PostgreSQL 18
    Documentation, section 11.8.
    <https://www.postgresql.org/docs/18/indexes-partial.html>

[^dwithin]:
    PostGIS. "ST_DWithin." PostGIS Manual.
    <https://postgis.net/docs/ST_DWithin.html>

[^pg-hot]:
    PostgreSQL Global Development Group. "Heap-Only Tuples (HOT)." PostgreSQL 18
    Documentation, section 66.7.
    <https://www.postgresql.org/docs/18/storage-hot.html>

[^redis-812]:
    Redis. "Redis 8.12.0 release notes." 2026.
    <https://github.com/redis/redis/releases/tag/8.12.0>

[^geoadd]:
    Redis. "GEOADD." Redis documentation.
    <https://redis.io/docs/latest/commands/geoadd/>

[^geosearch]:
    Redis. "GEOSEARCH." Redis documentation.
    <https://redis.io/docs/latest/commands/geosearch/>

[^redis-cluster]:
    Redis. "Redis cluster specification." Redis documentation.
    <https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/>

[^uber]:
    Uber. "Uber Marketplace Matching." uber.com.
    <https://www.uber.com/us/en/marketplace/matching/>

[^lyft]:
    Azagirre et al. "A Better Match for Drivers and Riders: Reinforcement
    Learning at Lyft." arXiv, 2023. <https://arxiv.org/abs/2310.13810>
