/**
 * Reproducible data for the charts and the worked example in
 * `content/system-design/core-concepts/data-modeling.md`.
 *
 * Run: `node scripts/experiments/data-modeling.ts`
 *
 * Every number is a count of records touched (read or written). A record is
 * one row or one document; index entries are not counted. Part 1 runs each
 * operation against in-memory tables and counts. Part 2 measures the generated
 * dataset (orders and distinct shops on a list page, lines per order, orders
 * per shop) and derives what each access pattern touches in each shape.
 *
 * 1. One copied field: 1,000 users and 12,000 orders. "Show an order with the
 *    buyer's name" and "rename a user" against a normalized shape and against
 *    a shape that copies the name into every order, then the mean cost of a
 *    mixed workload as the share of renames grows.
 * 2. Worked example: a marketplace's order history — 50,000 customers, 1,000
 *    shops, 600,000 orders — and four access patterns against three shapes.
 *
 * Skew: `skewed(count, skew)` draws rank r in proportion to 1/(r+1)^skew.
 * Deterministic: a fixed-seed generator, no clock, no `Math.random`.
 */

function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function skewed(count: number, skew: number, random: () => number) {
  const cumulative = new Float64Array(count);
  let total = 0;
  for (let rank = 0; rank < count; rank++) {
    total += 1 / (rank + 1) ** skew;
    cumulative[rank] = total;
  }
  return () => {
    const target = random() * total;
    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumulative[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
}

const mean = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const percentile = (values: number[], p: number) => {
  const sorted = [...values].toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
};
const fixed = (value: number, digits = 2) => value.toFixed(digits);
const whole = (value: number) => Math.round(value).toLocaleString("en-US");

{
  const USERS = 1_000;
  const ORDERS = 12_000;
  const random = generator(1970);
  const pickUser = skewed(USERS, 0.8, random);

  const users = new Map<number, { name: string }>();
  const orders = new Map<number, { userId: number; userName: string }>();
  const ordersOf = Array.from({ length: USERS }, (): number[] => []);
  for (let id = 0; id < USERS; id++) users.set(id, { name: `user-${id}` });
  for (let id = 0; id < ORDERS; id++) {
    const userId = id < USERS ? id : pickUser();
    orders.set(id, { userId, userName: users.get(userId)!.name });
    ordersOf[userId].push(id);
  }

  const shapes = {
    normalized: {
      read(orderId: number) {
        const order = orders.get(orderId)!;
        users.get(order.userId);
        return 2;
      },
      rename(userId: number) {
        users.get(userId)!.name = `renamed-${userId}`;
        return 1;
      },
    },
    copied: {
      read(orderId: number) {
        orders.get(orderId);
        return 1;
      },
      rename(userId: number) {
        users.get(userId)!.name = `renamed-${userId}`;
        let touched = 1;
        for (const orderId of ordersOf[userId]) {
          orders.get(orderId)!.userName = `renamed-${userId}`;
          touched++;
        }
        return touched;
      },
    },
  };

  const cost: Record<string, { read: number; rename: number }> = {};
  for (const [name, shape] of Object.entries(shapes)) {
    cost[name] = {
      read: mean([...orders.keys()].map(id => shape.read(id))),
      rename: mean([...users.keys()].map(id => shape.rename(id))),
    };
  }
  const fanOut = ordersOf.map(list => list.length);

  console.log("1. One copied field: 1,000 users, 12,000 orders");
  console.log("records touched per operation, averaged over every target");
  console.log("shape\t\tread\trename");
  for (const name of Object.keys(shapes)) {
    console.log(
      `${name}\t${fixed(cost[name].read)}\t${fixed(cost[name].rename)}`,
    );
  }
  console.log(
    `orders per user: mean ${fixed(mean(fanOut), 1)}, median ${percentile(fanOut, 0.5)}, 99th percentile ${percentile(fanOut, 0.99)}, largest ${Math.max(...fanOut)}`,
  );

  console.log("\nmean records touched per operation, by share of renames");
  console.log("renames\tnormalized\tcopied");
  for (const percent of [0, 2, 4, 6, 8, 10, 12, 14]) {
    const w = percent / 100;
    const mixed = (name: string) =>
      (1 - w) * cost[name].read + w * cost[name].rename;
    console.log(
      `${percent}%\t${fixed(mixed("normalized"))}\t\t${fixed(mixed("copied"))}`,
    );
  }
  const saved = cost.normalized.read - cost.copied.read;
  const added = cost.copied.rename - cost.normalized.rename;
  console.log(
    `break-even share of renames: ${fixed((saved / (saved + added)) * 100, 1)}%`,
  );
}

{
  const CUSTOMERS = 50_000;
  const SHOPS = 1_000;
  const ORDERS = 600_000;
  const PAGE = 20;
  const RATE = { list: 300, page: 150, place: 15, rename: 20 / 86_400 };
  const BACKFILL_WRITES_PER_SECOND = 500;

  const random = generator(1976);
  const pickCustomer = skewed(CUSTOMERS, 0.6, random);
  const pickShop = skewed(SHOPS, 0.9, random);

  const ordersOfCustomer = Array.from(
    { length: CUSTOMERS },
    (): number[] => [],
  );
  const ordersOfShop: number[] = new Array(SHOPS).fill(0);
  const orders: { shop: number; lines: number }[] = [];
  for (let id = 0; id < ORDERS; id++) {
    const customer = id < CUSTOMERS ? id : pickCustomer();
    const shop = pickShop();
    const lines = 1 + Math.floor(random() * 5);
    orders.push({ shop, lines });
    ordersOfCustomer[customer].push(id);
    ordersOfShop[shop]++;
  }

  const listed: number[] = [];
  const shopsOnPage: number[] = [];
  for (const ids of ordersOfCustomer) {
    const latest = ids.slice(-PAGE);
    listed.push(latest.length);
    shopsOnPage.push(new Set(latest.map(id => orders[id].shop)).size);
  }
  const ordersPerPage = mean(listed);
  const shopsPerPage = mean(shopsOnPage);
  const linesPerOrder = mean(orders.map(order => order.lines));
  const ordersPerShop = mean(ordersOfShop);
  const largestShop = Math.max(...ordersOfShop);

  const shapes = {
    normalized: {
      list: ordersPerPage + shopsPerPage,
      page: 1 + linesPerOrder + linesPerOrder + 1,
      place: 1 + linesPerOrder,
      rename: 1,
    },
    "order aggregate": {
      list: ordersPerPage + shopsPerPage,
      page: 1 + 1,
      place: 1,
      rename: 1,
    },
    "aggregate + shop name": {
      list: ordersPerPage,
      page: 1,
      place: 1 + 1,
      rename: 1 + ordersPerShop,
    },
  };

  console.log(
    "\n2. Worked example: 50,000 customers, 1,000 shops, 600,000 orders",
  );
  console.log(
    `orders on a list page: mean ${fixed(ordersPerPage, 1)} (page size ${PAGE})`,
  );
  console.log(
    `customers with fewer than ${PAGE} orders: ${fixed((listed.filter(count => count < PAGE).length / CUSTOMERS) * 100, 0)}%`,
  );
  console.log(`distinct shops on a list page: mean ${fixed(shopsPerPage, 1)}`);
  console.log(`lines per order: mean ${fixed(linesPerOrder, 1)}`);
  console.log(
    `orders per shop: mean ${whole(ordersPerShop)}, median ${whole(percentile(ordersOfShop, 0.5))}, largest ${whole(largestShop)}`,
  );

  console.log("\nrecords touched per request");
  console.log("shape\t\t\tlist\tpage\tplace\trename");
  for (const [name, per] of Object.entries(shapes)) {
    console.log(
      `${name.padEnd(22)}\t${fixed(per.list, 1)}\t${fixed(per.page, 1)}\t${fixed(per.place, 1)}\t${fixed(per.rename, 1)}`,
    );
  }

  console.log(
    "\nrecords touched per second (300 lists, 150 pages, 15 orders placed per second; 20 renames per day)",
  );
  for (const [name, per] of Object.entries(shapes)) {
    const total =
      RATE.list * per.list +
      RATE.page * per.page +
      RATE.place * per.place +
      RATE.rename * per.rename;
    console.log(`${name.padEnd(22)}\t${whole(total)}`);
  }

  const savedPerSecond = RATE.list * shopsPerPage + RATE.page * 1;
  const addedPerSecond = RATE.place * 1 + RATE.rename * ordersPerShop;
  console.log(
    `\ncopying the shop name saves ${whole(savedPerSecond)} lookups per second and adds ${fixed(addedPerSecond, 1)} records per second`,
  );
  const readsPerRename = (RATE.list + RATE.page) / RATE.rename;
  console.log(
    `reads that show a shop name, per shop rename: ${whole(readsPerRename)}`,
  );
  console.log(
    `renaming the largest shop rewrites ${whole(largestShop)} orders: ${fixed(largestShop / BACKFILL_WRITES_PER_SECOND / 60, 1)} minutes at ${BACKFILL_WRITES_PER_SECOND} writes per second`,
  );
  console.log(
    `a query by product has to read all ${whole(ORDERS)} orders in the aggregate shapes`,
  );
}
