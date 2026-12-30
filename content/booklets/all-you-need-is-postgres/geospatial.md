---
title: Geospatial
summary:
  How to find the nearest courier, in meters and on the right side of the river,
  first with core Postgres and then with PostGIS.
type: role
status: reviewed
tags: [postgresql, geospatial, indexing]
last-verified: 2026-12-30
chapter: 15
terms:
  PostGIS: "#geometry-and-geography"
  geometry: "#geometry-and-geography"
  geography: "#geometry-and-geography"
  bounding box: "#a-box-first-then-the-truth"
  nearest-neighbor search: "#a-box-first-then-the-truth"
  great-circle distance: "#2-a-small-table-and-the-great-circle"
  H3: "#counting-by-hexagon"
---

# Geospatial

## TL;DR

- With positions, zones, and orders in one database, "near, free, and on our
  side of the river" is one query. Hold a lock while it runs, or two workers
  will pick the same courier.
- A degree isn't a unit of distance. In our city, one degree east is 68 km and
  one degree north is 111. Store points as PostGIS `geography`, and you get
  meters.
- Filter with `ST_DWithin`, which can use an index, and never with
  `ST_Distance`, which can't.
- Longitude comes first. A swapped pair rarely raises an error, so add a `CHECK`
  that knows where your city is.
- Keep one row per courier, and look at its age before you trust it. While 600
  of them move around, a spatial index on that row costs more than it saves.

## The problem

Gus Berg can almost see the restaurant. He's standing on the north bank with his
bike, looking at the lights across the water. Somewhere among them, Quiet Table
1644 is putting Bram's cheese pide into a box. His phone buzzes. New pickup, 2.6
kilometers away.

It is 2.6 kilometers away if you're a duck. The nearest bridge is six kilometers
upstream, and then it's another seven and a half back down the other side. Bas
Aksoy, meanwhile, is sitting on a wall on the south bank with nothing to do.
He's three kilometers from the restaurant, and there's no water in between.

```text Quiet Table and Bas are south of the river, and Gus is north of it
        ▒▒▒▒   < to the bridge
            ▒▒▒
               ▒▒▒
                  ▒▒▒▒               NORTH BANK
                     ▒▒▒▒
                         ▒
                          ▒▒
                            ▒▒
                             ▒▒              █ Gus, 2.6 km
                               ▒▒
                                 ▒▒
                Bas, 3.0 km █     ▒▒▒
                                     ▒▒▒▒
                                        ▒▒▒▒
                                            ▒▒▒▒
       SOUTH BANK                               ▒▒▒▒
                                                   ▒▒▒▒▒▒▒▒▒

                                             █ Quiet Table
```

_Figure: Gus is closer on the map, and more than ten kilometers further by
bike._

