---
title: Geospatial Indexing
summary:
  How to find what is near a point. Geohash, quadtrees, S2, H3, and R-trees turn
  two dimensions into something an index can search.
type: concept
status: reviewed
tags: [databases, indexing, distributed-systems]
last-verified: 2026-12-30
aliases: [spatial index, proximity search]
terms:
  Geohash: "#geohash"
  Quadtree: "#quadtrees"
  S2: "#s2-and-h3"
  H3: "#s2-and-h3"
  R-tree: "#r-trees"
requires:
  - ../core-concepts/database-indexing.md
---

# Geospatial Indexing

## TL;DR

- A B-tree sorts in one dimension. So an index on `(lat, lon)` narrows a "near
  me" query to a band of latitude, and not to a neighborhood.
- A _spatial index_ does one of two things. It turns a location into one
  sortable key, a cell ID (geohash, S2, H3), or it builds a tree shaped for two
  dimensions (quadtree, R-tree).
- Search with cells in three steps: cover the circle with cells, read the points
  in them, then **filter by true distance**. The cells only propose candidates.
- A near point is not always in the same cell. Search the neighboring cells too,
  or you miss matches across an edge.
- Cell size trades the number of lookups against the number of false positives.
  Density varies, so fixed cells are too full downtown and empty outside.

## Why it matters

