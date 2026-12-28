-- Which workload does what to this instance? Needs pg_stat_statements. With a
-- role for each service, group by userid::regrole and stop guessing from the
-- text. rush-hour.sh deletes its own orders at the end, which doesn't count.
SELECT CASE WHEN query ~ '\mjobs\M' THEN 'queue' ELSE 'checkout' END AS workload,
       sum(calls) AS calls,
       pg_size_pretty(sum(wal_bytes)) AS wal,
       round(sum(total_exec_time)::numeric / 1000, 1) AS busy_s
FROM pg_stat_statements
WHERE query ~ '\m(jobs|orders|order_items|payments|events)\M'
  AND query !~ '^DELETE FROM (orders|order_items|payments|events)'
GROUP BY workload;

-- How often did the log have to reach the disk, and for whom?
SELECT backend_type, sum(fsyncs) AS log_flushes
FROM pg_stat_io
WHERE object = 'wal' AND fsyncs > 0
GROUP BY backend_type;
