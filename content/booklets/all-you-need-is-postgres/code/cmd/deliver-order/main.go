// Command deliver-order marks one order as delivered and publishes the event.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"strconv"

	"delivery/bus"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
)

func main() {
	if len(os.Args) != 2 {
		log.Fatal("usage: deliver-order <order id>")
	}
	id, err := strconv.ParseInt(os.Args[1], 10, 64)
	if err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()
	err = pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		return deliver(ctx, tx, id)
	})
	if err != nil {
		log.Fatal(err)
	}
}

// Delivered is the payload of order.delivered. Total is text, so that no
// consumer reads money as a float.
type Delivered struct {
	OrderID      int64  `json:"order_id"`
	RestaurantID int64  `json:"restaurant_id"`
	UserID       int64  `json:"user_id"`
	Total        string `json:"total"`
	Status       string `json:"status"`
}

func deliver(ctx context.Context, tx pgx.Tx, id int64) error {
	rows, err := tx.Query(ctx, `
		UPDATE orders SET status = 'delivered', delivered_at = now()
		WHERE id = $1 AND status = 'picked_up'
		RETURNING id, restaurant_id, user_id, total::text, status`, id)
	if err != nil {
		return fmt.Errorf("deliver order %d: %w", id, err)
	}
	order, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[Delivered])
	if errors.Is(err, pgx.ErrNoRows) {
		return checkDelivered(ctx, tx, id)
	}
	if err != nil {
		return fmt.Errorf("deliver order %d: %w", id, err)
	}
	return bus.Publish(ctx, tx, "order.delivered", strconv.FormatInt(id, 10), order)
}

// checkDelivered accepts a second tap on an order that has been delivered, and
// refuses an order that can't be.
func checkDelivered(ctx context.Context, tx pgx.Tx, id int64) error {
	var status string
	err := tx.QueryRow(ctx, `SELECT status FROM orders WHERE id = $1`, id).Scan(&status)
	if err != nil {
		return fmt.Errorf("deliver order %d: %w", id, err)
	}
	if status != "delivered" {
		return fmt.Errorf("deliver order %d: it is %s", id, status)
	}
	return nil
}