"Show the restaurants within 500 m" looks like two range conditions, one on
latitude and one on longitude. A composite
[B-tree](../core-concepts/database-indexing.md#composite-indexes-and-the-leftmost-prefix)
on `(lat, lon)` handles that badly. A range on the first column limits the part
of the index that the database scans. It checks conditions on columns further
right only inside that part[^pg-multi]. So the scan walks every row in the
latitude band, all the way around the globe, and throws most of them away.

A table that covers one city, 30 km wide, does not escape this. The band is 1 km
tall, so it covers 30 km², and the circle covers 0.785 km². With restaurants
spread evenly, the scan reads about 38 for each one that it keeps. Two separate
indexes have the same kind of problem: each returns a long strip, and the
database has to intersect them.

The root problem is order. A B-tree keeps keys on a line, and a map is a plane.
The inventor of the R-tree rejected one-dimensional ordering for exactly this
reason[^guttman]. So you need one of two things. One is a way to lay the plane
out on a line that keeps neighbors mostly together. The other is a tree that
splits the plane itself.

## How it works

### Geohash

Cut the world in half by longitude and record one bit: west is 0, east is 1. Cut
that half by latitude and record another bit. Keep alternating. Each bit halves
the area, and the _interleaved_ bits name one rectangle. A **geohash** writes
those bits as text. Its alphabet has 32 characters[^mysql-geohash], so each one
holds five bits.

Follow a point at 51° north, just west of the prime meridian. It is west, so 0,
and north, so 1. Then it is east of 90° west, north of 45° north, and east of
45° west, so 1 three times. The bits `01111` are 15, which a geohash writes as
`g`.

The useful property is the **prefix**. If you drop characters from the end, you
get the larger cell that contains the point. So all points in a cell sit in one
contiguous range of a sorted index, and an ordinary B-tree or sorted set can
serve it. This way of interleaving two coordinates into one number is also known
as _Z-order_ or a _Morton code_[^pg-zorder].

| Geohash length | Cell width × height at the equator[^es-grid] |
| -------------- | -------------------------------------------- |
| 4              | 39.1 km × 19.5 km                            |
| 5              | 4.9 km × 4.9 km                              |
| 6              | 1.2 km × 609.4 m                             |
| 7              | 152.9 m × 152.4 m                            |
| 8              | 38.2 m × 19 m                                |

Cell dimensions change with latitude, and the table shows the largest
case[^es-grid].

The converse of the prefix property is false. Take two points a few meters
apart, on either side of the prime meridian near London. They encode as
`gcpuzgrb` and `u10hb520`, with not one character in common (computed by
`scripts/experiments/geospatial-indexing.ts`). The very first cut runs between
them, so one starts with 0 and the other with 1. Every cell edge is a smaller
version of that seam. So "shares a long prefix" means near, but near does not
mean "shares a long prefix".

Redis builds its [geospatial commands](../core-technologies/redis.md#data-types)
on this idea. It interleaves latitude and longitude into a 52-bit integer and
stores it as the score of a sorted set[^geoadd].

### Quadtrees

A geohash grid cuts Manhattan as coarsely as an empty desert. A **quadtree**
lets the data decide. Start with one square for the whole area. When a square
holds more points than a chosen capacity, split it into four equal quadrants,
and repeat inside each. Dense places end up with many small leaves, and empty
places end up with a few large ones. In the textbook form for points, the _PR
quadtree_, a leaf holds at most one point[^samet]. The usual adjustment is a
larger capacity per leaf, which is a design choice and keeps the same structure.

```mermaid
flowchart TD
    accTitle: A quadtree that splits only where points are dense
    accDescr: The root square splits into four quadrants. Three sparse ones stay as leaves. The crowded north east quadrant, with 180 points, splits again into four leaves of at most 50.
    R[Whole area, capacity 50] --> L[NW, SW, SE:<br/>sparse leaves]
    R --> NE[NE: 180 points, split]
    NE --> A[40 points]
    NE --> B[50 points]
    NE --> C[48 points]
    NE --> D[42 points]
```

_Figure: Depth follows density, so every leaf holds a bounded number of points._

The leaf with 50 points is exactly full. One more point there splits it, and the
rest of the tree stays as it is.

The name comes from Finkel and Bentley, whose original tree splits at the stored
points themselves, one record per node[^finkel]. Its shape therefore depends on
insertion order[^samet]. You avoid that if you split each square at its middle,
as above. The price of adapting is maintenance. The tree has state that inserts
and deletes reshape, whereas a geohash is a pure function of the coordinates
that every client can compute alone.

### S2 and H3

Treating latitude and longitude as flat x and y distorts a sphere: cells shrink
in width toward the poles. **S2** and **H3** put the grid on the sphere instead,
and both name each cell with a 64-bit ID[^s2][^h3].

**S2** projects the six faces of a cube onto the sphere and splits each cell
into four children, recursively. It numbers cells along a _space-filling curve_
built from six Hilbert curves. This is a path that visits every cell and keeps
cells with close numbers close on the ground[^s2]. It is the geohash idea with a
better-behaved curve, so a region becomes a few ranges of IDs.

**H3**, from Uber, projects onto an icosahedron (twenty triangles) and tiles it
with hexagons, with 12 unavoidable pentagons. It has 16 resolutions, each with
cells one seventh the area of the one before[^h3]. The reason for hexagons is
neighbors. A hexagon's center is the same distance from all six neighboring
centers. A square has two such distances, one to edge neighbors and one to
corner neighbors[^h3]. With hexagons, "everything within _k_ rings" is a good
approximation of a circle, and it is simple to smooth values such as demand
across cells.

The price is nesting. Four squares tile their parent exactly, but seven hexagons
cannot. So an H3 child is only approximately inside its parent, and when you cut
an ID short to get the parent, you get some distortion[^h3].

### R-trees

Cells index points well, but a delivery zone, a road, or a country is a shape
with extent. An **R-tree** indexes the _bounding box_ of each object, which is
the smallest rectangle that contains it. It is a balanced tree like a B-tree,
with nodes sized to disk pages. Each entry in an inner node is the box that
encloses everything under it[^guttman]. A search descends into every child whose
box overlaps the query. Boxes may overlap one another, so one search can follow
several branches[^guttman].

The box is only a stand-in for the shape. An L-shaped delivery zone leaves one
corner of its box empty, and an address in that corner matches the box without
being in the zone. PostGIS implements an R-tree on PostgreSQL's
[GiST](../core-technologies/postgresql.md#index-types) framework. The index is a
first filter on boxes, and an exact geometric test then checks the
survivors[^postgis]. For its `geography` type it builds a sphere-based index,
and `ST_DWithin` uses it for a radius query in meters[^postgis].

### Searching nearby cells

With any cell scheme, a radius query is the same pipeline:

```mermaid
flowchart TD
    accTitle: A radius query over cells
    accDescr: Cover the circle with cells and read each cell's key range from the index. Compute the true distance of every candidate, keep those inside the radius, and sort them.
    A[Point and radius] --> B[Cover circle with cells]
    B --> C[Read each cell's key range]
    C --> D[Compute true distance]
    D --> E[Drop false positives]
    E --> F[Sort and return]
```

_Figure: The index narrows the candidates, and only the distance check decides._

The trap is the first step. The query point can sit right beside an edge, so its
own cell holds only part of the circle. The fix is to search the cell and its
neighbors. Redis does this. It checks the center cell and the eight around it,
then discards what falls outside the shape[^geoadd]. A 3×3 block covers the
circle only while the radius is no longer than a cell side. That is why you
choose the cell size from the radius. A library can do better than a fixed
block. S2 can approximate a region with a collection of cells of mixed
sizes[^s2]. H3 can list the cells within _k_ steps of a cell[^h3].

```figure
name: geohash-search
alt:
  A 3 km map with geohash cells and a search circle whose center sits just beside
  a cell edge. Points are marked as true matches, false positives, missed
  matches, or never read, with the counts for each.
radius: 450
guide:
  - "**The cross** is the query point, 40 m east of a cell edge. **The dashed
    circle** is the search radius."
  - "**Lines** are geohash cell edges. **Shaded cells** are the ones read from
    the index."
  - "**A filled square** is a true match: read, and inside the circle. **A hollow
    square** is a false positive: read, then rejected by the distance check."
  - "**An X** is a missed match: inside the circle, in a cell never read. **A
    dot** was never read and did not need to be."
  - "**Geohash length** sets the cell size: longer means smaller cells."
  - "**Try:** at length 6, turn the neighbors on and watch the X marks vanish
    while false positives jump. Then switch to length 7 and see 3×3 become too
    small."
```

_Figure: Without neighbors, you lose matches across an edge. With them, you pay
in false positives that only a distance check removes._

The figure opens on one cell of length 6. It finds 7 of the 13 points in the
circle and misses 6. With the neighbors, it finds all 13, but it reads 118
candidates to do so. Length 7 with neighbors has no false positives, which looks
better. It also misses 7 points, because nine small cells do not cover the
circle.

## Trade-offs

| Scheme   | Follows density?  | Polygons and shapes   | Cost of moving a point                  | Where you get it                                                |
| -------- | ----------------- | --------------------- | --------------------------------------- | --------------------------------------------------------------- |
| Geohash  | No, fixed cells   | Cover with cells      | Rewrite one sorted key                  | Redis[^geoadd], Elasticsearch grid[^es-grid]                    |
| Quadtree | Yes, splits       | Points, mostly        | Move between leaves, may split or merge | Your own code, PostgreSQL SP-GiST can build quadtrees[^postgis] |
| S2       | No, choose levels | Cover with cells      | Recompute one ID                        | A library[^s2]                                                  |
| H3       | No, choose levels | Sets of hexagons[^h3] | Recompute one ID                        | A library[^h3]                                                  |
| R-tree   | Yes, boxes fit    | Native                | Comparatively expensive[^lee]           | PostGIS on GiST[^postgis]                                       |

The "cost of moving" column is about the structure. The store updates an index
entry for a cell ID like any other value, and you pay for that on every write.

How to choose, as a rule of thumb:

- **Points, in a store you already run:** use its built-in support. That means
  [Redis](../core-technologies/redis.md) for live positions.
  [PostgreSQL](../core-technologies/postgresql.md) with PostGIS suits data you
  also query by other columns. Choose
  [Elasticsearch](../core-technologies/elasticsearch.md) when location is one
  filter next to text search.
- **Areas, containment, intersection:** an R-tree.
- **Aggregating by area** (demand per zone): H3 or another cell grid, because
  the cell ID is a group-by key.
- **Sharding by place:** a cell ID on a space-filling curve makes a natural
  [shard key](../core-concepts/sharding.md#choosing-a-shard-key).

## Failure modes

- **Missed matches at edges.** A search of one cell works in every test where
  the point is central, then fails beside an edge. In the script's run of 500 m
  searches over length-6 cells, reading only the query's own cell loses 47% of
  the true matches on average. Nothing reports the loss, because the user sees a
  normal list.
- **Radius outgrows the cell size.** A 3×3 block silently stops covering the
  circle when someone raises the maximum radius. Derive the cell size from the
  radius.
- **Hot cells.** A stadium or a city center puts far more points and queries in
  one cell than the average. As a shard key, that cell is a
  [hot shard](../core-concepts/sharding.md#hot-shards-and-skew). Split it to a
  finer level, or add replicas for reads.
- **Edges of the world.** Planar arithmetic breaks at the antimeridian and near
  the poles. Stores have their own limits: Redis accepts latitudes only within
  about ±85.05° and measures distance on a sphere, with up to 0.5%
  error[^geoadd].
- **Stale positions.** An object that stops reporting stays in the index at its
  last location until something removes it.

## In practice

- Redis `GEOSEARCH` returns members inside a circle or box. Its cost grows with
  the number of elements in the area it has to examine, and not only with the
  number it returns[^geosearch].
- Elasticsearch groups `geo_point` values into geohash buckets for map
  views[^es-grid].
- Uber built H3 to bucket marketplace events into hexagons and, for example, to
  measure supply and demand per cell for surge pricing[^h3].

## Worked example

**The situation.** A courier app shows dispatchers the free couriers within 500
m of a restaurant. These are the givens of the exercise, not of a real company.
There are 30,000 couriers online, spread evenly over 600 km² (50 per km²), and
each reports its position every 5 seconds.

**Step 1 — Size the answer and the writes.** The circle is 0.785 km², so it
holds about 39 couriers. Writes arrive at 30,000 ÷ 5 = 6,000 per second, and
each one moves a point. A disk-based R-tree is a poor home for this because its
updates are comparatively expensive[^lee]. Also, a position is worthless a few
seconds later, so durability buys little. Keep live positions in memory and
write history elsewhere, asynchronously.

**Step 2 — Pick the cell size.** More, smaller cells hug the circle better, but
they cost more lookups. These are averages over many random query points:

| Cells read for 500 m            | Cells | Candidates | Area ÷ circle |
| ------------------------------- | ----- | ---------- | ------------- |
| Length 5, 3×3 block             | 9     | 10,751     | 273.8         |
| Length 6, 3×3 block             | 9     | 336        | 8.6           |
| Length 6, only cells that touch | 4.5   | 168        | 4.3           |
| Length 7, 9×9 block             | 81    | 94         | 2.4           |
| Length 7, only cells that touch | 47.7  | 56         | 1.4           |

All from `scripts/experiments/geospatial-indexing.ts`, at equator cell sizes.
Length 5 reads hundreds of times too much. Length 7 reads little extra but needs
many lookups. **Take length 6 and the 3×3 block**, which means nine lookups and
336 distance computations, and that is cheap in memory. Its cells are 610 m on
the short side, so it covers 500 m. A 1 km option in the product would need a
different choice.

**Step 3 — Handle movement.** Hold a map from cell ID to the set of couriers in
it, and one from courier to current cell, position, and last-seen time. An
update rewrites the position, and touches the sets only when the cell changes.
At 5 m/s a courier covers 25 m between reports, and only 20% of reports change
even a length-7 cell. With length-6 cells, the share is smaller still.

**Step 4 — Expire the silent.** A phone that loses signal must disappear. When
you read, skip entries older than, say, 15 seconds (three missed reports), and
sweep them out periodically. If the positions live in a Redis sorted set
instead, note that Redis sets a timeout on a key[^expire] and not on one member
of the set. So keep a second sorted set of last-seen times and use it to remove
stale members.

**Step 5 — Name what the grid did not solve.**

- "Free within 500 m" is straight-line distance. A river or a one-way system
  makes the closest courier the slowest one, so rank the 39 by travel time
  afterwards.
- Couriers are not spread evenly. The lunch district will have far more than 50
  per km², so size the distance checks for the densest cell.
- Picking one courier for one order, without two dispatchers taking the same
  one, is a concurrency problem, not an index problem.

**The result.** The design is an in-memory grid of length-6 cells, which you
search 3×3 and filter by true distance. It answers with nine lookups and absorbs
6,000 updates a second as small in-place writes.

## In an interview

**Bring it up when** the design asks for "nearby", "within", or "which zone is
this in". Typical cases are ride hailing, delivery, store finders, and
geofences.

**Say it in one breath:** "I'll map each location to a cell ID, so that a normal
sorted index or in-memory map can fetch a cell; for a radius query I read the
cell and its neighbors, then filter by real distance."

**Then name the cost you are accepting:** fixed cells ignore density, and the
candidate set is several times the answer.

**Expect these follow-ups:**

- Why not an index on latitude and longitude?
- What if the nearest driver is just across a cell edge?
- How do you choose the cell size? What changes downtown?
- Drivers move every few seconds. What does that do to your index?
- Geohash, quadtree, S2, H3, R-tree: why yours?

## Self-check

<details>
<summary>Two points share no geohash prefix. How far apart are they?</summary>

You cannot tell. A long shared prefix means they are close. But two points that
are meters apart on either side of a major cell edge can share nothing.

</details>

<details>
<summary>You search the query's cell and its eight neighbors. When is that not enough?</summary>

When the radius is larger than a cell side. The circle can then reach past the
3×3 block, so use larger cells or cover more of them.

</details>

<details>
<summary>What do hexagons give up to get equidistant neighbors?</summary>

Exact nesting. Seven hexagons do not tile a larger hexagon, so a child cell is
only approximately inside its H3 parent. Squares nest exactly.

</details>

<details>
<summary>When would you choose an R-tree over cell IDs?</summary>

When the data are shapes with extent, such as zones and roads, and the questions
are containment or intersection. It indexes their bounding boxes and checks the
exact geometry afterwards.

</details>

## Related

- [Database Indexing](../core-concepts/database-indexing.md) — the B-tree that
  cell IDs are stored in, and why column order matters.
- [Design a Ride-Hailing Service](../interview-problems/ride-hailing.md) — live
  positions and matching, where this index is one part.
- [Sharding](../core-concepts/sharding.md) — splitting the map across machines,
  and the hot cell that follows.
- [Redis](../core-technologies/redis.md) — the in-memory store with geohash
  commands built in.
- [PostgreSQL](../core-technologies/postgresql.md) — GiST, the framework under
  PostGIS's R-tree.
- [Elasticsearch](../core-technologies/elasticsearch.md) — location filters next
  to full-text search.
- [Vector Search](./vector-search.md) — "nearest" in hundreds of dimensions,
  where these structures stop helping.

## Sources

[^pg-multi]:
    PostgreSQL Global Development Group. "Multicolumn Indexes." PostgreSQL
    documentation.
    <https://www.postgresql.org/docs/current/indexes-multicolumn.html>

[^guttman]:
    Antonin Guttman. "R-Trees: A Dynamic Index Structure for Spatial Searching."
    SIGMOD 1984. <http://www-db.deis.unibo.it/courses/SI-LS/papers/Gut84.pdf>

[^es-grid]:
    Elastic. "Geohash grid aggregation." Elasticsearch Reference.
    <https://www.elastic.co/docs/reference/aggregations/search-aggregations-bucket-geohashgrid-aggregation>

[^mysql-geohash]:
    Oracle. "Spatial Geohash Functions." MySQL 8.4 Reference Manual.
    <https://docs.oracle.com/cd/E17952_01/mysql-8.4-en/spatial-geohash-functions.html>

[^pg-zorder]:
    PostgreSQL Global Development Group. "Z-order routines for fast index
    build," comment in `src/backend/access/gist/gistproc.c`. PostgreSQL 18
    source.
    <https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/access/gist/gistproc.c>

[^samet]:
    Hanan Samet. "The Quadtree and Related Hierarchical Data Structures." ACM
    Computing Surveys 16(2), 1984.
    <http://users.umiacs.umd.edu/~ramanid/cmsc878R/p187-samet.pdf>

[^finkel]:
    R. A. Finkel, J. L. Bentley. "Quad Trees: A Data Structure for Retrieval on
    Composite Keys." Acta Informatica 4, 1974.
    <https://cse.usf.edu/~tuy/Literature/QTree-ACTAInfo74.pdf>

[^geoadd]:
    Redis. "GEOADD." Command reference.
    <https://redis.io/docs/latest/commands/geoadd/>

[^geosearch]:
    Redis. "GEOSEARCH." Command reference.
    <https://redis.io/docs/latest/commands/geosearch/>

[^expire]:
    Redis. "EXPIRE." Command reference.
    <https://redis.io/docs/latest/commands/expire/>

[^s2]:
    Google. "S2 Cells." S2 Geometry developer guide.
    <https://s2geometry.io/devguide/s2cell_hierarchy>

[^h3]:
    Isaac Brodsky. "H3: Uber's Hexagonal Hierarchical Spatial Index." Uber
    Engineering, 2018. <https://www.uber.com/blog/h3/>

[^postgis]:
    PostGIS Project. "Data Management." PostGIS manual, chapter 4.
    <https://postgis.net/docs/using_postgis_dbmanagement.html>

[^lee]:
    Mong Li Lee, Wynne Hsu, Christian S. Jensen, Bin Cui, Keng Lik Teo.
    "Supporting Frequent Updates in R-Trees: A Bottom-Up Approach." VLDB 2003.
    <https://www.vldb.org/conf/2003/papers/S19P01.pdf>
