// Package latelog keeps the pages about late orders in Postgres.
package latelog

import (
	"context"
	"errors"
	"fmt"
	"time"

	"example.com/lessons/testing/late"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Schema creates the table that Log needs.
const Schema = `CREATE TABLE pages (
	order_id bigint NOT NULL,
	at       timestamptz NOT NULL
)`

// Log is a late.Log in Postgres.
type Log struct{ DB *pgxpool.Pool }

var _ late.Log = Log{}

// Last returns the time of the last page about an order.
func (l Log) Last(ctx context.Context, orderID int64) (time.Time, error) {
	var at time.Time
	err := l.DB.QueryRow(ctx, `
		SELECT at FROM pages WHERE order_id = $1
		ORDER BY at DESC LIMIT 1`, orderID).Scan(&at)
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, fmt.Errorf("order %d: %w", orderID, late.ErrNever)
	}
	return at, err
}

// Record notes that the dispatcher was paged.
func (l Log) Record(ctx context.Context, orderID int64, at time.Time) error {
	_, err := l.DB.Exec(ctx,
		"INSERT INTO pages (order_id, at) VALUES ($1, $2)", orderID, at)
	return err
}
