// Package db keeps the pages about late orders in Postgres, as it did on
// Friday 27 November.
package db

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrNotFound means that the database has no such row.
var ErrNotFound = errors.New("not found")

// Log is the friday.Log that replaced a map on Wednesday 25 November.
type Log struct{ DB *pgxpool.Pool }

// Last returns the time of the last page about an order.
func (l Log) Last(ctx context.Context, orderID int64) (time.Time, error) {
	var at time.Time
	err := l.DB.QueryRow(ctx, `
		SELECT at FROM pages WHERE order_id = $1
		ORDER BY at DESC LIMIT 1`, orderID).Scan(&at)
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, ErrNotFound
	}
	return at, err
}

// Record notes that the dispatcher was paged.
func (l Log) Record(ctx context.Context, orderID int64, at time.Time) error {
	_, err := l.DB.Exec(ctx,
		"INSERT INTO pages (order_id, at) VALUES ($1, $2)", orderID, at)
	return err
}
