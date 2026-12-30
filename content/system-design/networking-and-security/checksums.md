---
title: Checksums
summary:
  A short value computed from data so that a later reader can tell the bytes
  changed by accident. Check it end to end, because no single layer sees every
  hop.
type: concept
status: reviewed
tags: [fault-tolerance, storage, networking, hashing, data-integrity]
last-verified: 2026-12-30
aliases: [checksum, error-detecting code]
terms:
  Internet checksum: "#sums-and-the-internet-checksum"
  CRC: "#cyclic-redundancy-checks"
  CRC-32C: "#cyclic-redundancy-checks"
  End-to-end argument: "#the-end-to-end-argument"
  Silent data corruption: "#why-it-matters"
  Scrubbing: "#verify-on-write-on-read-and-in-the-background"
requires:
  - ../core-concepts/networking-essentials.md
---

# Checksums

## TL;DR

- A _checksum_ is a short value computed from data and kept with it. If it
  differs when you recompute it, the bytes changed. It detects damage, but it
  neither repairs it nor proves who wrote the data.
- Disks, memory, network cards, routers, and software bugs change bytes without
  reporting an error, and each layer's own check covers only its own hop. The
  check that counts is **end to end**: you compute it where the data is created
  and verify it where the data is used.
- Sums are cheap and blind to reordering. **CRC-32C** always catches short
  bursts and has its own CPU instruction. No checksum stops an attacker, which
  takes a keyed MAC.
- Verify on write, on every read, and by background **scrubbing**. Decide in
  advance what a mismatch does: retry, read another replica, repair, alarm.

## Why it matters

Saltzer, Reed, and Clark tell of a network at MIT whose gateways checked every
packet on each hop. One gateway swapped a pair of bytes about once in every
million bytes while it copied data between its buffers. The hop checks never saw
it, because nothing protected the data inside the gateway. Some source files
that crossed it repeatedly were corrupted, and their owners had to compare them
with old listings by hand[^saltzer].

That is _silent data corruption_: data that changed with no error from the
component that changed it. It is common:

- **On networks**, between 1 packet in 1,100 and 1 in 32,000 failed the TCP
  checksum in traces from 1998 to 2000. The CRCs on those links should let
  through only about 1 error in 4 billion. The authors could infer likely causes
  for about half of the errors. They range from memory errors to bugs in TCP
  stacks[^stone].
- **On disks**, a study of 1.53 million drives over 41 months found more than
  400,000 checksum mismatches. At least one mismatch hit 0.86% of nearline and
  0.065% of enterprise disks, and the drives reported nothing[^bair].

## How it works

### What a checksum promises

The writer computes a function of the data, a few bits long, and stores or sends
it with the data. The reader recomputes it and compares. Different values mean
that the data or the checksum changed. Equal values mean _probably_ unchanged:
many inputs share an _n_-bit value, so random damage lands on the same value
about once in 2<sup>_n_</sup>[^stone].

Algorithms differ in that width and in which _patterns_ of damage they always
catch, such as single flipped bits or short bursts. And a checksum only detects.
To repair, you need a second copy, a replica or parity.

### Sums and the Internet checksum

The simplest check is a sum. An invoice stores the amount 1050 with its digit
sum, 6. If the amount becomes 1950, the digits add up to 15, and the reader
knows that something changed. If two digits trade places and it becomes 1500,
the sum is still 6, and the reader accepts the wrong amount.

A sum of the bytes ignores order in the same way, so it does not see swapped
bytes. It also misses two errors that cancel, such as one byte up by 16 and
another down by 16.

The _Internet checksum_, which IP, TCP, and UDP use[^stone], adds 16-bit words
in ones' complement arithmetic. There, a carry out of the top wraps into the
bottom. The sender stores the complement of the sum. The receiver adds
everything, checksum included, and expects all ones. You can take the sum in any
order and in pieces, so it is fast and easy to update when one field
changes[^rfc1071]. For the same reason, it cannot see two words trade places.

