// Command remote-couriers does the work of chapter 7's assign-couriers when the
// jobs are on the queue instance and the orders are on the main one.
package main

import (
	"context"
	"encoding/json"
	"log"
	"os/signal"
	"syscall"
	"time"

	"delivery/ops"
	"delivery/pg"
	"delivery/queue"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	main, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer main.Close()
	remote, err := ops.OpenQueue(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer remote.Close()

	w := queue.Worker{
		Pool:        remote,
		Handlers:    map[string]queue.Handler{"assign_courier": assign(main)},
		Concurrency: 4,
		Lease:       10 * time.Second,
		Poll:        200 * time.Millisecond,
		Grace:       10 * time.Second,
	}
	w.Run(ctx)
}

// assign writes to the main instance in its body, before the job ends on the
// queue instance. A crash between the two runs the job again, and Once sees it.
func assign(main *pgxpool.Pool) queue.Handler {
	return func(ctx context.Context, job queue.Job) (queue.Commit, error) {
		var p struct {
			OrderID int64 `json:"order_id"`
		}
		if err := json.Unmarshal(job.Payload, &p); err != nil {
			return nil, err
		}
		return nil, ops.Once(ctx, main, job, func(tx pgx.Tx) error {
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
		})
	}
}
