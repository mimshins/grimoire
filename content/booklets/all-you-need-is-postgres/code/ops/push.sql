-- pgbench: a push worker claims a message, sends it (not here), and finishes.
UPDATE jobs SET attempts = attempts + 1, run_at = now() + interval '30 seconds'
WHERE id = (
  SELECT id FROM jobs
  WHERE run_at <= now() AND kind = 'send_push'
  ORDER BY priority DESC, run_at
  LIMIT 1
  FOR UPDATE SKIP LOCKED
)
RETURNING id AS job \gset
DELETE FROM jobs WHERE id = :job;
