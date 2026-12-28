// Package indexes reads the order history page of chapter 4.
package indexes

import (
	"context"
	"fmt"
	"math"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	historyPage = `
		SELECT o.id, o.placed_at, r.name, o.total::text
		FROM orders AS o
		JOIN restaurants AS r ON r.id = o.restaurant_id
		WHERE o.user_id = $1 AND (o.placed_at, o.id) < ($2, $3)
		ORDER BY o.placed_at DESC, o.id DESC
		LIMIT 20`
	historyCount = `SELECT count(*) FROM orders WHERE user_id = $1`
)

// Entry is one line of the page. Number counts the customer's orders from 1.
type Entry struct {
	ID         int64
	PlacedAt   time.Time
	Restaurant string
	Total      string
	Number     int64
}

// History returns up to 20 orders, newest first. Pass nil for the first page,
// and the last entry of a page for the next one.
//
// It counts first and reads the page after, in two statements. An order placed in
// between makes every number on the page one too low, until the next reload.
func History(ctx context.Context, pool *pgxpool.Pool, userID int64, after *Entry) ([]Entry, error) {
	args, number := historyArgs(userID, after), int64(0)
	if after != nil {
		number = after.Number - 1
	} else if err := pool.QueryRow(ctx, historyCount, userID).Scan(&number); err != nil {
		return nil, fmt.Errorf("count orders of user %d: %w", userID, err)
	}

	rows, err := pool.Query(ctx, historyPage, args...)
	if err != nil {
		return nil, fmt.Errorf("read history of user %d: %w", userID, err)
	}
	page, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Entry, error) {
		e := Entry{Number: number}
		number--
		return e, row.Scan(&e.ID, &e.PlacedAt, &e.Restaurant, &e.Total)
	})
	if err != nil {
		return nil, fmt.Errorf("read history of user %d: %w", userID, err)
	}
	return page, nil
}

func historyArgs(userID int64, after *Entry) []any {
	if after == nil {
		newest := pgtype.Timestamptz{InfinityModifier: pgtype.Infinity, Valid: true}
		return []any{userID, newest, int64(math.MaxInt64)}
	}
	return []any{userID, after.PlacedAt, after.ID}
}
