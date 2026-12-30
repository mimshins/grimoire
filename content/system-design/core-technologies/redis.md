---
title: Redis
summary:
  An in-memory data-structure server that runs every command on one thread, used
  for caches, counters, leaderboards, and short-lived shared state.
type: technology
status: reviewed
tags: [databases, caching, key-value, in-memory]
last-verified: 2026-12-30
covers: Redis Open Source 8.10
terms:
  Sorted set: "#data-types"
  RDB snapshot: "#persistence"
  Append-only file: "#persistence"
  AOF: "#persistence"
  Redis Sentinel: "#replication-and-sentinel"
  Redis Cluster: "#redis-cluster"
  Hash slot: "#redis-cluster"
  Hash tag: "#redis-cluster"
  Pipelining: "#transactions-scripts-and-pipelining"
requires:
  - ../core-concepts/caching.md
  - ../core-concepts/replication.md
---

# Redis

## TL;DR

- Redis keeps data structures (strings, hashes, lists, sets, sorted sets,
  streams) in the memory of one process and serves commands on them.
- One thread runs every command to completion, in order. So each command is
  atomic without locks, and one slow command stalls every client.
- Redis acknowledges a write from memory. By default, only a periodic snapshot
  reaches the disk, and the primary feeds its replicas asynchronously. A crash
  or a failover can therefore lose acknowledged writes.
- The data set must fit in RAM. Redis Cluster spreads it over nodes by 16,384
  hash slots, and a multi-key command must stay inside one slot.
- Reach for it for hot, derived state: caches, counters, rate limiters,
  leaderboards, sessions. Keep the record that you must not lose in a database.

## What it is

Nearly every request touches some state: a session, a counter, a ranking. If you
keep it in a disk-based database, every request pays for another query. If you
keep it in the memory of each application server, every server holds a different
copy.

Redis is a _data-structure server_. It holds strings, lists, sets, and other
native types in memory and lets many clients operate on them with
commands[^types]. Its promise is rich operations, each one atomic, at memory
speed. A command usually costs less than a microsecond of processing, so a
client mostly waits for the network. That takes about 200 µs on a 1 Gbit/s
link[^latency]. Redis usually holds data that you could rebuild, which makes it
a natural [cache](../core-concepts/caching.md).

## How it works

### One thread, one command at a time

