// Package analytics keeps daily_sales current from the event log (chapter 17).
package analytics

import (
	"context"
	"fmt"
	"strconv"
	"time"

	"delivery/bus"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// DailySales returns the consumer that maintains daily_sales.
func DailySales(pool *pgxpool.Pool) *bus.Consumer {
	return &bus.Consumer{
		Pool:   pool,
		Name:   "daily-sales",
		Topics: []string{"payment.succeeded"},
		Batch:  500,
		Poll:   time.Second,
		Handle: refresh,
	}
}

// refresh computes the days that the events touch from the orders themselves.
// An event says where to look, and never how much to add.
func refresh(ctx context.Context, tx pgx.Tx, events []bus.Event) error {
	orders := make([]int64, len(events))
	for i, e := range events {
		id, err := strconv.ParseInt(e.Key, 10, 64)
		if err != nil {
			return fmt.Errorf("event %d: order id: %w", e.ID, err)
		}
		orders[i] = id
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO daily_sales AS d (restaurant_id, day, orders, gross, refunds)
		SELECT t.restaurant_id, t.day, s.orders, s.gross, s.refunds
		FROM (
			SELECT DISTINCT restaurant_id, (placed_at AT TIME ZONE 'UTC')::date AS day
			FROM orders
			WHERE id = ANY ($1)
		) AS t
		CROSS JOIN LATERAL sales_on(t.restaurant_id, t.day) AS s
		ON CONFLICT (restaurant_id, day) DO UPDATE
		SET orders = EXCLUDED.orders, gross = EXCLUDED.gross, refunds = EXCLUDED.refunds
		WHERE (d.orders, d.gross, d.refunds)
		   IS DISTINCT FROM (EXCLUDED.orders, EXCLUDED.gross, EXCLUDED.refunds)`, orders)
	if err != nil {
		return fmt.Errorf("refresh daily_sales: %w", err)
	}
	return nil
}
