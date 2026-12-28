// Command assign-nearest replaces the worker of chapter 7: it gives every
// waiting order the nearest free courier in its zone (chapter 15).
package main

import (
	"context"
	"encoding/json"
	"log"
	"os/signal"
	"syscall"
	"time"

	"delivery/geo"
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
		return geo.AssignNearest(ctx, tx, p.OrderID)
	}, nil
}
