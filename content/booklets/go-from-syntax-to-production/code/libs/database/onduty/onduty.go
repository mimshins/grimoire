// Package onduty lists the couriers on duty with pgx, first with one query per
// courier and then with one for all of them.
package onduty

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Courier is a courier on duty and the last place they were seen. The last
// three are nil until the courier has sent a position.
type Courier struct {
	ID       int64
	Name     string
	Zone     string
	Lat, Lng *float64
	SeenAt   *time.Time `db:"at"`
}

// Slowly asks Postgres once for the list, and once more for each courier.
func Slowly(ctx context.Context, db *pgxpool.Pool, zone string) ([]Courier, error) {
	rows, err := db.Query(ctx, `
		SELECT c.id, c.name, c.zone
		FROM shifts s JOIN couriers c ON c.id = s.courier_id
		WHERE s.ended_at IS NULL AND c.zone = $1
		ORDER BY c.id`, zone)
	if err != nil {
		return nil, fmt.Errorf("list couriers: %w", err)
	}
	couriers, err := pgx.CollectRows(rows, pgx.RowToStructByNameLax[Courier])
	if err != nil {
		return nil, fmt.Errorf("list couriers: %w", err)
	}
	for i := range couriers {
		c := &couriers[i]
		err := db.QueryRow(ctx, `
			SELECT lat, lng, at FROM positions
			WHERE courier_id = $1 ORDER BY id DESC LIMIT 1`, c.ID).
			Scan(&c.Lat, &c.Lng, &c.SeenAt)
		if errors.Is(err, pgx.ErrNoRows) {
			continue // no position yet
		}
		if err != nil {
			return nil, fmt.Errorf("position of courier %d: %w", c.ID, err)
		}
	}
	return couriers, nil
}

// List asks once.
func List(ctx context.Context, db *pgxpool.Pool, zone string) ([]Courier, error) {
	rows, err := db.Query(ctx, `
		SELECT c.id, c.name, c.zone, p.lat, p.lng, p.at
		FROM shifts s
		JOIN couriers c ON c.id = s.courier_id
		LEFT JOIN LATERAL (
			SELECT lat, lng, at FROM positions
			WHERE courier_id = c.id ORDER BY id DESC LIMIT 1
		) p ON true
		WHERE s.ended_at IS NULL AND c.zone = @zone
		ORDER BY c.id`, pgx.StrictNamedArgs{"zone": zone})
	if err != nil {
		return nil, fmt.Errorf("list couriers: %w", err)
	}
	couriers, err := pgx.CollectRows(rows, pgx.RowToStructByName[Courier])
	if err != nil {
		return nil, fmt.Errorf("list couriers: %w", err)
	}
	return couriers, nil
}

// Counter is a pgx tracer that counts the queries sent.
type Counter struct{ n atomic.Int64 }

// TraceQueryStart counts one query.
func (c *Counter) TraceQueryStart(
	ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryStartData,
) context.Context {
	c.n.Add(1)
	return ctx
}

// TraceQueryEnd does nothing.
func (c *Counter) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

// Count returns the number of queries so far.
func (c *Counter) Count() int64 { return c.n.Load() }