Redis serves all clients from one thread running an
[event loop](../../software-engineering/runtime-and-performance/event-loops-and-thread-pools.md#the-event-loop).
The thread takes a command from a socket, runs it to completion against memory,
and moves to the next[^latency]. Three things follow.

- **No locks.** Two commands never run at once, so no command needs a lock.
- **Every command is atomic.** `INCR` reads, adds, and writes with nothing in
  between: an
  [atomic operation](../concurrency-and-transactions/atomic-operations.md#atomic-operations)
  for free.
- **One slow command stalls every other client**[^latency].

Picture a `DEL` of a huge value that holds the thread for two seconds, while
4,000 small commands arrive every second. By the end, 8,000 of them are waiting,
although each needs less than a microsecond of work.

Other threads never run commands. Background threads free memory and do slow
I/O. Optional I/O threads, off by default, read requests and write
replies[^conf].

### Data types

A key names one value, and the value's type decides which commands
apply[^types].

| Type       | Holds                             | The job it does                                                                                                                         |
| ---------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| String     | A sequence of bytes               | A cached value, or a counter                                                                                                            |
| Hash       | Field–value pairs                 | A record such as a session                                                                                                              |
| List       | Strings in insertion order        | A queue                                                                                                                                 |
| Set        | Unique strings, unordered         | Membership: who is in a group                                                                                                           |
| Sorted set | Unique strings ordered by a score | A [leaderboard](../interview-problems/top-k.md), or a sliding-window [rate limiter](../interview-problems/rate-limiter.md)[^sortedsets] |
| Stream     | An append-only log of entries     | An event feed read by consumer groups[^streams]                                                                                         |

A large _sorted set_ finds a member through a hash table and keeps score order
in a second structure. That is why adding a member or asking for its rank costs
O(log N)[^sortedsets]. In 8.10 the second structure is a skip list. Redis 8.12
replaces the pair with a B+ tree and a compact hash index, which take much less
memory[^zset-source][^redis-812]. You should also know three more types by name:
bitmaps,
[geospatial indexes](../data-and-storage/geospatial-indexing.md#geohash), and
HyperLogLog, a
[probabilistic](../data-and-storage/probabilistic-data-structures.md#hyperloglog)
estimate of how many distinct items it saw[^types].

### Expiry and eviction

Any key can carry a [TTL](../core-concepts/caching.md#expiry-and-invalidation).
Redis reclaims expired keys when a client touches them and in a background
scan[^conf]. Separately, `maxmemory` caps the data set and `maxmemory-policy`
decides what happens at the cap. The default, `noeviction`, answers writes that
need memory with an error. The other policies evict keys, either from all keys
(`allkeys-*`) or only from those with a TTL (`volatile-*`). They choose by an
approximated LRU or LFU, among other orders, and sample five keys by
default[^conf]. [Caching](../core-concepts/caching.md#eviction) explains the
algorithms.

### Persistence

Memory does not survive a crash, so Redis can copy it to disk in two ways. An
_RDB snapshot_ is the whole data set at one moment in one compact file. To write
it, Redis forks, and the child writes the file while the parent keeps serving.
The two processes share memory pages copy-on-write[^persistence]. By default a
snapshot starts 3,600 s after 1 change, 300 s after 100, or 60 s after
10,000[^conf]. A crash loses everything since the last one.

The _append-only file_ (AOF) logs every write command, and a restart replays
it[^persistence]. It is off by default[^conf], and what it can lose depends on
`appendfsync`[^persistence]:

| `appendfsync`        | The log is forced to disk                 | A crash can lose                    |
| -------------------- | ----------------------------------------- | ----------------------------------- |
| `always`             | Before Redis sends the reply              | Nothing that Redis acknowledged     |
| `everysec` (default) | Once a second, by a background thread     | About one second of writes          |
| `no`                 | When the kernel decides (on Linux, ~30 s) | Whatever the kernel had not flushed |

So on a write, Redis:

- applies it in memory,
- appends it to the AOF and to the stream that feeds the replicas,
- and then acknowledges it.

Only under `always` does the reply wait for the disk[^persistence], and it never
waits for a replica[^replication]. That is why "acknowledged" means "applied in
the primary's memory".

```figure
name: redis-durability
alt:
  "Three rows of twenty writes on one axis: acknowledged to clients, on the
  primary's disk, and on the replica. After a crash, lost writes are crossed
  out."
mode: rdb
every: 10
crash: 14
replica: true
guide:
  - "**Each column** is one write, acknowledged in that tick. **A filled
    square** is a write that copy holds. **A crossed square** was acknowledged
    and is gone if you recover from that copy."
  - "**A tick under the disk row** is a snapshot or an fsync. One second is four
    ticks, and the replica is always two writes behind."
  - "Step through the four persistence modes with the crash at write 14, then
    choose _fsync always_ and look at what a failover still loses."
```

_Figure: Each mode buys a shorter gap between the last write on disk and the
crash. Only `always` closes that gap, and nothing here closes the replica's._

The figure opens on snapshots. The last one covers write 10, so a restart after
the crash loses writes 11 to 14. The replica holds 12 writes, so a failover
loses only two. Now choose _fsync always_. The restart loses nothing, but the
failover still loses the same two.

### Replication and Sentinel

Replication is
[single-leader](../core-concepts/replication.md#single-leader-replication) and
[asynchronous](../core-concepts/replication.md#synchronous-and-asynchronous-followers):
the primary (_master_ in the documentation) streams its writes to replicas and
does not wait for them[^replication]. `WAIT` blocks a client until some replicas
have acknowledged, which makes a loss less likely but not
impossible[^replication].

_Redis Sentinel_ is a separate process that watches a primary and runs the
[failover](../distributed-coordination/failover.md). A failover goes like this:

- A configured number of Sentinels, the _quorum_, must agree that the primary is
  unreachable.
- A majority of all the Sentinels must authorize the promotion of a replica.
- Clients then ask Sentinel for the new address[^sentinel].

Run at least three Sentinels, on machines that fail independently. The failover
discards whatever the old primary held beyond the promoted replica[^sentinel].

### Redis Cluster

_Redis Cluster_ [shards](../core-concepts/sharding.md) the keys without a proxy.
Every key maps to one of 16,384 _hash slots_, computed as
`CRC16(key) mod 16384`, and each primary owns a subset of the slots[^cluster].
This is a fixed table instead of a
[hash ring](../core-concepts/consistent-hashing.md). Any node accepts any
command. A node that does not own the key's slot answers `MOVED` with the slot
and the owner's address. The client retries there and remembers the map, so in a
stable cluster clients go straight to the right node[^cluster].

Each primary has its own replicas, and a replica takes over once a majority of
primaries authorize it[^cluster]. A command, transaction, or script that names
several keys works only if they all hash to one slot. A _hash tag_ forces that:
when a key contains `{…}`, only the text inside the braces is hashed, so
`{u42}:cart` and `{u42}:orders` share a slot[^cluster].

### Transactions, scripts, and pipelining

One command is atomic, but two in a row are not. A key holds a player's best
score, 900. Two servers `GET` it at the same time, one with a new score of 950
and one with 920. Both see 900, so both decide to write. If 920 lands last, the
better score is gone.

`MULTI` … `EXEC` queues commands and runs them as one block that no other
client's command can interrupt. A command that Redis refuses to queue cancels
the whole block. There is no rollback: if a command fails while the block runs,
the rest still run[^transactions]. `WATCH` makes `EXEC` abort when a watched key
has changed, which is
[optimistic locking](../concurrency-and-transactions/atomic-operations.md#compare-and-set)[^transactions].
The block alone would not save the 950, because each server read before its
block began. If each server calls `WATCH` before its `GET`, the later `EXEC`,
with 920, aborts. That server reads again, finds 950, and gives up. A
server-side script does the same job in one call and is usually simpler and
faster[^transactions].

With _pipelining_, a client sends several commands without waiting for each
reply. This saves
[round trips](../core-concepts/networking-essentials.md#counting-round-trips)[^latency]
but promises nothing about atomicity.

## What it is good at

- **Caching.** Redis reads from memory, sets a TTL per key, and evicts keys when
  memory fills[^conf]. See [Caching](../core-concepts/caching.md) and, for the
  herd behind one expired key,
  [Cache Stampede](../reliability/cache-stampede.md).
- **Counters and rate limiters.** `INCR` is atomic, so concurrent increments are
  never lost[^latency], and a sorted set gives a sliding window[^sortedsets].
  See [Rate Limiting](../reliability/rate-limiting.md#sliding-window-log).
- **Leaderboards.** A sorted set updates a score and reads a rank or a range in
  O(log N)[^sortedsets].
- **Sessions.** A hash per
  [session](../networking-and-security/authentication-and-authorization.md#sessions-and-self-contained-tokens)
  with a TTL gives every server the same view[^sessions].
- **Short-lived coordination.** `SET key value NX PX 30000` creates a key, with
  an expiry, only if it is absent. That gives you a lock that is
  [good enough to avoid duplicate work](../distributed-coordination/leases-and-fencing.md#two-reasons-to-lock)[^locks].
- **Lightweight queues and streams.** A list is a queue. A stream adds consumer
  groups and acknowledgements[^streams], with the guarantees described in
  [Message Queues](../core-concepts/message-queues.md#delivery-guarantees).

## Limits and failure modes

- **The data set must fit in memory.** At `maxmemory` under the default policy,
  writes that need memory fail with an error while reads go on[^conf].
- **A failover can lose acknowledged writes.** The primary replies before its
  replicas have the write. If it dies then, the promoted replica never saw
  it[^sentinel]. `min-replicas-to-write` refuses writes when no replica is close
  enough, which bounds the window without closing it[^replication].
- **No persistence plus auto-restart can erase everything.** A primary without
  persistence restarts empty, and its replicas copy the empty data
  set[^replication].
- **Big values and O(N) commands block the server.** `KEYS`, a big set
  intersection, or `DEL` on a value with millions of elements holds the thread.
  The last of these can hold it for seconds[^latency][^conf]. Use `SCAN` and
  `UNLINK` instead.
- **Fork costs latency and memory.** The fork runs on the command thread and
  copies the page table, which is 48 MB for a 24 GB instance. With transparent
  huge pages on, a busy instance then copies nearly all of its memory[^latency].
  By default, Redis tries to turn them off for its own process[^conf]. A big
  snapshot can stop Redis from serving for up to a second[^persistence].
- **A lock on Redis is not safe by itself.** The key can vanish in a failover,
  if the primary dies before its replica receives it. The promoted replica then
  gives the same lock to a second client while the first still works. Redis's
  own documentation says to add
  [fencing tokens](../distributed-coordination/leases-and-fencing.md#fencing-tokens)[^locks].
- **Cluster cannot run a multi-key operation across slots**[^cluster]. One key
  also lives on one node, so you cannot spread a single huge value.

## Operating it

The defaults favor speed over durability: snapshots only, no AOF, no eviction,
and no replica required for a write[^conf]. Before production, set these:

- The memory cap and its policy.
- The persistence mode.
- Whether a write needs a replica (`min-replicas-to-write`, with
  `min-replicas-max-lag` at 10 s by default).
- In a cluster, how long a node may be unreachable before failover
  (`cluster-node-timeout`, 15 s)[^conf].

Then watch `latest_fork_usec` and the slow log, and disable transparent huge
pages in the kernel[^latency].

## Choosing it

**Reach for it when** all of these are true:

- The state is hot.
- It fits in RAM.
- It wants a structure richer than a blob.
- You could rebuild it, or lose part of it, without harm.

**Look elsewhere when** one of them is false:

| Instead of it                                                        | When                                                                                                               |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| A database: [PostgreSQL](./postgresql.md), [DynamoDB](./dynamodb.md) | The data is the record: it must survive a failover, outgrow memory, or be queried by more than its key             |
| Memcached                                                            | A plain cache is enough: its servers store opaque values, do not replicate, and do not know each other[^memcached] |
| [Kafka](./kafka.md)                                                  | The log must outlive memory or a failover: a Redis stream is one key, replicated asynchronously[^streams]          |
| [ZooKeeper](./zookeeper.md)                                          | A lock or an election must be correct, not merely likely                                                           |

## Worked example

**The situation.** A game runs week-long tournaments. Each has 2 million
players, score updates peak at 4,000 per second, and every screen shows the top
100 and the player's own rank. Points only go up, and prizes follow the final
ranks. These are givens of the exercise, not a real system.

**Step 1 — Model the data.** One sorted set per tournament: the member is the
player, the score is their points. An update is `ZINCRBY lb:t42 50 p:1017`, the
top is `ZRANGE lb:t42 0 99 REV WITHSCORES`, and a rank is
`ZREVRANK lb:t42 p:1017`. Those cost O(log N), O(log N + 100), and O(log
N)[^sortedsets], where log₂ of 2,000,000 is about 21. Each is one command, so
concurrent updates cannot lose each other.

**Step 2 — Size it against the one thread.** At 4,000 updates per second, each
command has 1 s ÷ 4,000 = 250 µs of the thread, against a typical cost below a
microsecond[^latency]. The danger is what runs beside them. `ZRANGE lb:t42 0 -1`
returns 2 million members, and `DEL lb:t42` frees them inline. Either one stalls
every player[^sortedsets][^conf]. So read ranges of 100, and retire a tournament
with `UNLINK`.

**Step 3 — Decide what a crash may cost.** At 4,000 updates per second, each
second of loss is 4,000 updates:

| Configuration                                     | Window            | Updates lost, up to |
| ------------------------------------------------- | ----------------- | ------------------- |
| Default: snapshots only, and the 60 s rule fires  | 60 s              | 240,000             |
| AOF, `everysec`, restart from disk                | 1 s[^persistence] | 4,000               |
| Failover, replica required within the default lag | 10 s[^conf]       | 40,000              |
| AOF, `always`, restart from disk                  | none              | 0                   |

At this write rate, Redis reaches the 10,000-change save point in 2.5 s, so the
60-second rule governs. Writes that arrive while Redis writes the file add to
that loss. The failover bound is best effort[^replication] and rarely reached,
because a primary sends a write to its replicas at about the time it
replies[^cluster]. Choose AOF with `everysec`, one replica, three Sentinels, and
`min-replicas-to-write 1`. The `always` setting would make every reply wait for
an [fsync](../data-and-storage/storage-engines.md#pages-buffers-and-the-log) and
would leave the failover window as it is.

One replica has a price here. While it is away, the primary refuses writes.
After a failover, the promoted replica refuses them until it has a replica of
its own[^replication]. A second replica avoids most of that.

```figure
name: redis-durability
alt:
  The same three rows of writes, set to an append-only file with fsync every
  second and one replica. A crash after write 14 loses two writes either way.
mode: everysec
crash: 14
replica: true
guide:
  - "**Squares and ticks** read as in the figure above."
  - "This is the configuration chosen in step 3. Move the crash across a whole
    second and watch the loss climb to three writes and fall back to zero."
```

_Figure: With the chosen configuration a restart loses less than one second of
writes, and a failover loses the replica's lag whatever the fsync policy._

**Step 4 — Close the last second.** A prize cannot depend on updates that may
vanish. So the database holds each player's total and Redis holds a view of it.
The application commits the total, then runs `ZADD lb:t42 GT <total> p:1017` in
place of `ZINCRBY`. After a restart or a failover, it resends every total
committed since 15 s before the crash. That margin is longer than either window.
`GT` ignores a total that is not higher than the stored one[^zadd]. So a
repeated or late total changes nothing, while replaying `ZINCRBY` would count
twice.

**The result.** One sorted set serves 4,000 updates a second and rank reads in
O(log N). A crash costs about a second of updates, and an
[idempotent](../concurrency-and-transactions/atomic-operations.md#atomic-idempotent-commutative)
replay restores them. Redis did not become the record of who won. It also cannot
spread one leaderboard over several nodes, so the application has to split a
tournament that is too large for one node's memory.

## In an interview

**Name it when** nearly every request reads or bumps some state, and that state
needs more than get and set. Examples are a rate limiter, a leaderboard, and a
session store.

**Say it in one breath:** "I'll keep the leaderboard in a Redis sorted set.
Updates and rank reads are O(log N), and atomic because one thread runs every
command. I'll treat it as a view, because Redis acknowledges from memory and
replicates asynchronously."

**Then name the cost you are accepting:**

- The data must fit in RAM.
- A failover can drop the newest writes.
- One slow command stalls every client.

**Expect these follow-ups:**

- The primary dies. What is lost, and how do you bound it?
- How do you grow past one node, and which commands stop working when you do?
- Can it be your lock service?

## Self-check

<details>
<summary>Why does <code>INCR</code> need no lock, and what does that design cost?</summary>

One thread runs each command to completion before the next starts, so nothing
can interleave with the read, the add, and the write. The cost is that an O(N)
command on a big value delays every client for as long as it runs.

</details>

<details>
<summary>AOF with <code>everysec</code> and one replica. The primary's machine loses power. What can be lost?</summary>

A restart from disk loses up to about a second of acknowledged writes, namely
those after the last fsync. A failover loses whatever the replica had not
received. No fsync setting changes that, because the primary never waited for
the replica.

</details>

<details>
<summary>In a cluster, a transaction that touches <code>cart:42</code> and <code>stock:42</code> is refused. Why, and what does the fix cost?</summary>

The keys almost surely hash to different slots, and Cluster runs a multi-key
operation only inside one. The fix is a hash tag: `{42}:cart` and `{42}:stock`
hash only the `42`. The cost is that everything with one tag lives on one node,
so a popular tag is a hot spot.

</details>

<details>
<summary>A primary runs without persistence, with replicas, under a supervisor that restarts it. What is the danger?</summary>

After a crash the primary restarts with an empty data set, quickly enough that
no failover happens. The replicas then synchronize with it and discard their
copies. Either persist on the primary or stop it from restarting on its own.

</details>

## Related

- [Caching](../core-concepts/caching.md) — the strategies, TTLs, and eviction
  algorithms Redis is most often used to implement.
- [Failover](../distributed-coordination/failover.md#rto-and-rpo) — the steps
  Sentinel automates, and how to state the loss as a recovery point.
- [Leases and Fencing](../distributed-coordination/leases-and-fencing.md) — what
  a Redis lock needs before it can protect anything, and the Redlock debate.
- [Design a News Feed](../interview-problems/news-feed.md) — a stored feed per
  user as a sorted set, sized in bytes per entry.

## Sources

[^types]:
    Redis. "Redis data types." Redis documentation, 2026.
    <https://redis.io/docs/latest/develop/data-types/>

[^sessions]:
    Redis. "Redis session store." Redis documentation, 2026.
    <https://redis.io/docs/latest/develop/use-cases/session-store/>

[^latency]:
    Redis. "Diagnosing latency issues." Redis Open Source documentation, 2026.
    <https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/>

[^conf]:
    Redis. "redis.conf." Redis Open Source 8.10.3, 2026.
    <https://raw.githubusercontent.com/redis/redis/8.10.3/redis.conf>

[^persistence]:
    Redis. "Redis persistence." Redis Open Source documentation, 2026.
    <https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/>

[^replication]:
    Redis. "Redis replication." Redis Open Source documentation, 2026.
    <https://redis.io/docs/latest/operate/oss_and_stack/management/replication/>

[^sentinel]:
    Redis. "High availability with Redis Sentinel." Redis documentation, 2026.
    <https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/>

[^cluster]:
    Redis. "Redis cluster specification." Redis Open Source documentation, 2026.
    <https://redis.io/docs/latest/operate/oss_and_stack/reference/cluster-spec/>

[^transactions]:
    Redis. "Transactions." Redis documentation, 2026.
    <https://redis.io/docs/latest/develop/using-commands/transactions/>

[^sortedsets]:
    Redis. "Redis sorted sets." Redis documentation, 2026.
    <https://redis.io/docs/latest/develop/data-types/sorted-sets/>

[^zadd]:
    Redis. "ZADD." Redis command reference, 2026.
    <https://redis.io/docs/latest/commands/zadd/>

[^zset-source]:
    Redis. "t_zset.c." Redis Open Source 8.12.2, source code, 2026.
    <https://raw.githubusercontent.com/redis/redis/8.12.2/src/t_zset.c>

[^redis-812]:
    Redis. "Redis 8.12.0 release notes." 2026.
    <https://github.com/redis/redis/releases/tag/8.12.0>

[^streams]:
    Redis. "Redis Streams." Redis documentation, 2026.
    <https://redis.io/docs/latest/develop/data-types/streams/>

[^locks]:
    Redis. "Distributed Locks with Redis." Redis documentation, 2026.
    <https://redis.io/docs/latest/develop/clients/patterns/distributed-locks/>

[^memcached]:
    Memcached. "Memcached Documentation: Overview." 2026.
    <https://docs.memcached.org/>
