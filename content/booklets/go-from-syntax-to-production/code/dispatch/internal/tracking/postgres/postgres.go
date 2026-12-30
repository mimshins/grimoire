// Package postgres keeps positions in Postgres.
package postgres

import (
	"context"
	"time"

	"example.com/dispatch/internal/geo"
	"example.com/dispatch/internal/tracking"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Repository implements [tracking.Repository].
type Repository struct{ db *pgxpool.Pool }

// New returns a repository on a migrated database.
func New(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

// Add implements [tracking.Repository].
func (r *Repository) Add(ctx context.Context, courierID int64, at geo.Point, now time.Time) error {
	_, err := r.db.Exec(ctx,
		"INSERT INTO positions (courier_id, lat, lng, at) VALUES ($1, $2, $3, $4)",
		courierID, at.Lat, at.Lng, now)
	return err
}

// latest asks for each courier on its own, through positions_recent, so that
// the time does not depend on how many positions were ever recorded.
const latest = `
	SELECT c.id, p.lat, p.lng
	FROM unnest($1::bigint[]) AS c(id)
	CROSS JOIN LATERAL (
		SELECT lat, lng FROM positions
		WHERE courier_id = c.id AND at >= $2
		ORDER BY at DESC, id DESC LIMIT 1
	) p`

// Latest implements [tracking.Repository].
func (r *Repository) Latest(
	ctx context.Context, couriers []int64, since time.Time,
) (map[int64]geo.Point, error) {
	rows, err := r.db.Query(ctx, latest, couriers, since)
	if err != nil {
		return nil, err
	}
	latest := map[int64]geo.Point{}
	var id int64
	var p geo.Point
	_, err = pgx.ForEachRow(rows, []any{&id, &p.Lat, &p.Lng}, func() error {
		latest[id] = p
		return nil
	})
	return latest, err
}

// Between implements [tracking.Repository], 100 positions at a time.
func (r *Repository) Between(
	ctx context.Context, courierID, afterID int64, from, to time.Time,
) ([]tracking.Position, error) {
	var until *time.Time
	if !to.IsZero() {
		until = &to
	}
	rows, err := r.db.Query(ctx, `
		SELECT id, at, lat, lng FROM positions
		WHERE courier_id = $1 AND id > $2 AND at >= $3 AND ($4::timestamptz IS NULL OR at <= $4)
		ORDER BY id LIMIT 100`, courierID, afterID, from, until)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (tracking.Position, error) {
		var p tracking.Position
		err := row.Scan(&p.ID, &p.At, &p.Lat, &p.Lng)
		return p, err
	})
}