It catches every burst of 15 bits or fewer. It also catches every 16-bit burst
except all ones turned to all zeros or the reverse, since both are zero in ones'
complement. On random data it misses about 1 error in 2<sup>16</sup>. Real data
can be worse. One simulation sent real files over a network that lost parts of
packets, and the checksum missed about 1 in 2<sup>10</sup>[^stone].

### Cyclic redundancy checks

A _cyclic redundancy check_ (CRC) treats the bits as a polynomial, divides it by
a fixed _generator_ polynomial, and keeps the remainder. A CRC is linear. It
misses damage only when the pattern of flipped bits is itself a multiple of the
generator. So detection depends on the error's shape, not on the data[^koopman].
That gives guarantees:

- **Every burst** no longer than the CRC — 32 bits for a 32-bit CRC[^koopman].
- **Every error of a few bits**, up to a length set by the polynomial. CRC-32,
  Ethernet's, catches any five flipped bits only up to 268 bits of data, and any
  three up to 91,607. The Castagnoli polynomial, _CRC-32C_, catches any five up
  to 5,243 bits[^koopman]. In bytes, those limits for five flips are about 33
  and 655, so a 4 KB page has neither guarantee.
- **Anything else**, except about once in 2<sup>32</sup>[^stone].

CRC-32C has a second advantage. The x86 `CRC32` instruction divides by 11EDC6F41
in hex, which is Castagnoli's polynomial, not Ethernet's[^intel][^koopman].

### Fast hashes and cryptographic hashes

Non-cryptographic hashes such as xxHash give 64 or 128 bits at memory speed.
XXH3 measured 59.4 GB/s with AVX2 instructions on an Intel i7-9700K. A rate
above the speed of RAM needs input that is already in the CPU cache.
Cryptographic hashes in the same benchmark ran at 0.6–1.1 GB/s[^xxhash]. Their
quality is statistical: they pass a hash-quality test suite[^xxhash], but they
give no guarantee for error shapes. What they buy is width, with a random miss
once in 2<sup>64</sup>.

