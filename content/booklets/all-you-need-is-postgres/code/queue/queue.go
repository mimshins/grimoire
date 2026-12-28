// Package queue runs background jobs from the table jobs (chapter 7).
package queue

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// ErrLeaseLost means that the lease ran out and another worker has the job.
var ErrLeaseLost = errors.New("queue: lease lost")

// Job is one claim of a row in jobs. Attempt tells this claim from later ones.
// Spent means that the last allowed attempt died with its worker.
type Job struct {
	ID      int64
	Kind    string
	Payload json.RawMessage
	Attempt int16
	Spent   bool
}

// DB is a pool, a connection, or a transaction.
type DB interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

// Enqueue adds a job. Pass the transaction that creates the reason for the job.
func Enqueue(ctx context.Context, tx pgx.Tx, kind string, payload any) error {
	return EnqueueAt(ctx, tx, kind, payload, time.Time{})
}

// EnqueueAt adds a job that no worker takes before runAt.
func EnqueueAt(ctx context.Context, tx pgx.Tx, kind string, payload any, runAt time.Time) error {
	at := &runAt
	if runAt.IsZero() {
		at = nil
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO jobs (kind, payload, run_at)
		VALUES ($1, $2, coalesce($3, now()))`, kind, payload, at)
	if err != nil {
		return fmt.Errorf("enqueue %s: %w", kind, err)
	}
	return nil
}

// Claim leases the next job of the given kinds. It returns nil when none is due.
func Claim(ctx context.Context, db DB, kinds []string, lease time.Duration) (*Job, error) {
	rows, err := db.Query(ctx, `
		UPDATE jobs
		SET attempts = attempts + 1, run_at = now() + $2
		WHERE id = (
			SELECT id FROM jobs
			WHERE run_at <= now() AND kind = ANY ($1)
			ORDER BY priority DESC, run_at
			LIMIT 1
			FOR UPDATE SKIP LOCKED
		)
		RETURNING id, kind, payload, attempts, attempts > max_attempts`,
		kinds, lease)
	if err != nil {
		return nil, fmt.Errorf("claim: %w", err)
	}
	job, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[Job])
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("claim: %w", err)
	}
	return &job, nil
}

// Extend renews the lease of a job that takes longer than expected.
func Extend(ctx context.Context, db DB, job Job, lease time.Duration) error {
	return ours(db.Exec(ctx, `
		UPDATE jobs SET run_at = now() + $3
		WHERE id = $1 AND attempts = $2`, job.ID, job.Attempt, lease))
}

// Complete removes a finished job. Call it in the transaction of the job's
// result, so that a worker that lost its lease rolls its result back.
func Complete(ctx context.Context, tx pgx.Tx, job Job) error {
	return ours(tx.Exec(ctx, `
		DELETE FROM jobs WHERE id = $1 AND attempts = $2`, job.ID, job.Attempt))
}

// Fail schedules the next attempt, or moves the job to jobs_dead after the last.
func Fail(ctx context.Context, db DB, job Job, cause error) error {
	return ours(db.Exec(ctx, `
		WITH dead AS (
			DELETE FROM jobs
			WHERE id = $1 AND attempts = $2 AND attempts >= max_attempts
			RETURNING id, kind, payload, attempts, created_at
		), buried AS (
			INSERT INTO jobs_dead (id, kind, payload, attempts, last_error, created_at)
			SELECT id, kind, payload, attempts, $3, created_at FROM dead
			RETURNING id
		), retried AS (
			UPDATE jobs
			SET last_error = $3,
			    run_at = now() + interval '1 second' * least(3600, 2 ^ least(attempts, 12))
			                   * (0.5 + random() / 2)
			WHERE id = $1 AND attempts = $2 AND attempts < max_attempts
			RETURNING id
		)
		SELECT id FROM buried UNION ALL SELECT id FROM retried`,
		job.ID, job.Attempt, strings.ReplaceAll(strings.ToValidUTF8(cause.Error(), "?"), "\x00", "")))
}

func ours(tag pgconn.CommandTag, err error) error {
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrLeaseLost
	}
	return nil
}

// Release gives back a job that a shutdown interrupted. The attempt number never
// goes down, because Complete relies on it, so the limit goes up instead.
func Release(ctx context.Context, db DB, job Job) error {
	return ours(db.Exec(ctx, `
		UPDATE jobs SET run_at = now(), max_attempts = max_attempts + 1
		WHERE id = $1 AND attempts = $2`, job.ID, job.Attempt))
}
