// Command assign-couriers is the worker of chapter 7: it finds a courier for
// every order that waits for one.
package main

import (
	"context"
	"encoding/json"
	"log"
	"os/signal"
	"syscall"
	"time"

	"delivery/pg"
	"delivery/queue"

	"github.com/jackc/pgx/v5"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	w := queue.Worker{
		Pool:        pool,
		Handlers:    map[string]queue.Handler{"assign_courier": assign},
		Concurrency: 4,
		Lease:       30 * time.Second,
		Poll:        time.Second,
		Grace:       10 * time.Second,
	}
	w.Run(ctx)
}

func assign(_ context.Context, job queue.Job) (queue.Commit, error) {
	var p struct {
		OrderID int64 `json:"order_id"`
	}
	if err := json.Unmarshal(job.Payload, &p); err != nil {
		return nil, err
	}
	return func(ctx context.Context, tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `
			UPDATE orders
			SET courier_id = (
				SELECT c.id FROM couriers AS c
				ORDER BY (
					SELECT count(*) FROM orders AS o
					WHERE o.courier_id = c.id
					  AND o.status IN ('placed', 'preparing', 'picked_up')
				), c.id
				LIMIT 1
				FOR NO KEY UPDATE SKIP LOCKED
			)
			WHERE id = $1 AND courier_id IS NULL AND status <> 'cancelled'`, p.OrderID)
		return err
	}, nil
}
