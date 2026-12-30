---
title: Complexity in Practice
summary:
  How the cost of code grows with its input, where that bites in real systems,
  and when constants and memory layout matter more than the growth class.
type: concept
status: reviewed
tags: [performance, data-structures, hashing]
last-verified: 2026-12-30
aliases: [Big O notation, time complexity, algorithmic complexity]
terms:
  Asymptotic complexity: "#how-work-grows"
  Amortized cost: "#average-worst-and-amortized"
  Cache locality: "#constants-and-caches"
  Accidental quadratic behavior: "#hidden-loops-in-ordinary-code"
  Catastrophic backtracking: "#regular-expressions-that-backtrack"
  Hash flooding: "#hash-flooding"
---

# Complexity in Practice

## TL;DR

- **Big O** says how the work grows when the input grows. Ten times more input
  means ten times more work for `O(n)` and a hundred times more for `O(n²)`.
- It ignores constant factors, so at small sizes the "worse" algorithm can win.
  Memory layout changes those constants a lot.
- Production trouble often comes from a loop you did not see. It hides in a
  library call, a search inside another loop, or a regular expression.
- Averages can be attacked. Someone who picks your input can pick the worst
  case, for example by sending keys that all collide in a hash table.
- Ask three questions: how large can `n` get, who chooses the input, and what
  runs once per item?

## Why it matters

Code that is fine in a test can stop a service in production, because the test
had 100 items and production has a million. Nothing in the code changed. The
input grew, and the work grew much faster than the input.

In 2021 a player of the game GTA Online, writing as t0st, investigated a load
time of about six minutes. The game read about 63,000 shop items, and before
storing each one it compared it with every item already stored. That is 63,000 ×
63,000 ÷ 2, or about two billion comparisons[^gta]. A hash table, which finds an
item without scanning the others, would have avoided almost all of them.

Complexity analysis lets you see this early, and tells you when not to care.

## How it works

### How work grows

Count the basic steps a piece of code performs, such as comparisons or copies,
as a function of the input size `n`. You count steps rather than seconds because
seconds depend on the machine.

_Asymptotic complexity_ describes how that count behaves when `n` is large.
**Big O notation** writes it as an upper bound. `O(n²)` means the steps are at
most some fixed number times `n²`, once `n` is large enough. So you drop
constant factors and smaller terms: `3n² + 10n + 7` is `O(n²)`.

The word "large" matters. Big O promises something about growth, and promises
nothing about which of two programs is faster on your input today.

### The classes you meet

| Class        | Typical code                        | n = 10 | n = 1,000 | n = 1,000,000    |
| ------------ | ----------------------------------- | ------ | --------- | ---------------- |
| `O(1)`       | Read an array element by index      | 1      | 1         | 1                |
| `O(log n)`   | Binary search in a sorted array     | 3      | 10        | 20               |
| `O(n)`       | One pass over a list                | 10     | 1,000     | 1,000,000        |
| `O(n log n)` | A good comparison sort              | 33     | 9,966     | about 20 million |
| `O(n²)`      | Compare every item with every other | 100    | 1,000,000 | 10¹²             |

The numbers are the formulas with a constant of 1, so read them as shapes. The
last row is where trouble lives. A step that is harmless at a thousand items
runs a million million times at a million items.

Exponential classes such as `O(2ⁿ)` are worse again. At `n = 30` that is about a
billion steps, and at `n = 60` it is about 10¹⁸. You meet them in code that
tries every combination, and in some regular expression engines.

### Average, worst, and amortized

One operation can have several costs, and you should know which one a claim
means.

- The **worst case** is the cost on the least favorable input.
- The **expected** or **average case** assumes something about chance: random
  input, or a random choice made by the algorithm.
- The **amortized cost** is the most that a long run of operations can cost in
  total, divided by their number. No chance is involved.

A _dynamic array_ is the standard amortized example. It is the growable list of
most languages: `list` in Python, `ArrayList` in Java, `Vec` in Rust. It keeps
its items in one block with some spare room. An append into spare room is one
step. An append into a full block allocates a bigger block and may copy every
item. So one append costs `O(n)` in the worst case.

