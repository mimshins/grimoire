// Package cache keeps JSON values in the unlogged table cache_entries, and lets
// one caller at a time build a missing one (chapter 9).
package cache

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Cache reads through to a Load function.
type Cache struct {
	Pool *pgxpool.Pool
	TTL  time.Duration
	// Beta moves refreshes earlier when it grows. 1 is a good start, and 0 waits
	// for the entry to expire.
	Beta float64
}

// Load builds a value. It runs in the transaction that holds the lock of its
// key, so it should query the database with tx and call nothing else. Its ctx
// ends with the build's time limit, and not when the caller of Get gives up.
type Load func(ctx context.Context, tx pgx.Tx) (json.RawMessage, error)

// While another caller builds the value, look for it this often.
const poll = 25 * time.Millisecond

// Postgres ends a build that takes longer, even if the builder has vanished.
const buildLimit = 10 * time.Second

type entry struct {
	Value     json.RawMessage
	ExpiresAt time.Time
	Due       bool
}

// Get returns the value of key, and calls load if there is none, or if this
// caller was picked to refresh it early.
func (c *Cache) Get(ctx context.Context, key string, load Load) (json.RawMessage, error) {
	for {
		old, err := c.read(ctx, key)
		if err != nil {
			return nil, err
		}
		if old != nil && !old.Due {
			return old.Value, nil
		}
		value, err := c.build(ctx, key, old, load)
		if err == nil && value != nil {
			return value, nil
		}
		if old != nil {
			return old.Value, nil
		}
		if err != nil {
			return nil, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(poll):
		}
	}
}

func (c *Cache) read(ctx context.Context, key string) (*entry, error) {
	rows, err := c.Pool.Query(ctx, `
		SELECT value, expires_at,
		       now() - took * $2::float8 * ln(1 - random()) >= expires_at AS due
		FROM cache_entries
		WHERE key = $1 AND expires_at > now()`, key, c.Beta)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", key, err)
	}
	e, err := pgx.CollectExactlyOneRow(rows, pgx.RowToAddrOfStructByPos[entry])
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", key, err)
	}
	return e, nil
}

// build returns nil if another caller is building the value.
func (c *Cache) build(ctx context.Context, key string, old *entry, load Load) (value json.RawMessage, err error) {
	var seen *time.Time
	if old != nil {
		seen = &old.ExpiresAt
	}
	// A visitor who leaves must not take the build along.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), buildLimit)
	defer cancel()
	opts := pgx.TxOptions{IsoLevel: pgx.ReadCommitted}
	err = pgx.BeginTxFunc(ctx, c.Pool, opts, func(tx pgx.Tx) error {
		var locked bool
		err := tx.QueryRow(ctx, `
			SELECT set_config('transaction_timeout', $2, true) <> ''
			   AND pg_try_advisory_xact_lock(hashtextextended('cache ' || $1, 0))`,
			key, fmt.Sprint(buildLimit.Milliseconds())).Scan(&locked)
		if err != nil || !locked {
			return err
		}
		// Somebody may have finished between our read and our lock.
		err = tx.QueryRow(ctx, `
			SELECT value FROM cache_entries
			WHERE key = $1 AND expires_at > now() AND expires_at IS DISTINCT FROM $2`,
			key, seen).Scan(&value)
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if value, err = load(ctx, tx); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `
			INSERT INTO cache_entries (key, value, took, expires_at)
			VALUES ($1, $2, clock_timestamp() - now(), now() + $3)
			ON CONFLICT (key) DO UPDATE
			SET value = EXCLUDED.value, took = EXCLUDED.took, expires_at = EXCLUDED.expires_at`,
			key, value, c.TTL)
		return err
	})
	if err != nil {
		return nil, fmt.Errorf("build %s: %w", key, err)
	}
	return value, nil
}

// Invalidate removes a value together with the change that made it wrong. It
// waits for a build in progress, because that one may have read the old data.
// It needs Read Committed. At a higher level the delete couldn't see what that
// build wrote.
func Invalidate(ctx context.Context, tx pgx.Tx, key string) error {
	var level string
	err := tx.QueryRow(ctx, `
		SELECT current_setting('transaction_isolation')
		FROM pg_advisory_xact_lock(hashtextextended('cache ' || $1, 0))`, key).Scan(&level)
	if err != nil {
		return fmt.Errorf("invalidate %s: %w", key, err)
	}
	if level != "read committed" {
		return fmt.Errorf("invalidate %s: needs read committed, not %s", key, level)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM cache_entries WHERE key = $1`, key); err != nil {
		return fmt.Errorf("invalidate %s: %w", key, err)
	}
	return nil
}

// DB is a pool, a connection, or a transaction.
type DB interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}

// Sweep deletes what has expired, and returns how much that was.
func Sweep(ctx context.Context, db DB) (int64, error) {
	tag, err := db.Exec(ctx, `DELETE FROM cache_entries WHERE expires_at <= now()`)
	if err != nil {
		return 0, fmt.Errorf("sweep: %w", err)
	}
	return tag.RowsAffected(), nil
}
