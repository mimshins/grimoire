// Package postgres keeps PINs and sessions in Postgres.
package postgres

import (
	"context"
	"errors"
	"time"

	"example.com/dispatch/internal/access"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Repository implements [access.Repository].
type Repository struct{ db *pgxpool.Pool }

// New returns a repository on a migrated database.
func New(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

// PINHash implements [access.Repository].
func (r *Repository) PINHash(ctx context.Context, courierID int64) (string, error) {
	var hash string
	err := r.db.QueryRow(ctx,
		"SELECT hash FROM courier_pins WHERE courier_id = $1", courierID).Scan(&hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", access.ErrNotFound
	}
	return hash, err
}

// Attempt implements [access.Repository]. One statement counts, so concurrent
// attempts queue on the row. Rows of made-up courier IDs stay behind.
// shortcut: no cleanup, add one when the table is large enough to notice.
func (r *Repository) Attempt(
	ctx context.Context, courierID int64, now time.Time, window time.Duration,
) (int, error) {
	var n int
	err := r.db.QueryRow(ctx, `
		INSERT INTO sign_in_attempts AS a (courier_id, attempts, window_start)
		VALUES ($1, 1, $2)
		ON CONFLICT (courier_id) DO UPDATE SET
			attempts = CASE WHEN a.window_start <= $3 THEN 1 ELSE a.attempts + 1 END,
			window_start = CASE WHEN a.window_start <= $3 THEN $2 ELSE a.window_start END
		RETURNING attempts`, courierID, now, now.Add(-window)).Scan(&n)
	return n, err
}

// ResetAttempts implements [access.Repository].
func (r *Repository) ResetAttempts(ctx context.Context, courierID int64) error {
	_, err := r.db.Exec(ctx, "DELETE FROM sign_in_attempts WHERE courier_id = $1", courierID)
	return err
}

// SaveSession implements [access.Repository].
func (r *Repository) SaveSession(
	ctx context.Context, token access.TokenHash, courierID int64, now, expires time.Time,
) error {
	_, err := r.db.Exec(ctx, `
		WITH expired AS (
			DELETE FROM sessions WHERE courier_id = $2 AND expires_at <= $3
		)
		INSERT INTO sessions (token_hash, courier_id, expires_at) VALUES ($1, $2, $4)`,
		token[:], courierID, now, expires)
	return err
}

// Session implements [access.Repository].
func (r *Repository) Session(
	ctx context.Context, token access.TokenHash, now time.Time,
) (int64, error) {
	var courierID int64
	err := r.db.QueryRow(ctx,
		"SELECT courier_id FROM sessions WHERE token_hash = $1 AND expires_at > $2",
		token[:], now).Scan(&courierID)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, access.ErrNotFound
	}
	return courierID, err
}

// DeleteSession implements [access.Repository].
func (r *Repository) DeleteSession(ctx context.Context, token access.TokenHash) error {
	_, err := r.db.Exec(ctx, "DELETE FROM sessions WHERE token_hash = $1", token[:])
	return err
}