None of these resists a person. They need no secret key, so whoever changes the
data can compute a matching value. xxHash's documentation rules it out where
attacks matter[^xxhash]. Checksums detect accidents. To detect tampering, you
need a keyed MAC (see
[Hashing, Encoding, and Encryption](./hashing-encoding-encryption.md#hmac)).

```figure
name: checksum-catch
alt:
  A 32-byte block in hex with four checks computed over it (a byte sum, the
  Internet checksum, CRC-32, and SHA-256). Controls flip bits, swap bytes, or
  zero a run, and each check gets a verdict.
guide:
  - "**Each square** is one byte of a 32-byte record, in hex, after its offset."
  - "**An outlined, bold byte** differs from the original block."
  - "**The table** recomputes each check over the current bytes and compares it
    with the value stored for the original. The verdict _caught_ means it
    changed, and **MISSED** means the damage left it equal."
  - "Pressing a control again shows a second case of that damage. Try **flip 2
    bits** and **swap 2 bytes** twice each and watch the sums miss what CRC-32
    catches. Then **zero 4 bytes**, where the Internet checksum cannot tell ffff
    from 0000."
```

_Figure: Sums miss damage that keeps the total, such as swapped bytes and errors
that cancel. CRC-32 catches every case here, and it always catches bursts of up
to 32 bits._

Start with **swap 2 bytes**, which is what the MIT gateway did. The first press
swaps bytes 0 and 1, inside one 16-bit word. The byte sum misses it, and the
Internet checksum catches it. The second press swaps bytes 2 and 26. Each is the
high half of its word, so both sums miss it.

### The end-to-end argument

Several things can break a file move between two disks:

- the disk
- software that buffers and copies
- a processor or memory fault
- the network
- a crash

A network that guarantees delivery removes only one of these threats. So the
application must still checksum the file at the ends and retry on a mismatch.
Once it does, the network's checks only make retries rarer. They do not make the
result correct[^saltzer]. That is the _end-to-end argument_.

```mermaid
flowchart TD
    accTitle: Which checks cover which part of the path
    accDescr: A link CRC protects each wire separately. Only a checksum that the application computes and verifies spans router memory, host memory, and the disk.
    A[Writer computes checksum] --> B[Sender kernel and NIC]
    B -->|link CRC| C[Router memory]
    C -->|link CRC| D[Receiver kernel and NIC]
    D --> E[Receiver application]
    E --> F[Disk]
    F --> G[Reader verifies checksum]
```

_Figure: A link CRC guards one wire, so damage done inside a router or a host
passes every link check[^stone]. Only the checksum computed at the top and
verified at the bottom spans every step._

Follow two bytes that trade places in the router's memory. The first link CRC
was already checked, and it was right. The router computes the second one over
the damaged bytes, so that one is right too. If both bytes are the same half of
their words, TCP's checksum misses the swap as well, and the disk stores it.
Then only the reader at the bottom can notice.

TCP's checksum does not close the gap. By the same traces, between 1 in 16
million and 1 in 10 billion of all packets are damaged and still pass it. A few
faulty hosts or paths cause a large share of the errors. The authors' advice: if
your application cares, checksum data before you hand it to TCP. Even IPsec acts
too late, often after the data has crossed the network card's DMA
engine[^stone].

### Verify on write, on read, and in the background

- **On write**, the receiver verifies before it acknowledges, while the sender
  can still resend. S3 rejects an upload whose checksum does not match with a
  `BadDigest` error[^s3].
- **On read**, the reader verifies before use. By default, PostgreSQL 18 updates
  a data page's checksum when it writes the page and checks it on every
  read[^postgres].
- **In the background**, a _scrub_ reads data nobody asked for, recomputes its
  checksum, and repairs a mismatch from redundancy. Without it, damage waits for
  the worst moment. In the disk study, 8% of the mismatches surfaced during RAID
  reconstruction, after a disk failed. The authors advise scrubbing more
  often[^bair].

### Where the checksum lives

A checksum stored inside its block cannot catch a block that is whole but wrong.
A block says `balance 80`, and a program overwrites it with `balance 50`. The
disk acknowledges the write but never makes it. The next read returns
`balance 80` with the checksum of `balance 80`, and they match. This is a _lost
write_. A _misdirected write_ puts a valid block in the wrong place[^bair].
There are two answers:

- **Keep the checksum apart.** ZFS stores each block's checksum in the pointer
  to it, so the tree of checksums validates itself up to the root[^zhang].
- **Check identity too.** The storage systems in the disk study keep each
  block's owner and offset beside its checksum and compare them on read[^bair].
  RocksDB changed its file format so that misplaced data fails verification as
  often as random corruption[^rocksdb].

### On a mismatch

- **In flight:** discard and retry, because the sender still has a good copy.
- **At rest, with redundancy:** read another replica or rebuild from parity,
  then rewrite the bad copy. ZFS, for one, falls back to a redundant copy whose
  checksum matches[^zhang].
- **At rest, with no good copy:** fail loudly, as PostgreSQL does by aborting
  the transaction[^pg-failure]. Never serve the damaged bytes as good.
- **Always:** count and alarm. Mismatches cluster on the same disks and nearby
  blocks, and a disk with one tends to produce more[^bair].

## Trade-offs

| Check             | Bits | Catches for certain          | Reach for it for                           |
| ----------------- | ---- | ---------------------------- | ------------------------------------------ |
| Internet checksum | 16   | Bursts of up to 15 bits      | IP, TCP, and UDP, where it is the standard |
| CRC-32C           | 32   | Short bursts, few-bit errors | Pages, blocks, and records                 |
| XXH3              | 64   | No particular pattern        | Large files and objects                    |
| SHA-256           | 256  | No particular pattern        | Naming content, tamper checks with care    |

- **Width against space.** PostgreSQL spends 2 bytes per page[^postgres].
  RocksDB keeps 32 bits of checking power per block, which is a 1 in 4 billion
  chance of missing random corruption[^rocksdb]. A check per block pins damage
  to a block that a reader can fetch again. A check per file only says that
  something is wrong.
- **Other tools do other jobs.** A disk's error-correcting code catches media
  errors but not the silent corruption from firmware bugs and misdirected
  writes[^bair]. Finding replicas that disagree is
  [anti-entropy](../distributed-coordination/gossip-protocols.md#anti-entropy-and-rumor-mongering),
  under
  [leaderless replication](../core-concepts/replication.md#leaderless-replication-and-quorums).

## Failure modes

- **Trusting TCP.** Its 16 bits stop at the receiving host and let through
  enough damage to matter for anything stored or paid for[^stone].
- **Checksumming corrupted bytes.** A checksum that you compute after the damage
  certifies the damage, so every later check reports that the data is good. This
  happens in the same buggy buffer, or on a block that memory corrupted before a
  flush. ZFS does exactly that, and it skips the check on blocks that it serves
  from its cache[^zhang].
- **A checksum that travels with the data.** A stale or misplaced block matches
  its own checksum (see [Where the checksum lives](#where-the-checksum-lives)).
- **Verification off for speed.** You can disable Kafka's consumer check "in
  cases seeking extreme performance"[^kafka], and RocksDB has a no-checksum
  type[^rocksdb]. It saves CPU, but it risks serving damaged data.
- **A checksum where tampering is possible.** The attacker recomputes it.

## In practice

- **RocksDB** checksums each block of its files with XXH3 by default, and
  CRC-32C is among the options[^rocksdb].
- **Kafka** keeps a CRC-32C per record batch and leaves the partition leader
  epoch out of it, so a broker can set that field without recomputing[^kafka].
  See [Kafka](../core-technologies/kafka.md).
- **Amazon S3** takes a checksum with each upload and verifies it before it
  stores the object. The default is CRC-64/NVME, and CRC-32, CRC-32C, xxHash,
  and SHA are also options. Only CRCs combine part checksums into a whole-object
  one for multipart uploads, because they are linear[^s3]. See
  [Amazon S3](../core-technologies/amazon-s3.md#durability).

## Worked example

**The situation.** A log archive takes compressed log segments from application
hosts and stores each on three storage nodes. These are the givens of the
exercise. There are 2,000,000 segments a day, 4 MB each, kept 90 days, on 60
nodes. Somewhere on the path, such as a NIC, a router, a disk, or a bug, one
segment in 100,000 gets damaged. The archive must never hand a reader a damaged
segment without saying so.

**Step 1 — Count the damage, then choose the width.** One in 100,000 of
2,000,000 a day is 20 segments a day, 7,300 a year. The 16-bit Internet checksum
misses about 1 in 2<sup>16</sup> of random damage: 7,300 ÷ 65,536 ≈ 0.11 a year.
If all the damage were as bad as in that simulation, 1 in 2<sup>10</sup>, it
would be 7,300 ÷ 1,024 ≈ 7.1 a year[^stone]. CRC-32C misses 7,300 ÷
2<sup>32</sup>, which is one segment in about 588,000 years, and it has a
hardware instruction. The archive uses CRC-32C.

**Step 2 — Compute it once, at the source.** The producer computes CRC-32C over
the sealed segment's exact bytes and sends it with the segment's id and length.
No hop recomputes it, and every hop only verifies it.

```mermaid
sequenceDiagram
    accTitle: Where the archive computes and checks a segment's checksum
    accDescr: The producer computes CRC-32C once. A storage node verifies it before acknowledging, and the catalog keeps the expected value apart from the data. A reader verifies on every read.
    participant P as Producer
    participant S as Storage node
    participant C as Catalog
    participant R as Reader
    Note over P: compute CRC-32C
    P->>S: segment, id, length, CRC
    Note over S: recompute, compare
    S-->>P: ack only if equal
    P->>C: id, length, CRC
    R->>S: read segment
    R->>C: expected CRC
    Note over R: verify, else read<br/>another replica
    Note over S: scrub every replica<br/>every 14 days
```

_Figure: The value is computed once, where the data is born, and every later
step only compares against it._

**Step 3 — Keep the expected value apart.** The catalog holds each segment's id,
length, and CRC. So the reader catches a node that serves a stale or misplaced
segment, even if the bytes match a checksum stored beside them.

**Step 4 — Budget the scrub.** Stored data is 2,000,000 × 4 MB × 90 days × 3
copies = 2,160 TB. To read it all every 14 days, the fleet needs about 1,786
MB/s. That is 29.8 MB/s per node, a steady load that runs at low priority.

**Step 5 — Wire up the mismatches.** On write, a node refuses the ack. The
producer then resends from its local copy, which it keeps until three acks
arrive. On read, the reader tries another replica and reports the bad one. The
scrubber copies a bad replica again from a good one and drains a node that keeps
failing.

**The result.** The producer computes CRC-32C, and the system verifies it on
write, on read, and every 14 days. That leaves one undetected damaged segment in
about 588,000 years, for under 30 MB/s of scrub reads per node. It cannot catch
damage done before the producer computed it, nor someone who rewrites a segment
and its CRC.

## In an interview

**Bring it up when** data crosses machines or sits on disk for a long time. A
blob store, a replication stream, a [backup](../reliability/backups.md), and a
message log all qualify. The design must then say how it knows the bytes are
still right.

**Say it in one breath:** "I'd compute a CRC-32C where the data is produced and
store it apart from the data. I'd verify it on write, on read, and in a
background scrub. On a mismatch we read another replica and repair the bad one.
I wouldn't rely on TCP's checksum." Name the cost: a few bytes per block, a
little CPU, and scrub bandwidth. Also say that it detects accidents, not
tampering.

**Expect these follow-ups:**

- Why not trust TCP and the disk's own error correction?
- What happens to data damaged before the checksum is computed?
- Would SHA-256 be better? What does it buy, and what does it cost?

## Self-check

<details>
<summary>Ethernet has a CRC on every link and TCP has a checksum. Why does an application still need its own?</summary>

A link CRC guards one wire, so damage inside a router goes out with a valid one.
TCP's 16-bit checksum ends at the receiving host. Neither covers host memory,
software bugs, or the disk. Only the checksum from writer to reader spans them
all.

</details>

<details>
<summary>Why does a sum of the bytes miss two swapped bytes, while a CRC catches them?</summary>

Addition is commutative, so reordering leaves the sum unchanged. In a CRC, every
bit's position sets its weight in the division. A moved byte therefore changes
the remainder unless the difference happens to be a multiple of the generator.

</details>

<details>
<summary>A block's checksum is stored in the block itself. Which failure can it not detect?</summary>

It cannot detect a lost or misdirected write. The disk returns a whole block,
old or misplaced, that matches its own checksum. To catch it, you must store the
expected checksum or the block's identity elsewhere, such as in a parent pointer
or a catalog.

</details>

<details>
<summary>An attacker can modify objects in transit. Is a 64-bit xxHash enough?</summary>

No. It needs no secret key, so the attacker recomputes it for the modified
object. Deliberate change needs a MAC keyed with a secret the attacker lacks.

</details>

## Related

- [Hashing, Encoding, and Encryption](./hashing-encoding-encryption.md) — hashes
  and MACs that detect tampering, while a checksum detects only accidents.
- [Networking Essentials](../core-concepts/networking-essentials.md) — what TCP
  promises, and why its checksum is not the end of the story.
- [Amazon S3](../core-technologies/amazon-s3.md),
  [Kafka](../core-technologies/kafka.md), and
  [PostgreSQL](../core-technologies/postgresql.md) — checksums in an object
  store, a log, and a database's pages.
- [Replication](../core-concepts/replication.md) — the copies a mismatch is
  repaired from.
- [Design a File Storage and Sync Service](../interview-problems/file-sync.md) —
  blocks named by their SHA-256, and verified again after each download.
- [Buffering vs Streaming](./buffering-vs-streaming.md) — a streamed body can be
  checksummed as it flows but verified only once it has all arrived.

## Sources

[^saltzer]:
    Saltzer, Reed, Clark. "End-to-End Arguments in System Design." ACM
    Transactions on Computer Systems 2(4), 1984.
    <https://web.mit.edu/Saltzer/www/publications/endtoend/endtoend.pdf>

[^stone]:
    Stone, Partridge. "When the CRC and TCP Checksum Disagree." SIGCOMM 2000.
    <https://conferences.sigcomm.org/sigcomm/2000/conf/paper/sigcomm2000-9-1.pdf>

[^rfc1071]:
    Braden, Borman, Partridge. "Computing the Internet Checksum." RFC
    1071, 1988. <https://www.rfc-editor.org/rfc/rfc1071>

[^koopman]:
    Koopman. "32-Bit Cyclic Redundancy Codes for Internet Applications."
    DSN 2002.
    <https://users.ece.cmu.edu/~koopman/networks/dsn02/dsn02_koopman.pdf>

[^intel]:
    Intel. "Intel 64 and IA-32 Architectures Software Developer's Manual, Volume
    2: Instruction Set Reference" (CRC32 — Accumulate CRC32 Value). Order number
    325383-093US, 2026. <https://cdrdv2.intel.com/v1/dl/getContent/671110>

[^xxhash]:
    Collet. "xxHash — Extremely fast hash algorithm." README, 2026.
    <https://github.com/Cyan4973/xxHash>

[^bair]:
    Bairavasundaram, Goodson, Schroeder, Arpaci-Dusseau, Arpaci-Dusseau. "An
    Analysis of Data Corruption in the Storage Stack." FAST 2008.
    <https://www.usenix.org/legacy/events/fast08/tech/full_papers/bairavasundaram/bairavasundaram.pdf>

[^zhang]:
    Zhang, Rajimwale, Arpaci-Dusseau, Arpaci-Dusseau. "End-to-end Data Integrity
    for File Systems: A ZFS Case Study." FAST 2010.
    <https://www.usenix.org/legacy/event/fast10/tech/full_papers/zhang.pdf>

[^postgres]:
    PostgreSQL Global Development Group. "PostgreSQL 18 Documentation: Data
    Checksums" and "Database Page Layout." 2026.
    <https://www.postgresql.org/docs/18/checksums.html>,
    <https://www.postgresql.org/docs/18/storage-page-layout.html>

[^rocksdb]:
    RocksDB. "include/rocksdb/table.h" — `ChecksumType` and
    `format_version`. 2026.
    <https://github.com/meta/rocksdb/blob/main/include/rocksdb/table.h>

[^pg-failure]:
    PostgreSQL Global Development Group. "Developer Options"
    (`ignore_checksum_failure`). PostgreSQL 18 Documentation.
    <https://www.postgresql.org/docs/18/runtime-config-developer.html>

[^kafka]:
    Apache Kafka 4.4 Documentation. "Message Format" and "Consumer Configs"
    (`check.crcs`). 2026.
    <https://kafka.apache.org/44/implementation/message-format/>,
    <https://kafka.apache.org/44/configuration/consumer-configs/>

[^s3]:
    Amazon Web Services. "Checking object integrity in Amazon S3" and "Checking
    object integrity for data uploads." Amazon S3 User Guide, 2026.
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/checking-object-integrity.html>,
    <https://docs.aws.amazon.com/AmazonS3/latest/userguide/checking-object-integrity-upload.html>
