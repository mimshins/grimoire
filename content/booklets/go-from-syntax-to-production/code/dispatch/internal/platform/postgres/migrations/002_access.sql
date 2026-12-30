-- Who may sign in, how often they tried, and who is signed in.
CREATE TABLE courier_pins (
	courier_id bigint PRIMARY KEY,
	hash       text NOT NULL -- argon2id, in the PHC string format
);

CREATE TABLE sign_in_attempts (
	courier_id   bigint PRIMARY KEY,
	attempts     integer NOT NULL,
	window_start timestamptz NOT NULL
);

CREATE TABLE sessions (
	token_hash bytea PRIMARY KEY, -- SHA-256; the token itself is not stored
	courier_id bigint NOT NULL,
	expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_courier ON sessions (courier_id);