The trick is to grow in proportion to the size. Start with room for one item and
double the block whenever it is full. Appends 2, 3, and 5 find it full, and they
copy 1, 2, and 4 items. The other five copy nothing, so eight appends copy 7
items. A million appends copy 1,048,575 old items in total, about one per
append. That makes an append `O(1)` amortized. If instead the block grows by a
fixed 1,000 slots, the same appends copy about 500 million items[^script].
CPython 3.15 adds only about an eighth extra, which its source says is still
enough for amortized linear time over many appends[^cpython]. With that rule the
script counts about 8 copies per append, if every growth moves the block. That
is the price of wasting less memory[^script].

Amortized is a promise about the total. One unlucky append still pays for the
whole copy, which matters if you have a
[latency target](../../system-design/core-concepts/numbers-to-know.md) for every
request.

A _hash table_ is the standard expected-case example. It runs a _hash function_
on each key to get a number, and uses that number to pick a slot, often called a
_bucket_. Two keys that pick the same bucket _collide_. While keys spread out, a
lookup checks very few entries, so it costs `O(1)` on average. If all keys
collide, a lookup scans them all, which is `O(n)`, and inserting `n` keys costs
`O(n²)`[^crosby].

To tell amortized from expected, ask whether an unlucky input can break the
claim. It cannot for the doubling array, which copies the same total whatever
items you append. It can for the hash table.

Libraries defend that average in different ways. Since Java 8, `HashMap` turns a
crowded bucket into a balanced tree, a sorted tree that stays shallow. For keys
that can be ordered, the worst case drops from `O(n)` to `O(log n)`[^jep180].
Rust's `HashMap` instead mixes a random secret, the _seed_, into its hash
function by default. An outsider then cannot easily predict which keys
collide[^rusthash].

### Constants and caches

Big O drops constants, and on real hardware the constants are far from equal.
The main reason is memory.

A processor does not fetch one value at a time from main memory. It fetches a
block called a _cache line_ and keeps recent lines in small, fast memories
called _caches_. It also guesses that a program reading forward will keep
reading forward, and loads lines early. This is _prefetching_. Code that touches
memory in neighboring order gets both benefits, and this property is _cache
locality_.

An array stores items side by side. A linked list stores each item in its own
node, with a pointer to the next one, and the nodes can be anywhere. So both
need `n` steps for a full scan, but the steps can differ enormously in cost.

Ulrich Drepper measured this in 2007 on a Pentium 4. His program followed a
linked list with the nodes either laid out in order or shuffled. In order, a
step stayed near 4 processor cycles for tiny lists and about 9 for lists far
larger than the cache. Shuffled, large lists reached 450 cycles and more per
step[^drepper]. From 9 to 450 cycles is a factor of 50. The hardware is old, so
keep the lesson rather than the numbers. Layout alone can make the same `O(n)`
loop tens of times slower.

