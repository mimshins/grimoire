-- Sign-ins for the demo, for dispatch/ only. Load it after seed.sql:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f seed-access.sql
-- Wim Dekker (212) has PIN 482915, courier 217 has PIN 271828. Both are printed
-- here, so they are good for a laptop and nothing else.
--
-- The staff token is not in the database. For local use, start dispatchd with
--   DISPATCH_STAFF_TOKEN=local-staff-token-not-a-secret
-- and give dispatchctl the same value in DISPATCH_TOKEN.
INSERT INTO courier_pins (courier_id, hash) VALUES
    (212, '$argon2id$v=19$m=19456,t=2,p=1$xaXbloYrfknyvJ52UtOn1A$NmmSoJY3P8TrJBF5MEYBHIT0dW2+fWNYzkg2TpSQNt8'),
    (217, '$argon2id$v=19$m=19456,t=2,p=1$vBVoGf5Ofvz1Jl9GhhYp1g$jNYTJcd+GcDhZTWM1mm9m5p9t4EluASP/+lvqkEwbek');