It's our own doing. The worker in
[chapter 7](./message-queue.md#2-leases-retries-and-a-go-worker) picked whoever
had the fewest open orders, wherever they were, and couriers were crossing the
whole city for a soup. So we signed up for a hosted geo service. Phones send it
their positions, and the worker asks it who is nearest.

The service knows about points. It doesn't know about our river, because nobody
ever told it. It also doesn't know who is free, since orders live in Postgres.
So the worker fetches the ten nearest couriers and looks each of them up in
`orders`. On a busy evening, all ten are carrying something. Then it asks for
twenty.

```mermaid
flowchart LR
  accTitle: Courier search before and after this chapter
  accDescr: Before, phones send positions to a geo service, and the worker asks the service who is near and Postgres who is free. After, positions, zones, and orders are all in Postgres, and the worker asks one question.
  subgraph Before
    C1[Phones] --> G1[Geo service]
    W1[Worker] -->|who is near?| G1
    W1 -->|who is free?| P1[(Orders)]
  end
  subgraph After
    C2[Phones] --> P2[(Positions, zones, orders)]
    W2[Worker] -->|who is near and free?| P2
  end
```

_Figure: Near, free, and on the right bank become three conditions of one
query._

Moving the points next to the orders fixes the second problem by itself. For the
river we'll have to do some geography.

## Requirements

- Distances are right, in meters, to within a percent.
- The courier is free, was seen in the last two minutes, and is in the same
  delivery zone as the restaurant.
- 600 couriers report a position every minute, and dispatch doesn't notice.
- Two workers that assign at the same moment never pick the same courier.
- If nobody suitable is in reach, the order waits and is tried again.

We don't ask for travel time. That needs a map of the streets, and it's the main
reason to leave under [When to leave Postgres](#when-to-leave-postgres).

## How it works

Most of this chapter needs PostGIS, so change to the image that has it. The data
stays where it is. The first build takes a few minutes.

```sh
docker compose -f compose.yaml -f compose.extensions.yaml up -d --build --wait
docker compose exec db psql -U delivery -f /code/geo/schema.sql
docker compose exec db psql -U delivery -f /code/geo/core.sql
```

[`geo/schema.sql`](./code/geo/schema.sql) creates its extensions itself and runs
only on this image. Only the [capstone](./capstone.md) also needs its two
tables, so every other chapter that gets by with core Postgres still runs on the
plain one. [`geo/core.sql`](./code/geo/core.sql) runs on either. When you go
back to the plain image, start over or drop the two tables first. Without
PostGIS, a database-wide `ANALYZE` stops when it reaches them.

### Degrees aren't meters

A position arrives as two numbers, a latitude and a longitude. They look like y
and x, and Postgres has a `point` type with a distance operator, `<->`. So the
obvious first query treats the city as graph paper. Here are three couriers at
19:00, measured both ways:

```sql
SELECT p.courier_id,
       round((point(p.longitude, p.latitude)
              <-> point(r.longitude, r.latitude))::numeric, 4) AS degrees,
       round(ST_Distance(
         ST_Point(p.longitude, p.latitude, 4326)::geography,
         ST_Point(r.longitude, r.latitude, 4326)::geography)) AS meters
FROM courier_positions AS p
JOIN restaurants AS r ON r.id = 1644
WHERE p.courier_id IN (160, 181, 540)
  AND p.recorded_at = timestamptz '2026-11-27 19:00+00'
ORDER BY degrees;
```

```text
 courier_id | degrees | meters
------------+---------+--------
        181 |  0.0236 |   2625
        160 |  0.0349 |   3652
        540 |  0.0369 |   2985
```

Courier 181 is Gus and 540 is Bas. Look at the last two rows. By degrees,
courier 160 is nearer than Bas. In meters he's 667 further away.

The graph paper is stretched. Lines of longitude meet at the poles, so the
further north you go, the less ground there is between two of them:

```sql
SELECT round(ST_Distance(ST_Point(13.4, 52.5, 4326)::geography,
                         ST_Point(14.4, 52.5, 4326)::geography)) AS east,
       round(ST_Distance(ST_Point(13.4, 52.5, 4326)::geography,
                         ST_Point(13.4, 53.5, 4326)::geography)) AS north;
```

```text
 east  | north
-------+--------
 67910 | 111286
```

Bas is mostly west of the restaurant, where degrees are cheap. Courier 160 is
mostly north, where they're expensive. An error like this passes every test
written by someone who lives near the equator.

### Geometry and geography

_PostGIS_ is the extension that teaches Postgres about places, and it has two
types for them. The difference decides what your numbers mean.

_Geometry_ is a shape on a flat plane. Distances come out in whatever unit the
coordinates have, so if you store degrees you get degrees back. _Geography_ is a
shape on the globe. You still give it longitude and latitude, but distances come
back in meters, measured along the curve of the Earth.[^geography] That
arithmetic is harder, so the functions take more CPU time, and there are fewer
of them.[^geography]

The trap is that both types accept the same call. `courier_locations` holds one
row per courier, with the latest position as a `geography`. Ask it for everyone
within five kilometers of Quiet Table, and forget which type you have:

```sql
SELECT count(*) FROM courier_locations
WHERE ST_DWithin(location::geometry,
                 ST_Point(13.508962, 52.422396, 4326), 5000);
```

```text
 count
-------
   600
```

That's every courier we employ. `5000` meant five thousand degrees, and the
planet has only 360 of them. Postgres doesn't complain, and in a demo with three
couriers who are all nearby it even looks correct.

Use `geography` for a delivery platform. If you know which flat projection fits
your region, `geometry` in that projection is faster and has more functions. The
manual says as much, and also says that if you don't want to learn about
projections, geography may be the easier choice.[^geography] For couriers it's
the easier choice even if you do.

The `4326` in these calls names the coordinate system, WGS 84, which is the one
your phone's GPS reports in. And notice the order of the arguments: `ST_Point`
takes longitude first, because longitude is x.[^point] GeoJSON does the
same.[^geojson] People say "latitude and longitude", in that order. You will get
this wrong at least once, and [Failure modes](#swapped-coordinates) has a seat
belt for it.

### A box first, then the truth

Say Ruben from customer support wants to know which couriers passed within 200
meters of Quiet Table in the last four weeks. That's a search through 4.4
million positions. Copy them into a scratch table with a spatial index, if you
can spare 625 MB for a while:

```sql
CREATE TABLE lab_trail AS
SELECT courier_id, recorded_at,
       ST_Point(longitude, latitude, 4326)::geography AS location
FROM courier_positions;

CREATE INDEX lab_trail_location_idx ON lab_trail USING gist (location);
VACUUM ANALYZE lab_trail;

EXPLAIN (ANALYZE, COSTS OFF)
SELECT count(*) FROM lab_trail
WHERE ST_DWithin(location,
                 ST_Point(13.508962, 52.422396, 4326)::geography, 200);
```

```text
 Aggregate (actual time=0.153..0.153 rows=1.00 loops=1)
   Buffers: shared hit=6 read=41
   ->  Index Scan using lab_trail_location_idx on lab_trail (... rows=29.00 ...)
         Index Cond: (location && _st_expand('0101...'::geography, '200'::...))
         Filter: st_dwithin(location, '0101...'::geography, '200'::..., true)
         Rows Removed by Filter: 17
         Index Searches: 1
         Buffers: shared hit=6 read=41
 ...
 Execution Time: 0.174 ms
```

We wrote one condition, and the plan has two. For shapes, GiST is a tree in
which every entry holds a _bounding box_, the smallest box around everything
below it. Comparing boxes is cheap. So `ST_DWithin` first asks the index for
whatever touches a box around the circle, which is the `&&` in the `Index Cond`.
That found 46 positions. Then the `Filter` measures those 46 properly and throws
out the 17 that sat in the box and outside the circle. (The box isn't a neat
square on the ground, because for `geography` it is a box in three dimensions,
measured from the center of the Earth.[^gbox])

```text The 46 positions from the index, and a circle of 200 m
                          o

                                 o
                                   o
                        · ···· ···· ·o           o
                    ····             ··o·         o
                  ··                    x··
                ··                        x··
               x                            x·
             o·xx                             o·o
             ·  x x                            · o
            ·    x x                            ·
            ·      xxx                          ·
            ·        xx       █                 ·
            ·         x x                       ·
            ·           xxx                     ·
             ·            xx                   ·
             ··             x                 ··
               ·             xx              ·
                ··             x           ··
                  ··             x       ··
                    ····          xx ····
                        · ···· ···· o
                                      o
                                       oo
                                          o
                                           o
```

_Figure: The index offered all 46 marks, and the exact test kept the 29 drawn as
x._

The whole search read 47 pages, out of a table with 41,000. (If yours read a few
hundred more, run it again. PostGIS looks up its own catalogs on its first call
in a session.) The same tree can also answer "which are the closest?", without
any radius. Put the distance operator in the `ORDER BY`, and Postgres walks the
tree nearest box first and stops when it has enough rows. This is called a
_nearest-neighbor search_, and GiST supports it for several types.[^gist]

```sql
EXPLAIN (ANALYZE, COSTS OFF)
SELECT courier_id, recorded_at FROM lab_trail
ORDER BY location <-> ST_Point(13.508962, 52.422396, 4326)::geography
LIMIT 3;
```

```text
 Limit (actual time=0.047..0.049 rows=3.00 loops=1)
   Buffers: shared hit=6
   ->  Index Scan using lab_trail_location_idx on lab_trail (actual ...)
         Order By: (location <-> '0101...'::geography)
 ...
```

Six pages, to find the three nearest of 4.4 million. The operator has to stand
in the `ORDER BY`,[^knn] and its other side has to be known before the scan
starts. A constant will do, and so will a value from the outer side of a
`LATERAL` join. A join with a CTE won't, and then Postgres sorts the whole
table. For `geography`, `<->` measures on a sphere, so two couriers at almost
the same distance can swap places.[^knn]

## Three solutions

### 1. A point and an index

If all you need is the nearest few of something in one city, core Postgres has
had it for years. Our three couriers went wrong because the graph paper was
stretched, so squeeze it back. Multiply every longitude by the cosine of the
city's latitude, and a degree has the same length both ways. (`courier_latest`
is the latest position again, in plain columns.)

```sql
SELECT courier_id, recorded_at::time(0) AS seen,
       round(111195 * (point(longitude * cosd(52.5), latitude)
             <-> point(13.508962 * cosd(52.5), 52.422396))) AS meters
FROM courier_latest
ORDER BY point(longitude * cosd(52.5), latitude)
         <-> point(13.508962 * cosd(52.5), 52.422396)
LIMIT 4;
```

```text
 courier_id |   seen   | meters
------------+----------+--------
        457 | 13:55:00 |   2494
        181 | 19:00:00 |   2623
        540 | 19:00:00 |   2977
        474 | 14:27:00 |   3276
```

The distances are within half a percent of what PostGIS says, from one
multiplication. A GiST index on that same expression makes the query a
nearest-neighbor search, just like the one above.

This is a good way to sort the restaurants on a map. As a dispatcher it's
hopeless. It would send Gus, since it has never heard of the river. In fact it
would send Carmen Conti first. She's courier 457, she was last seen at 13:55,
and by now she's at home with her phone switched off. Her last position will
stay the nearest one all evening.

### 2. A small table and the great circle

This version still needs no extension. It adds what the first one lacks: age,
zones, and a distance that is right without a hard-coded city.

Start with the table. `courier_positions` has 4.4 million rows of history, and
to find everyone's latest one you'd have to dig through it on every order. So
keep a second table with one row per courier, and overwrite it:

```sql
CREATE TABLE courier_latest (
  courier_id  bigint PRIMARY KEY REFERENCES couriers (id),
  latitude    double precision NOT NULL CHECK (latitude BETWEEN 52 AND 53),
  longitude   double precision NOT NULL CHECK (longitude BETWEEN 13 AND 14),
  recorded_at timestamptz NOT NULL
) WITH (fillfactor = 50);
```

[`geo/core.sql`](./code/geo/core.sql) has already created and filled it. It is
72 kB, and it stays about that size however long the platform runs. The
`fillfactor` leaves half of each page empty, for a reason that shows up when we
[measure the updates](#an-index-on-things-that-move).

A phone reports through a tunnel, on bad Wi-Fi, and sometimes twice. So the
write has to cope with reports that arrive in the wrong order, and the last line
does that:

```sql
INSERT INTO courier_latest AS l (courier_id, latitude, longitude, recorded_at)
VALUES (540, 52.4408, 13.4769, timestamptz '2026-11-27 18:59+00')
ON CONFLICT (courier_id) DO UPDATE
SET latitude = EXCLUDED.latitude,
    longitude = EXCLUDED.longitude,
    recorded_at = EXCLUDED.recorded_at
WHERE l.recorded_at < EXCLUDED.recorded_at;
```

```text
INSERT 0 0
```

We already have a position for Bas from 19:00, so this one from a minute earlier
changes nothing.

For the distance, the file defines a function with the haversine formula. It
gives the _great-circle distance_, the shortest way between two points along the
surface of a sphere:

```sql
CREATE OR REPLACE FUNCTION meters_between(
  lat1 double precision, lon1 double precision,
  lat2 double precision, lon2 double precision
) RETURNS double precision
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN 2 * 6371000 * asin(sqrt(
  sind((lat2 - lat1) / 2) ^ 2
  + cosd(lat1) * cosd(lat2) * sind((lon2 - lon1) / 2) ^ 2
));
```

The Earth is a little flatter than a sphere, which costs us some accuracy. Over
every pair of a courier and a restaurant in the seed, the result was never more
than 0.33% away from the PostGIS one. For Bas that's six meters. (If you'd
rather not own the formula, contrib has `earthdistance`, with an operator for
`point` that also takes longitude first and answers in statute miles.[^earth])

The river goes into a table too. `zone_outlines` holds two rows of the built-in
type `polygon`, North bank and South bank, and the river is the edge they share.
Which side of a line a point is on doesn't depend on units, so plain degrees do
no harm here, give or take a meter. Now the dispatcher can ask its whole
question:

```sql
WITH pickup AS MATERIALIZED (
  SELECT r.latitude, r.longitude, z.outline,
         5000 / 111195.0 AS north,
         5000 / (111195 * cosd(r.latitude)) AS east
  FROM restaurants AS r
  JOIN zone_outlines AS z ON z.outline @> point(r.longitude, r.latitude)
  WHERE r.id = 1644
), nearby AS (
  SELECT l.courier_id,
         meters_between(p.latitude, p.longitude, l.latitude, l.longitude)
           AS meters
  FROM pickup AS p
  JOIN courier_latest AS l
    ON l.latitude BETWEEN p.latitude - p.north AND p.latitude + p.north
   AND l.longitude BETWEEN p.longitude - p.east AND p.longitude + p.east
   AND p.outline @> point(l.longitude, l.latitude)
  WHERE l.recorded_at > timestamptz '2026-11-27 19:00+00'
                        - interval '2 minutes'
)
SELECT n.courier_id, c.full_name, c.vehicle, round(n.meters) AS meters
FROM nearby AS n
JOIN couriers AS c ON c.id = n.courier_id
WHERE n.meters <= 5000
  AND NOT EXISTS (
    SELECT FROM orders AS o
    WHERE o.courier_id = n.courier_id
      AND o.status IN ('placed', 'preparing', 'picked_up'))
ORDER BY n.meters;
```

```text
 courier_id | full_name | vehicle | meters
------------+-----------+---------+--------
        540 | Bas Aksoy | bike    |   2979
         90 | Gus Aksoy | bike    |   4135
```

Bas it is. The other Gus, on the same bank, is the reserve.

The two `BETWEEN` lines are the bounding box from before, written by hand. On
600 couriers they only save some trigonometry, but on a large table an ordinary
B-tree can use them. Exercise 4 tries that.

You could run this in production, and for one city with two zones it's fine.
What wears you down is the zones. Sooner or later somebody closes the market
square on Saturdays, and you need a zone with a hole in it. A `polygon` is one
closed line of corners.[^polygon] Then someone draws a zone that crosses itself,
and nothing tells you.

### 3. PostGIS

With PostGIS the tables say what they mean:

```sql
CREATE TABLE courier_locations (
  courier_id  bigint PRIMARY KEY REFERENCES couriers (id),
  location    geography(Point, 4326) NOT NULL,
  recorded_at timestamptz NOT NULL,
  CONSTRAINT courier_locations_in_city CHECK (
    ST_X(location::geometry) BETWEEN 13 AND 14 AND
    ST_Y(location::geometry) BETWEEN 52 AND 53)
) WITH (fillfactor = 50);

CREATE TABLE delivery_zones (
  id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE,
  area geography(Polygon, 4326) NOT NULL CHECK (ST_IsValid(area::geometry))
);
```

`ST_IsValid` rejects the zone that crosses itself.[^valid] A `Polygon` may have
holes. And when somebody draws a zone in a web map, the browser will likely hand
you a GeoJSON `Feature`. Pass its `geometry` member to `ST_GeomFromGeoJSON`, and
you get a shape.[^from-geojson]

`ST_Covers` tells you whether a point is in a zone, border included.[^covers]
Before we let a program choose, here are the five couriers nearest to Quiet
Table:

```sql
SELECT l.courier_id, z.name AS zone, l.recorded_at::time(0) AS seen,
       round(ST_Distance(l.location, p.location)) AS meters
FROM courier_locations AS l
JOIN delivery_zones AS z ON ST_Covers(z.area, l.location)
CROSS JOIN (
  SELECT ST_Point(longitude, latitude, 4326)::geography AS location
  FROM restaurants WHERE id = 1644
) AS p
WHERE ST_DWithin(l.location, p.location, 5000)
ORDER BY l.location <-> p.location
LIMIT 5;
```

```text
 courier_id |    zone    |   seen   | meters
------------+------------+----------+--------
        457 | South bank | 13:55:00 |   2506
        181 | North bank | 19:00:00 |   2625
        540 | South bank | 19:00:00 |   2985
        474 | South bank | 14:27:00 |   3289
        205 | North bank | 14:09:00 |   3405
```

Read it from the top, as Tomasz would when he dispatches by hand. Carmen went
home hours ago. Gus is across the water. Bas is the first name on the list who
can do the job, and he's third.

#### The worker

The new worker asks the question above with two more conditions, fresh and free,
and it asks inside the transaction that completes the job. This is the search in
`AssignNearest`, from [`geo.go`](./code/geo/geo.go):

```sql
UPDATE orders
SET courier_id = (
  SELECT l.courier_id
  FROM pickup AS p
  JOIN courier_locations AS l
    ON ST_DWithin(l.location, p.location, $2)
   AND ST_Covers(p.area, l.location)
  WHERE l.recorded_at > now() - $3::interval
    AND NOT EXISTS (
      SELECT FROM orders AS o
      WHERE o.courier_id = l.courier_id
        AND o.status IN ('placed', 'preparing', 'picked_up'))
  ORDER BY l.location <-> p.location
  LIMIT 1
)
WHERE id = $1 AND courier_id IS NULL AND status IN ('placed', 'preparing')
RETURNING courier_id;
```

`pickup` is a CTE with the restaurant's point and its zone. If the subquery
finds nobody, the statement returns a null, and the function turns that into an
error:

```go
if courierID == nil {
	return ErrNoCourier
}
```

That error is all the waiting logic we have. The transaction rolls back, and the
queue does what it does with any failed job. It tries again within two seconds,
then within four, then within eight. With luck, somebody has finished a delivery
by then. If ten attempts don't find anyone, the job lands in `jobs_dead`, and
Tomasz can call Gus and ask him nicely.

The delays were made for a service that is down, though, and they keep doubling.
After eight attempts an order looks for a courier once in several minutes, and
in between, newer orders take the ones who become free. If your evenings are
often that short of people, queue the next look yourself with `EnqueueAt`, 15
seconds ahead.

There's one more way to get this wrong, and you won't see it on your own
machine. Two workers search at the same moment for two restaurants in the same
street. Both see that Bas is free, and both are right. We ran the search for all
78 waiting orders at once without any protection, and 77 of them got a courier.
But those 77 orders shared 70 couriers. (Take the advisory lock below out of
`geo.go`, run the test beside it, and count your own.)

So `AssignNearest` takes two locks before it searches:

```go
_, err := tx.Exec(ctx, `
	SELECT FROM orders WHERE id = $1 FOR NO KEY UPDATE`, orderID)
if err != nil {
	return fmt.Errorf("lock order %d: %w", orderID, err)
}
_, err = tx.Exec(ctx, `
	SELECT pg_advisory_xact_lock(hashtextextended('dispatch', 0))`)
if err != nil {
	return fmt.Errorf("lock dispatch: %w", err)
}
```

The second one does the work. It's an advisory lock like those in
[chapter 10](./locks-and-rate-limiting.md), and Postgres releases it when the
transaction ends.[^advisory] From here on, assignments happen one at a time.
That sounds slow until you remember how little there is to do. It's a search
over 600 rows, on a platform with about two orders a minute.

The first one keeps it that way. Suppose Ruben is correcting order 999963 by
hand and has gone to ask somebody a question, with his transaction open. The job
for that order has to wait for him. If it waited with the dispatch lock in its
hand, the whole city would wait for Ruben.

As in chapter 10, the lock is a statement of its own. In Read Committed, each
statement sees what was committed before it began,[^isolation] so the search
sees the choice that the previous holder made. For the two restaurants in one
street, that means the first worker takes Bas and commits. The second had to
wait, and when it searches, Bas has an order. It gets the other Gus.

The lock only holds back those who ask for it. If Tomasz assigns Bas by hand in
`psql` while a worker is searching, both can still pick him. A tool for
dispatching by hand has to take the same lock.

Reporting a position is the upsert from the second solution, with a `geography`
in it. What I'd point out is the parameter:

```go
type Position struct {
	Latitude, Longitude float64
}
```

`Report` could have taken two `float64` arguments, and then a swapped pair would
compile. With a struct from another package, `go vet` complains until you write
the names down.

Let's give Bram his courier. The search only trusts positions from the last two
minutes, and the seed's evening was a while ago. So we create the queue, and
then move that whole evening to right now. (If Bram has a courier from
[chapter 7](./message-queue.md) already, start over first, because the worker
leaves such orders alone.)

```sh
docker compose exec db psql -U delivery -f /code/queue/schema.sql
```

```sql
UPDATE courier_locations
SET recorded_at = recorded_at + (now() - timestamptz '2026-11-27 19:00+00');

INSERT INTO jobs (kind, payload)
VALUES ('assign_courier', '{"order_id": 999963}');
```

You have two minutes before everyone's position is too old again. Make sure that
chapter 7's `assign-couriers` isn't running anywhere, since it takes the same
jobs and has never heard of a river. Start the
[new worker](./code/cmd/assign-nearest/main.go), and stop it with Ctrl+C once it
reports the job:

```text
$ go run ./cmd/assign-nearest
2026/12/28 17:42:56 INFO done job=1 kind=assign_courier attempt=1
```

```sql
SELECT o.id, c.full_name, c.vehicle, z.name AS zone
FROM orders AS o
JOIN couriers AS c ON c.id = o.courier_id
JOIN courier_locations AS l ON l.courier_id = c.id
JOIN delivery_zones AS z ON ST_Covers(z.area, l.location)
WHERE o.id = 999963;
```

```text
   id   | full_name | vehicle |    zone
--------+-----------+---------+------------
 999963 | Bas Aksoy | bike    | South bank
```

#### Counting by hexagon

Marit, who runs courier operations, has a different question. She wants to see
where the city is short of couriers, so that she can offer a bonus there.

For that you need to cut the map into pieces of similar size and count what's in
each. _H3_ is a grid made for this, by Uber. It covers the globe in hexagons,
plus twelve pentagons that nobody asked for,[^h3-sizes] and each cell has a
64-bit id.[^h3][^h3-pg] There are 16 resolutions, and at resolution 7 an average
hexagon is a little over 5 square kilometers.[^h3-sizes] That's about a
neighborhood. Once a position has been turned into a cell id, geography is over,
and the rest is `GROUP BY`:

```sql
WITH waiting AS (
  SELECT h3_latlng_to_cell(ST_Point(r.longitude, r.latitude, 4326), 7) AS cell,
         count(*) AS orders
  FROM orders AS o
  JOIN restaurants AS r ON r.id = o.restaurant_id
  WHERE o.status IN ('placed', 'preparing') AND o.courier_id IS NULL
  GROUP BY cell
), available AS (
  SELECT h3_latlng_to_cell(l.location, 7) AS cell, count(*) AS couriers
  FROM courier_locations AS l
  WHERE l.recorded_at > (SELECT max(recorded_at) FROM courier_locations)
                        - interval '2 minutes'
    AND NOT EXISTS (
      SELECT FROM orders AS o
      WHERE o.courier_id = l.courier_id
        AND o.status IN ('placed', 'preparing', 'picked_up'))
  GROUP BY cell
)
SELECT cell, w.orders, coalesce(a.couriers, 0) AS couriers,
       ST_AsText(h3_cell_to_geometry(cell), 2) AS center
FROM waiting AS w
LEFT JOIN available AS a USING (cell)
ORDER BY w.orders - coalesce(a.couriers, 0) DESC, cell
LIMIT 5;
```

```text
      cell       | orders | couriers |       center
-----------------+--------+----------+--------------------
 871f1d4f5ffffff |      3 |        0 | POINT(13.46 52.58)
 871f1886dffffff |      3 |        0 | POINT(13.25 52.46)
 871f1d4f6ffffff |      4 |        2 | POINT(13.41 52.56)
 871f1d4f4ffffff |      2 |        0 | POINT(13.42 52.58)
 871f1d4e2ffffff |      2 |        0 | POINT(13.49 52.58)
```

The top five are all at the edges of the city, four of them in the north. The
couriers are in the center, where they always are. To draw this as a heat map,
send the browser `ST_AsGeoJSON(h3_cell_to_boundary_geometry(cell))` and let it
color the hexagons.

Two warnings about H3. The function is named `latlng`, and the PostGIS version
of it takes a shape, whose longitude comes first.[^h3-pg] Give it shapes, never
bare numbers, and you can't trip over that. Also, don't use cells to find the
nearest courier. A courier across the street can be in the next hexagon, and one
at the far end of yours can be almost three kilometers off.

## Comparison

|                    | Point and index     | Core, by hand          | PostGIS                            |
| ------------------ | ------------------- | ---------------------- | ---------------------------------- |
| Distance           | right for one city  | right to about 0.3%    | meters, on the spheroid            |
| Zones              | none                | simple polygons        | holes, validity, GeoJSON           |
| Large tables       | GiST, nearest first | B-tree on a box        | GiST, radius and nearest first     |
| Cost of a position | an index entry      | one row, no index work | one row, no index until you add it |
| What you maintain  | one expression      | a formula and a box    | an extension and its upgrades      |
| Where it runs      | anywhere            | anywhere               | where the extension is offered     |
| License            | PostgreSQL's        | PostgreSQL's           | GPL 2 or later[^license]           |

H3 for Postgres is a separate extension, under the Apache 2.0 license.[^h3-pg]

## Recommendation

Use PostGIS as soon as a zone appears, and store everything as `geography`.
You'll have a zone sooner than you think. The river was ours, but it could be a
motorway, a railway line, or a franchise contract.

Until then, the first solution is honest work. It sorts pins on a map, and it's
one line. I'd take the second only where PostGIS isn't available. Every part of
it that you'd have to maintain is one that PostGIS already has, with more tests
than you will ever write.

The zone itself deserves some suspicion. It says that crossing the river is
impossible, when in truth it's only slow. If Bas and the other Gus were both
busy, our order would wait, although a scooter could be over the bridge in 20
minutes. For now that's an acceptable lie. When it stops being one, you want a
routing engine and not a cleverer polygon.

## Failure modes

### Swapped coordinates

Write latitude first, and Bas is now in the sea south of Yemen. If only some
positions are swapped, you'll notice, since a courier 5,500 kilometers away is
hard to overlook. The bad case is the one where everything is swapped
consistently. Then nothing looks broken, and the distances are merely wrong:

```sql
SELECT round(ST_Distance('POINT(13.50896 52.42240)'::geography,
                         'POINT(13.47695 52.44075)'::geography)) AS bas,
       round(ST_Distance('POINT(52.42240 13.50896)'::geography,
                         'POINT(52.44075 13.47695)'::geography)) AS bas_swapped;
```

```text
 bas  | bas_swapped
------+-------------
 2985 |        4061
```

A database can't know that you mixed them up, but it can know where the city is.
That's the job of the `CHECK` on `courier_locations`:

```sql
UPDATE courier_locations SET location = ST_Point(52.44075, 13.47695, 4326)
WHERE courier_id = 540;
```

```text
ERROR:  new row for relation "courier_locations" violates check constraint
        "courier_locations_in_city"
```

Cairo sits at 30 degrees north and 31 east, so there you'd have to draw the box
rather tightly. Everyone else can be generous.

### A distance in the WHERE clause

This query returns the same 29 positions as the one with `ST_DWithin`:

```sql
EXPLAIN (ANALYZE, COSTS OFF)
SELECT count(*) FROM lab_trail
WHERE ST_Distance(location,
                  ST_Point(13.508962, 52.422396, 4326)::geography) < 200;
```

```text
 Finalize Aggregate (actual time=929.228..932.806 rows=1.00 loops=1)
   Buffers: shared hit=1882 read=40751
   ->  Gather (actual time=929.123..932.783 rows=3.00 loops=1)
         ...
               ->  Parallel Seq Scan on lab_trail (actual ... rows=9.67 loops=3)
                     Filter: (st_distance(location, '0101...', true) < '200'...)
                     Rows Removed by Filter: 1460703
```

It measured the distance to all 4.4 million positions and read the whole table,
to find what the other one found with 47 pages. `ST_Distance` doesn't use an
index.[^spatial-queries] It has to produce a number for every row before
anything can be compared with 200. Measure with `ST_Distance` in the `SELECT`
list, and filter with `ST_DWithin`. Drop the scratch table when you've seen
enough, unless you want it for exercise 5:

```sql
DROP TABLE lab_trail;
```

### An index on things that move

`courier_locations` has no spatial index, and that's on purpose. We replayed
36,000 position reports, which is an hour of our 600 couriers, without an index
and then with this one:

```sql
CREATE INDEX courier_locations_location_idx
ON courier_locations USING gist (location);
```

The script is [`report.sql`](./code/geo/report.sql). It moves every courier onto
one straight road, so run `geo/schema.sql` again before each round and once more
at the end.

```sh
docker compose exec db pgbench -n -c 4 -t 9000 \
  -f /code/geo/report.sql -U delivery delivery
```

| After 36,000 reports             | No index | With the GiST index |
| -------------------------------- | -------- | ------------------- |
| HOT updates                      | all      | 27 of 36,000        |
| Dead rows left behind            | 66       | 35,973              |
| Pages in the table               | 12       | 136                 |
| Pages in its indexes             | 4        | 297                 |
| Pages read for the three nearest | 12       | 379                 |

Without the index, every report is a HOT update, the cheap kind from
[chapter 5](./internals.md). The half-empty pages are there to make room for
them.[^hot] The index ends that, because `location` is precisely the column that
changes every time. Then each report leaves a dead row and new entries in both
indexes, until vacuum comes by.

Now look at the last line. The search got worse, too, because it had to climb
over all those dead entries.

To be fair to the index, we squeezed the hour into less than ten seconds, and
autovacuum never got a turn. With a whole hour to work in, it would keep the
damage smaller. But it would be sweeping all evening to protect an index over 12
pages, and Postgres can read 12 pages without any help. The PostGIS manual
suggests a spatial index once a table has more than a few thousand
rows.[^spatial-index] For rows that move every minute, measure first. Exercise 7
starts you off.

### Positions that are too old

You have met Carmen. The opposite happens as well. A phone whose clock is a day
fast writes a position from tomorrow, and our upsert then rejects every true
report as too old. For a whole day the courier is frozen in place, and looks
fresher than anyone. Dispatch may send him to a restaurant near a corner he left
hours ago. Exercise 3 has one of those. And a phone that runs three minutes slow
never looks fresh at all, so its owner gets no orders and wonders what he did
wrong.

## Observe it

Start with age, because everything else assumes it's fine:

```sql
SELECT count(*) AS couriers,
       count(*) FILTER (WHERE recorded_at > now() - interval '2 minutes')
         AS fresh,
       count(*) FILTER (WHERE recorded_at > now() + interval '10 seconds')
         AS from_the_future
FROM courier_locations;
```

If `fresh` drops during a shift, phones have stopped reporting, and dispatch is
quietly working with fewer people. Alert on that. `from_the_future` should be
zero. (In our replayed evening, `fresh` falls to zero after two minutes, because
no phone is really out there.)

Then the orders that nobody has taken. Ask `orders`, because a job that has used
up its attempts isn't in `jobs` any more:

```sql
SELECT o.id, r.name AS restaurant, j.state, j.attempts, j.last_error
FROM orders AS o
JOIN restaurants AS r ON r.id = o.restaurant_id
LEFT JOIN (
  SELECT payload, attempts, last_error, 'waiting' AS state
  FROM jobs WHERE kind = 'assign_courier'
  UNION ALL
  SELECT payload, attempts, last_error, 'given up'
  FROM jobs_dead WHERE kind = 'assign_courier'
) AS j ON (j.payload ->> 'order_id')::bigint = o.id
WHERE o.status IN ('placed', 'preparing') AND o.courier_id IS NULL
ORDER BY o.placed_at;
```

A shortage or a badly drawn zone shows up here first. "Given up" needs a phone
call, and an empty `state` means that nobody ever queued the job. Here that's
everyone but Bram.

A restaurant outside every zone will never get a courier at all. It's worth
checking after each change to the zones:

```sql
SELECT r.id, r.name
FROM restaurants AS r
WHERE NOT EXISTS (
  SELECT FROM delivery_zones AS z
  WHERE ST_Covers(z.area,
                  ST_Point(r.longitude, r.latitude, 4326)::geography));
```

And for the table that is rewritten every minute, compare HOT updates with all
updates. If somebody adds that index after all, this is where you'll see it:

```sql
SELECT n_tup_upd, n_tup_hot_upd, n_dead_tup, idx_scan, last_autovacuum
FROM pg_stat_user_tables
WHERE relname = 'courier_locations';
```

## When to leave Postgres

**You need time instead of distance.** Couriers ride on streets, and a street
has one-way signs, bridges, and hills. OSRM finds shortest paths in road
networks, from OpenStreetMap data, for cars, bikes, and people on foot.[^osrm]
Valhalla does this too, and can also compute a whole matrix of travel
times.[^valhalla] Keep PostGIS in front. Let it pick the ten candidates who are
free, fresh, and near, and ask the engine to rank just those. If you'd rather
stay inside the database, pgRouting brings shortest-path algorithms to
PostGIS.[^pgrouting] It suits a network you edit yourself more than a map of the
whole country.

**You serve the map itself.** PostGIS can produce vector tiles with
`ST_AsMVT`,[^mvt] and for your zones and hexagons that's a fine use of it. For
the streets underneath, buy tiles or host them as files. They're the same for
everyone and change slowly, so they belong in a cache.

**Positions arrive faster than one primary can write them.** Do the arithmetic
before you worry. Our 600 couriers send 10 reports a second. On an Apple M4 Pro,
with Postgres 18.7 in Docker held to a single CPU, the script above managed
about 4,800 a second, with four clients and a commit for each. At one report a
minute, that's more than 200,000 couriers. If you do get there, keep only the
latest positions in memory somewhere, and write a sample of them to Postgres.

In all three cases the zones and the orders stay where they are.

## Cheat sheet

| You want to                       | Do this                                                       |
| --------------------------------- | ------------------------------------------------------------- |
| Store a place                     | `geography(Point, 4326)`                                      |
| Make a point                      | `ST_Point(longitude, latitude, 4326)::geography`              |
| Find what is within a radius      | `WHERE ST_DWithin(a, b, meters)`                              |
| Show the distance                 | `ST_Distance(a, b)` in the `SELECT` list                      |
| Find the nearest few              | `ORDER BY location <-> $1 LIMIT 3`                            |
| Test whether a point is in a zone | `ST_Covers(area, location)`                                   |
| Index places that stand still     | `USING gist (location)`                                       |
| Keep places that move             | One row each, `fillfactor = 50`, no spatial index while small |
| Catch swapped coordinates         | A `CHECK` on `ST_X` and `ST_Y`                                |
| Count by area                     | `h3_latlng_to_cell(location, 7)` and `GROUP BY`               |
| Know what a number means          | `geography` answers in meters, `geometry` in its own units    |
| Measure without PostGIS           | Scale longitude by `cosd(latitude)`. One degree is 111,195 m  |

## Self-check

Answers are in [appendix A](./solutions.md).

1. Why is courier 160 nearer than Bas in degrees and further away in meters?
2. The index returned 46 positions and the query counted 29. Is something wrong
   with the index?
3. `AssignNearest` takes its dispatch lock in one statement and searches in the
   next. What could go wrong if both were in the same statement?
4. Why does a spatial index on `courier_locations` slow down the search as well
   as the updates?
5. A new zone is drawn, and it overlaps the South bank. What does the dispatcher
   do with a restaurant that lies in both?

## Exercises

1. **Easy.** Find the five restaurants closest to Quiet Table 1644 and their
   distances in meters. Then order the same query by degrees. Does the list
   change?
2. **Easy.** A customer lives on a houseboat at 52.47 north, 13.43 east. Which
   zone is that? Explain what you see.
3. **Medium, broken.** Run the statement below. Then report a true position for
   Gus with the upsert, at `now()`. Explain why he doesn't move. Repair his row,
   and change the write so that it can't happen again.

   ```sql
   UPDATE courier_locations
   SET recorded_at = now() + interval '1 day'
   WHERE courier_id = 181;
   ```

4. **Medium.** Put a B-tree on `courier_positions (latitude, longitude)` and
   count the positions in a box of 400 by 400 meters. Do it around Quiet Table,
   and then around the city center, at 52.50 north and 13.40 east. Compare the
   pages, and explain why the center costs so much more.
5. **Medium, slow.** Ruben runs this on `lab_trail` and complains. Make it read
   fewer than 100 pages without changing the result.

   ```sql
   SELECT courier_id,
          min(round(ST_Distance(location, 'POINT(13.508962 52.422396)')))
            AS closest
   FROM lab_trail
   GROUP BY courier_id
   HAVING min(round(ST_Distance(location, 'POINT(13.508962 52.422396)')))
            <= 150;
   ```

6. **Hard.** On Saturdays the market fills a square of about 600 meters around
   52.440 north, 13.460 east, and no bike gets through. Cut it out of the South
   bank, and list the restaurants that have just lost their zone. Then put it
   back.
7. **Hard.** At how many couriers does a spatial index on their latest position
   begin to pay? Build tables of 600, 6,000, and 60,000 invented couriers, with
   and without the index, and compare the pages for "the three nearest". Which
   cost does your experiment leave out?

## Mini-project

Dispatch the whole evening. Run `geo/schema.sql` and `queue/schema.sql` again,
take the courier off order 999963, and move the positions to now. Queue one
`assign_courier` job for each of the 78 orders that are placed or preparing. Put
a sleep of a second in the handler's body first, or they'll be done before
you've found the process id. Then start two copies of `assign-nearest`, kill one
of them with `kill -9` halfway, and let the other finish.

Then prove these with SQL:

- No courier has two of the 78 orders.
- Every courier is in the zone of the restaurant.
- Every order without a courier still has a job, and its `last_error` says why.

At least one order will be left over. Look at where its restaurant is, and at
which courier you'd call. Then change the rule so that an order may cross the
river once it has waited for five attempts, and say what that costs the
customer.

## Sources

[^geography]:
    PostGIS Project Steering Committee,
    [_Data Management: Geography Data Type_](https://postgis.net/docs/manual-3.7/using_postgis_dbmanagement.html#PostGIS_Geography),
    PostGIS 3.7 Manual, 2026.

[^spatial-index]:
    PostGIS Project Steering Committee,
    [_Data Management: Spatial Indexes_](https://postgis.net/docs/manual-3.7/using_postgis_dbmanagement.html#build-indexes),
    PostGIS 3.7 Manual, 2026.

[^spatial-queries]:
    PostGIS Project Steering Committee,
    [_Spatial Queries: Using Spatial Indexes_](https://postgis.net/docs/manual-3.7/using_postgis_query.html#using-query-indexes),
    PostGIS 3.7 Manual, 2026.

[^point]:
    PostGIS Project Steering Committee,
    [_ST_Point_](https://postgis.net/docs/manual-3.7/ST_Point.html), PostGIS 3.7
    Manual, 2026.

[^knn]:
    PostGIS Project Steering Committee,
    [_<->_](https://postgis.net/docs/manual-3.7/geometry_distance_knn.html),
    PostGIS 3.7 Manual, 2026.

[^gbox]:
    PostGIS contributors,
    [_liblwgeom.h.in_](https://github.com/postgis/postgis/blob/master/liblwgeom/liblwgeom.h.in),
    PostGIS source code, 2026.

[^covers]:
    PostGIS Project Steering Committee,
    [_ST_Covers_](https://postgis.net/docs/manual-3.7/ST_Covers.html), PostGIS
    3.7 Manual, 2026.

[^valid]:
    PostGIS Project Steering Committee,
    [_ST_IsValid_](https://postgis.net/docs/manual-3.7/ST_IsValid.html), PostGIS
    3.7 Manual, 2026.

[^from-geojson]:
    PostGIS Project Steering Committee,
    [_ST_GeomFromGeoJSON_](https://postgis.net/docs/manual-3.7/ST_GeomFromGeoJSON.html),
    PostGIS 3.7 Manual, 2026.

[^mvt]:
    PostGIS Project Steering Committee,
    [_ST_AsMVT_](https://postgis.net/docs/manual-3.7/ST_AsMVT.html), PostGIS 3.7
    Manual, 2026.

[^license]:
    PostGIS contributors,
    [_PostGIS Licensing_](https://github.com/postgis/postgis/blob/master/LICENSE.TXT), 2026.

[^geojson]:
    Howard Butler et al.,
    [_The GeoJSON Format_](https://www.rfc-editor.org/rfc/rfc7946.html#section-3.1.1),
    RFC 7946, IETF, 2016.

[^gist]:
    PostgreSQL Global Development Group,
    [_Index Types: GiST_](https://www.postgresql.org/docs/18/indexes-types.html#INDEXES-TYPE-GIST),
    PostgreSQL 18 Documentation, 2025.

[^polygon]:
    PostgreSQL Global Development Group,
    [_Geometric Types: Polygons_](https://www.postgresql.org/docs/18/datatype-geometric.html#DATATYPE-POLYGON),
    PostgreSQL 18 Documentation, 2025.

[^earth]:
    PostgreSQL Global Development Group,
    [_earthdistance_](https://www.postgresql.org/docs/18/earthdistance.html),
    PostgreSQL 18 Documentation, 2025.

[^advisory]:
    PostgreSQL Global Development Group,
    [_Explicit Locking: Advisory Locks_](https://www.postgresql.org/docs/18/explicit-locking.html#ADVISORY-LOCKS),
    PostgreSQL 18 Documentation, 2025.

[^isolation]:
    PostgreSQL Global Development Group,
    [_Transaction Isolation: Read Committed_](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED),
    PostgreSQL 18 Documentation, 2025.

[^hot]:
    PostgreSQL Global Development Group,
    [_Heap-Only Tuples (HOT)_](https://www.postgresql.org/docs/18/storage-hot.html),
    PostgreSQL 18 Documentation, 2025.

[^h3]:
    Uber Technologies, [_H3: Introduction_](https://h3geo.org/docs/), H3 4.x
    documentation, 2026.

[^h3-sizes]:
    Uber Technologies,
    [_Tables of Cell Statistics Across Resolutions_](https://h3geo.org/docs/core-library/restable),
    H3 4.x documentation, 2026.

[^h3-pg]:
    h3-pg contributors, [_h3-pg_](https://github.com/postgis/h3-pg/tree/v4.2.3),
    README and API reference, version 4.2.3, 2025.

[^osrm]:
    Project OSRM,
    [_Open Source Routing Machine_](https://project-osrm.org/), 2026.

[^valhalla]:
    Valhalla contributors,
    [_Valhalla Docs_](https://valhalla.github.io/valhalla/), 2026.

[^pgrouting]:
    pgRouting Community, [_pgRouting Project_](https://pgrouting.org/), 2026.

## Further reading

- Regina Obe and Leo Hsu, _PostGIS in Action_, 3rd edition, Manning, 2021. The
  long version of the third solution, by two people from the project.
- The [PostGIS workshop](https://postgis.net/workshops/postgis-intro/), for an
  afternoon with real map data and a gentle start on projections.
- [Geospatial Indexing](../../system-design/data-and-storage/geospatial-indexing.md)
  in this handbook, on geohashes, quadtrees, and what sets H3 apart from them.
