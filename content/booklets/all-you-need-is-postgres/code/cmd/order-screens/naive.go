package main

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type screen struct {
	ID         int64  `json:"id"`
	Status     string `json:"status"`
	Restaurant string `json:"restaurant"`
	Courier    string `json:"courier"`
	Items      []item `json:"items"`
	Total      string `json:"total"`
	Paid       string `json:"paid"`
}

type item struct {
	Dish      string `json:"dish"`
	Quantity  int    `json:"quantity"`
	UnitPrice string `json:"unit_price"`
}

func naiveScreens(ctx context.Context, pool *pgxpool.Pool, user int64, limit int) ([]any, error) {
	rows, err := pool.Query(ctx, `
		SELECT id FROM orders
		WHERE user_id = $1
		ORDER BY placed_at DESC, id DESC LIMIT $2`, user, limit)
	if err != nil {
		return nil, fmt.Errorf("list orders: %w", err)
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return nil, fmt.Errorf("list orders: %w", err)
	}
	found := make([]any, len(ids))
	for i, id := range ids {
		if found[i], err = naiveScreen(ctx, pool, id); err != nil {
			return nil, fmt.Errorf("order %d: %w", id, err)
		}
	}
	return found, nil
}

// naiveScreen has nothing wrong with any single line of it.
func naiveScreen(ctx context.Context, pool *pgxpool.Pool, id int64) (*screen, error) {
	s := screen{ID: id}
	var restaurant int64
	var courier *int64
	err := pool.QueryRow(ctx, `
		SELECT status, total::text, restaurant_id, courier_id FROM orders WHERE id = $1`,
		id).Scan(&s.Status, &s.Total, &restaurant, &courier)
	if err != nil {
		return nil, err
	}
	err = pool.QueryRow(ctx, `SELECT name FROM restaurants WHERE id = $1`,
		restaurant).Scan(&s.Restaurant)
	if err != nil {
		return nil, err
	}
	if courier != nil {
		err = pool.QueryRow(ctx, `SELECT full_name FROM couriers WHERE id = $1`,
			*courier).Scan(&s.Courier)
		if err != nil {
			return nil, err
		}
	}

	rows, err := pool.Query(ctx, `
		SELECT menu_item_id, quantity, unit_price::text FROM order_items
		WHERE order_id = $1 ORDER BY line_no`, id)
	if err != nil {
		return nil, err
	}
	var dish int64
	var line item
	var dishes []int64
	_, err = pgx.ForEachRow(rows, []any{&dish, &line.Quantity, &line.UnitPrice}, func() error {
		dishes = append(dishes, dish)
		s.Items = append(s.Items, line)
		return nil
	})
	if err != nil {
		return nil, err
	}
	for i, dish := range dishes {
		err = pool.QueryRow(ctx, `SELECT name FROM menu_items WHERE id = $1`,
			dish).Scan(&s.Items[i].Dish)
		if err != nil {
			return nil, err
		}
	}

	err = pool.QueryRow(ctx, `
		SELECT coalesce(sum(amount), 0)::text FROM payments
		WHERE order_id = $1 AND kind = 'charge' AND status = 'succeeded'`,
		id).Scan(&s.Paid)
	return &s, err
}