Sorting libraries use the same fact. Go 1.27's sort switches to insertion sort,
an `O(n²)` method, for pieces of 12 items or fewer[^gosort]. Rust's standard
library does the same for slices of 20 items or fewer, under both its stable
sort (driftsort) and its unstable one (ipnsort)[^rustsort]. On so few items,
constant costs matter more than the growth class. Rust's source names code size
as the reason. A cleverer method can win in a hot loop. In ordinary code, its
larger size causes instruction cache misses that cancel the gain[^rustsort]. The
[worked example](#worked-example) lets you move a crossing point like this.

### Hidden loops in ordinary code

Few people write two nested loops over the same data by accident. The second
loop usually hides inside a call.

```ts
// Each includes() scans `seen`, so n distinct ids cost about n²/2 comparisons.
const seen: string[] = [];
for (const id of ids) if (!seen.includes(id)) seen.push(id);

// One pass. A Set lookup does not scan the other ids.
const unique = [...new Set(ids)];
```

_Accidental quadratic behavior_ is code that does `O(n²)` work where the author
expected `O(n)`. Look for these shapes:

- **A search inside a loop.** `includes`, `find`, or `indexOf` on a list that
  grows with the input.
- **A copy inside a loop.** Building a result as `acc = [...acc, item]` copies
  everything gathered so far on every turn. For 1,000 items, that is 0 + 1 + … +
  999 = 499,500 copies.
- **Removing from the front of an array.** Each removal can shift all later
  items, so draining a queue this way can be quadratic. Use a double-ended
  queue.
- **A helper that rescans.** In GTA Online, a parsing call measured the rest of
  a 10 MB input each time it read one value[^gta].
- **One query per item.** The same shape across a network is the
  [N+1 problem](../../system-design/data-and-storage/n-plus-one.md).

To catch these, ask what each call inside a loop costs. A
[profiler](./profiling.md) finds the ones you missed, provided you run it with a
large input.

### Choosing a structure

Good library documentation states costs. This table condenses the one in Rust's
standard library[^rust]. Here `i` is a position and `n` the size. A cost with no
label holds for every call. _Expected_ assumes that keys spread out, so a hash
map's worst case is still `O(n)`. _Amortized_ allows one slow call, such as a
`O(n)` resize.

| Structure                  | Read at `i` or by key | Insert at `i` or by key | Remove           |
| -------------------------- | --------------------- | ----------------------- | ---------------- |
| Dynamic array (`Vec`)      | `O(1)`                | `O(n−i)` amortized      | `O(n−i)`         |
| Deque (`VecDeque`)         | `O(1)`                | `O(min(i, n−i))` amort. | `O(min(i, n−i))` |
| Linked list (`LinkedList`) | `O(min(i, n−i))`      | `O(min(i, n−i))`        | `O(min(i, n−i))` |
| Hash map (`HashMap`)       | `O(1)` expected       | `O(1)` exp. amortized   | `O(1)` expected  |
| Balanced tree (`BTreeMap`) | `O(log n)`            | `O(log n)`              | `O(log n)`       |

Two things surprise people. Inserting into a linked list is cheap only when you
already hold the node, and reaching position `i` means walking there. Also, the
same documentation says that where costs tie, `Vec` is generally faster than
`VecDeque`, and `VecDeque` than `LinkedList`[^rust].

```mermaid
flowchart TD
    accTitle: Choosing a collection
    accDescr: Start from how you look items up. By key, pick a sorted tree if you need order and a hash map otherwise. Without a key, pick a double-ended queue if you remove from the front and a dynamic array otherwise.
    A{Look up by key?}
    A -->|yes| B{Need key order?}
    A -->|no| C{Take from the front?}
    B -->|yes| D[Balanced tree]
    B -->|no| E[Hash map or set]
    C -->|yes| F[Double-ended queue]
    C -->|no| G[Dynamic array]
```

_Figure: The way you look items up decides most choices, and a dynamic array is
the default when nothing else applies._

An import that must spot repeated product codes looks them up by code, in no
particular order, so it ends at a hash set. If it also had to list the codes
between two values, it would need key order and end at the balanced tree.

## Trade-offs

A lower growth class is usually bought with something.

| You gain                             | You pay                                                        |
| ------------------------------------ | -------------------------------------------------------------- |
| Fast lookup with a hash map or index | Memory, and work to keep it up to date on every write          |
| Amortized appends                    | Spare capacity, and an occasional slow append                  |
| Protection from chosen keys          | A slower hash for some keys, such as small integers[^rusthash] |
| Guaranteed linear-time regex         | No backreferences and no look-around[^rustregex]               |
| A cleverer algorithm                 | More code to get wrong, and often a bigger constant            |

So optimize the growth class where `n` can get large or an outsider controls it.
Where `n` is small and bounded by your own design, such as the seven days of a
week, write the simplest code. Enforce the bound with a limit, or "small" will
quietly stop being true.

## Failure modes

### A load time that grows with the data

Quadratic code rarely fails on the day it ships. It gets slower as the data
grows, until someone notices. The GTA Online author patched the running game.
Each of the two fixes helped. Together they cut the load from about 360 to 110
seconds on the author's own PC. The author later reported that the vendor
shipped a fix[^gta].

```chart
type: bar
title: GTA Online load time with each problem patched
subtitle: One player's PC, 2021. About 63,000 items
unit: s
labels:
  - "As shipped"
  - "Duplicate check fixed"
  - "Parsing fixed"
  - "Both fixed"
series:
  - name: Load time
    values: [360, 270, 170, 110]
source: "[t0st, 2021](https://nee.lv/2021/02/28/How-I-cut-GTA-Online-loading-times-by-70/)."
```

_Figure: Two separate quadratic loops hid in one load, so fixing either alone
left minutes behind._

### Regular expressions that backtrack

Many regular expression engines work by _backtracking_: they try one way to
match, and on failure they go back and try another. Some patterns have so many
ways that the time explodes. This is called _catastrophic backtracking_. Some
writers keep the term for exponential time, and slower growth can do damage too.

In 2016 Stack Exchange was down for 34 minutes. A pattern that trims spaces from
the ends of a line met a post with about 20,000 spaces in a row. The run was not
at the end. Shrink the run to 4 spaces and a letter. From the first space, the
engine checks 4 spaces, meets the letter, and fails. It retries from the second
space and checks 3, then 2, then 1, which makes 10. For 20,000 spaces the same
sum is about 200 million checks. The company's
[postmortem](../working-in-a-team/postmortems.md) calls this quadratic, not
exponential[^stack]. The home page timed out, the load balancer used that page
as its health check, and so it removed every server.

In 2019 Cloudflare deployed a firewall rule whose pattern contained `.*.*=.*` in
essence. Several wildcards compete for the same characters, so the engine tries
many ways to divide them. On the input `x=x` it takes 23 steps, and with 20 `x`
characters after the `=` it takes 555. The rule reached the whole network at
once, exhausted the processors, and caused a 27-minute outage[^cloudflare]. The
test suite did not check for runaway processor use. Among the fixes, Cloudflare
planned to move to engines with run-time guarantees[^cloudflare].

Such engines exist because a classic method avoids backtracking. It tracks all
the possible matches at once. In Russ Cox's 2007 test of one hostile pattern, a
29-character string took Perl over 60 seconds and that method 20
microseconds[^cox]. Rust's `regex` library guarantees `O(m × n)` for one search,
with `m` the size of the pattern and `n` of the text. To get this, it gives up
features such as these two. _Backreferences_ match the same text again, and
_look-around_ checks the text next to a match without consuming it. Finding
_all_ matches can still take `O(m × n²)`[^rustregex]. So limit input length too,
especially when the pattern or the text comes from outside.

### Hash flooding

_Hash flooding_ is an attack on the expected case. The attacker works out many
keys that land in the same bucket and sends them in one request. The server then
does quadratic work for a small message. This is a _denial of service_ attack,
which makes a system unavailable by using up its resources.

Crosby and Wallach described the attack in 2003. They sent an intrusion
detection system less traffic than a dial-up modem carries. After six minutes it
was dropping up to 71% of the packets[^crosby].

The problem still appears. The JSON tool `jq`, up to 1.8.1, used a fixed hash
seed, so anyone could compute colliding keys from the public source. Version
1.8.2 fixed it in 2026 by choosing the seed at random[^jq].

Three defenses work together. Use a hash table that is randomly seeded or that
degrades to a tree. Limit the size and the number of keys you accept. Set a
[time limit](../../system-design/reliability/timeouts-and-retries.md) on the
work, and remember that a timer only helps if the code can be interrupted. A
long computation in an
[event loop](./event-loops-and-thread-pools.md#blocking-the-loop) stalls every
other request with it.

## Worked example

**The situation.** A service imports a product file and drops rows that repeat a
product code. Today's files have 1,000 rows. A new customer will upload 100,000.
These are givens of the exercise, not a real system. So are two costs: the
machine does 100 million comparisons a second, and the set work for one row
costs as much as 20 comparisons.

The current code keeps accepted codes in a list and calls `includes` for each
row.

**Step 1 — Count.** With all codes distinct, row `k` is compared with `k − 1`
codes. The total is `n(n − 1)/2`. At 1,000 rows that is 499,500 comparisons, or
about 5 milliseconds, which is why nobody noticed. At 100,000 rows it is about 5
billion, or 50 seconds[^script].

**Step 2 — Change the structure.** Replace the list with a set. Each row does a
lookup and perhaps an insert, so the work is `O(n)` on average. The JavaScript
standard only promises that a set lookup is faster than a scan on average. It
names hash tables as one way to do that[^ecma].

```ts
type Row = { code: string };

function unique(rows: Row[]): Row[] {
  const seen = new Set<string>();
  return rows.filter(row => {
    if (seen.has(row.code)) return false;
    seen.add(row.code);
    return true;
  });
}
```

With the given constant, 100,000 rows cost 2 million comparison-equivalents, or
0.02 seconds[^script].

**Step 3 — Check the constant.** The set costs more per row, so for tiny files
the list wins. In the model, `n(n − 1)/2` passes `20n` at 42 rows. The figure
drops the `−1` and doubles both sides. That gives `n²` against `40n`, which
cross at 40.

```figure
name: growth-crossover
alt: A log-log plot of the steps two algorithms take as the input size grows. By default an n squared algorithm and a 40 n algorithm cross at n equals 40. Controls change each growth class, each constant factor, and n.
guide:
  - "**The solid line** is algorithm A and **the dashed line** is algorithm B. Both show steps, not seconds."
  - "**Both axes are logarithmic**, so equal distances mean equal ratios, and a steeper line means a faster-growing class."
  - "**The hollow square** marks where the cheaper algorithm changes. There is none when one stays ahead everywhere."
  - "**The vertical line** is the current `n`, moved by the slider. The two small squares are the costs there."
  - "Try raising the factor of B to 10,000 and watch how far right the crossing moves. Then make B grow as `n²` too: now the lines never cross, and only the constant decides."
```

_Figure: A large constant only delays the point where the slower-growing
algorithm wins._

The figure opens at `n` = 16, left of the crossing. The scan (A) takes 256 steps
there and the set (B) takes 640, so the scan wins. Move `n` to 1,024, and the
scan takes 1,048,576 steps against 40,960, about 26 times as many.

Nobody needs a second code path for 41 rows, so keep the set.

**Step 4 — Count the memory.** The set holds up to 100,000 codes. That is a fair
price for one import, but a file of a hundred million rows might not fit. So set
a row limit and reject larger files with a clear message.

**Step 5 — Ask who chooses the keys.** The customer chooses the product codes,
so this input is untrusted. Check that your runtime's hash table resists chosen
keys, and cap the length of a code and the size of the upload.

**Step 6 — Guard it.** Add a test with a large file. Better, count comparisons
or run two sizes, because a time limit alone is noisy. Ten times the rows should
cost about ten times the work. A factor near a hundred means a quadratic loop is
back.

**What this did not solve.** One database call per accepted row means 100,000
round trips, which will dominate the run. That needs
[batching](../../system-design/data-and-storage/n-plus-one.md).

**The result.** A set, a row limit, and a growth test turn a 50-second step into
one far below a second in this model.

## In an interview

**Bring it up when** you pick a data structure or state the cost of a solution.
Raise it too when an input can grow or comes from a user.

**Say it in one breath:** "This is `O(n²)` because each item scans the others. A
hash set makes it `O(n)` expected, not worst case, at the price of memory. If
`n` is always tiny, I would keep the simple version."

**Expect these follow-ups:**

- Why is appending to a dynamic array constant time when it sometimes copies
  everything?
- What happens to your hash map if every key collides?
- What is the space cost, and what if the data does not fit in memory?

## Self-check

<details>
<summary>An <code>O(n²)</code> job takes 1 second for 10,000 items. About how long for 100,000?</summary>

About 100 seconds. Ten times the input means a hundred times the work, as long
as the constant and the memory behavior stay the same. Falling out of cache can
make it worse.

</details>

<details>
<summary>What is the difference between amortized and average cost?</summary>

Amortized cost divides the total of a real sequence of operations by their
number, and holds for that sequence without any assumption about chance. Average
or expected cost rests on an assumption, such as keys spreading evenly, that
hostile input can break.

</details>

<details>
<summary>Why did a pattern that only trims spaces take down a site?</summary>

The spaces were not at the end of the line. A backtracking engine tried the
match from each space and scanned to the same failing character each time. That
is quadratic work.

</details>

<details>
<summary>How does a randomly seeded hash function stop hash flooding?</summary>

The attacker needs keys that collide under your function. With a secret random
seed, they cannot compute such keys in advance. Size limits still matter,
because they bound the damage if a defense fails.

</details>

## Related

- [Profiling](./profiling.md) — how to find which loop actually costs the time.
- [Event Loops and Thread Pools](./event-loops-and-thread-pools.md) — why one
  slow computation can stall many requests.
- [Database Indexing](../../system-design/core-concepts/database-indexing.md) —
  the same trade between scanning and searching, on disk.
- [The N+1 Problem](../../system-design/data-and-storage/n-plus-one.md) — a
  hidden loop whose steps are network calls.
- [Numbers to Know](../../system-design/core-concepts/numbers-to-know.md) — what
  a step costs when it leaves the processor.

## Sources

[^gta]:
    t0st. "How I cut GTA Online loading times by 70%." 2021.
    <https://nee.lv/2021/02/28/How-I-cut-GTA-Online-loading-times-by-70/>

[^script]:
    Grimoire. `scripts/experiments/complexity-in-practice.ts`: counts of copies
    and comparisons, run with Node.

[^cpython]:
    Python Software Foundation. CPython 3.15.0, `Objects/listobject.c`,
    `list_resize`. 2026.
    <https://github.com/python/cpython/blob/v3.15.0/Objects/listobject.c>

[^crosby]:
    Crosby, Wallach. "Denial of Service via Algorithmic Complexity Attacks."
    USENIX Security 2003.
    <https://www.usenix.org/legacy/event/sec03/tech/full_papers/crosby/crosby.pdf>

[^jep180]:
    OpenJDK. "JEP 180: Handle Frequent HashMap Collisions with Balanced Trees."
    Accessed December 2026. <https://openjdk.org/jeps/180>

[^rusthash]:
    Rust project. "`std::collections::HashMap`." Accessed December 2026.
    <https://doc.rust-lang.org/std/collections/struct.HashMap.html>

[^drepper]:
    Drepper. "What Every Programmer Should Know About Memory." 2007, section
    3.3.2. <https://people.freebsd.org/~lstewart/articles/cpumemory.pdf>

[^gosort]:
    The Go Authors. Go 1.27, `src/sort/zsortfunc.go`. 2026.
    <https://github.com/golang/go/blob/go1.27.0/src/sort/zsortfunc.go>

[^rustsort]:
    Rust project. Rust 1.101.0, `library/core/src/slice/sort`, `stable/mod.rs`
    and `unstable/mod.rs`. 2026.
    <https://github.com/rust-lang/rust/tree/1.101.0/library/core/src/slice/sort>

[^rust]:
    Rust project. "`std::collections`: Performance." Accessed December 2026.
    <https://doc.rust-lang.org/std/collections/index.html>

[^rustregex]:
    Rust regex project. "Crate `regex`." Accessed December 2026.
    <https://docs.rs/regex/latest/regex/>

[^stack]:
    Stack Exchange. "Outage Postmortem - July 20, 2016."
    <https://stackstatus.tumblr.com/post/147710624694/outage-postmortem-july-20-2016>

[^cloudflare]:
    Graham-Cumming. "Details of the Cloudflare outage on July 2, 2019."
    Cloudflare, 2019.
    <https://blog.cloudflare.com/details-of-the-cloudflare-outage-on-july-2-2019/>

[^cox]:
    Cox. "Regular Expression Matching Can Be Simple And Fast." 2007.
    <https://swtch.com/~rsc/regexp/regexp1.html>

[^ecma]:
    Ecma International. "ECMAScript 2027 Language Specification", draft, "Set
    Objects". Accessed December 2026. <https://tc39.es/ecma262/#sec-set-objects>

[^jq]:
    jq project. "Algorithmic complexity DoS via hardcoded MurmurHash3 seed."
    GHSA-wwj8-gxm6-jc29, 2026.
    <https://github.com/jqlang/jq/security/advisories/GHSA-wwj8-gxm6-jc29>
