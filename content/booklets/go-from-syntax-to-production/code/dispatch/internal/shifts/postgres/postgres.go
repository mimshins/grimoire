// Package postgres keeps shifts in Postgres.
package postgres

import (
	"context"
	"errors"
	"time"

	platform "example.com/dispatch/internal/platform/postgres"
	"example.com/dispatch/internal/shifts"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Repository implements [shifts.Repository].
type Repository struct{ db *pgxpool.Pool }

// New returns a repository on a migrated database.
func New(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

const columns = `s.id, s.courier_id, c.name, c.zone, s.started_at, s.ended_at`

func scan(row pgx.CollectableRow) (shifts.Shift, error) {
	var s shifts.Shift
	var ended *time.Time
	err := row.Scan(&s.ID, &s.Courier.ID, &s.Courier.Name, &s.Courier.Zone, &s.StartedAt, &ended)
	if ended != nil {
		s.EndedAt = *ended
	}
	return s, err
}

func (r *Repository) one(ctx context.Context, sql string, args ...any) (shifts.Shift, error) {
	rows, err := r.db.Query(ctx, sql, args...)
	if err != nil {
		return shifts.Shift{}, err
	}
	return pgx.CollectExactlyOneRow(rows, scan)
}

// Start implements [shifts.Repository].
func (r *Repository) Start(ctx context.Context, courierID int64, at time.Time) (shifts.Shift, error) {
	shift, err := r.one(ctx, `
		WITH s AS (
			INSERT INTO shifts (courier_id, started_at) VALUES ($1, $2) RETURNING *
		)
		SELECT `+columns+` FROM s JOIN couriers c ON c.id = s.courier_id`, courierID, at)
	switch {
	case platform.IsUniqueViolation(err):
		return shifts.Shift{}, shifts.ErrOnDuty
	case platform.IsForeignKeyViolation(err):
		return shifts.Shift{}, shifts.ErrUnknownCourier
	}
	return shift, err
}

// End implements [shifts.Repository].
func (r *Repository) End(
	ctx context.Context, shiftID, courierID int64, at time.Time,
) (shifts.Shift, error) {
	shift, err := r.one(ctx, `
		WITH s AS (
			UPDATE shifts SET ended_at = $3
			WHERE id = $1 AND ($2 = 0 OR courier_id = $2) AND ended_at IS NULL
			RETURNING *
		)
		SELECT `+columns+` FROM s JOIN couriers c ON c.id = s.courier_id`, shiftID, courierID, at)
	if errors.Is(err, pgx.ErrNoRows) {
		return shifts.Shift{}, shifts.ErrNotFound
	}
	return shift, err
}

// OnDuty implements [shifts.Repository].
func (r *Repository) OnDuty(ctx context.Context) ([]shifts.Shift, error) {
	rows, err := r.db.Query(ctx, `
		SELECT `+columns+`
		FROM shifts s JOIN couriers c ON c.id = s.courier_id
		WHERE s.ended_at IS NULL
		ORDER BY s.courier_id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scan)
}

// IsOnDuty implements [shifts.Repository].
func (r *Repository) IsOnDuty(ctx context.Context, courierID int64) (bool, error) {
	var on bool
	err := r.db.QueryRow(ctx,
		"SELECT EXISTS (SELECT 1 FROM shifts WHERE courier_id = $1 AND ended_at IS NULL)",
		courierID).Scan(&on)
	return on, err
}
