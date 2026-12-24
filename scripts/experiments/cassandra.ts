/**
 * Reproducible numbers for the worked example in
 * `content/system-design/core-technologies/cassandra.md`.
 *
 * Run: `node scripts/experiments/cassandra.ts`
 *
 * 1. Partition size: the cells and bytes in one partition of a telemetry
 *    table, keyed by device alone and by device and day, using the estimate in
 *    Cassandra's data-modeling documentation:
 *      cells = rows × (columns − primary-key columns − static columns)
 *      bytes = partition-key bytes
 *            + rows × (regular-column bytes + clustering-column bytes)
 *            + cells × 8 bytes of per-cell metadata
 * 2. Cluster size: one replica's data for the whole fleet, and all replicas.
 * 3. Quorums: how many replicas each consistency level waits for with three
 *    replicas in each of two data centers.
 *
 * The fleet, the reading rate, the column sizes, the retention, and the 100 MB
 * cap are givens of the exercise, not measurements. Megabytes and terabytes
 * are decimal, as in the documentation's own example.
 *
 * Deterministic: closed-form arithmetic only.
 */
const DEVICES = 50_000;
const READINGS_PER_DAY = 24 * 60 * 60;
const RETENTION_DAYS = 30;
const CAP_MB = 100;

const VALUE_COLUMNS = 4;
const VALUE_BYTES = 8;
const CLUSTERING_BYTES = 8;
const DEVICE_ID_BYTES = 16;
const DAY_BYTES = 4;
const CELL_METADATA_BYTES = 8;

const REPLICAS_PER_DC = 3;
const DATA_CENTERS = 2;

const round = (value: number, digits = 1) => Number(value.toFixed(digits));
const megabytes = (bytes: number) => bytes / 1e6;

function partition(days: number, keyBytes: number) {
  const rows = days * READINGS_PER_DAY;
  const cells = rows * VALUE_COLUMNS;
  const bytes =
    keyBytes +
    rows * (VALUE_COLUMNS * VALUE_BYTES + CLUSTERING_BYTES) +
    cells * CELL_METADATA_BYTES;
  return { rows, cells, bytes };
}

const daily = partition(1, DEVICE_ID_BYTES + DAY_BYTES);
console.log("1. Partition size");
console.log(
  `keyed by device and day\t${daily.rows} rows, ${daily.cells} cells, ${daily.bytes} bytes (${round(megabytes(daily.bytes))} MB)`,
);

const whole = partition(RETENTION_DAYS, DEVICE_ID_BYTES);
console.log(
  `keyed by device, ${RETENTION_DAYS} days\t${whole.rows} rows, ${whole.cells} cells, ${whole.bytes} bytes (${round(megabytes(whole.bytes))} MB)`,
);

let crossing = 1;
while (megabytes(partition(crossing, DEVICE_ID_BYTES).bytes) <= CAP_MB) {
  crossing++;
}
console.log(`keyed by device, first day above ${CAP_MB} MB\tday ${crossing}`);

const steps = [5, 10, 15, 20, 25, 30];
console.log(`chart labels (days of data)\t${steps.join(", ")}`);
console.log(
  `chart: keyed by device (MB)\t${steps.map(days => round(megabytes(partition(days, DEVICE_ID_BYTES).bytes))).join(", ")}`,
);
console.log(
  `chart: keyed by device and day (MB)\t${steps.map(() => round(megabytes(daily.bytes))).join(", ")}`,
);

const perReplica = DEVICES * RETENTION_DAYS * daily.bytes;
const replicas = REPLICAS_PER_DC * DATA_CENTERS;
console.log("\n2. Cluster size");
console.log(`writes per second\t${DEVICES}`);
console.log(`partitions held\t${DEVICES * RETENTION_DAYS}`);
console.log(`one copy of the data\t${round(perReplica / 1e12, 2)} TB`);
console.log(
  `${replicas} replicas\t${round((perReplica * replicas) / 1e12)} TB`,
);

const quorum = (count: number) => Math.floor(count / 2) + 1;
console.log("\n3. Replicas a coordinator waits for");
console.log(`ONE\t1`);
console.log(
  `LOCAL_QUORUM\t${quorum(REPLICAS_PER_DC)} of ${REPLICAS_PER_DC} local`,
);
console.log(`QUORUM\t${quorum(replicas)} of ${replicas}`);
console.log(`ALL\t${replicas} of ${replicas}`);
