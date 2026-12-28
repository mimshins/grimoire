// Command notifications is the consumer of chapter 8: it queues a message to the
// customer for every order that was delivered.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"log/slog"
	"os/signal"
	"syscall"
	"time"

	"delivery/bus"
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

	c := bus.Consumer{
		Pool:   pool,
		Name:   "notifications",
		Topics: []string{"order.delivered"},
		Batch:  100,
		Poll:   time.Second,
		Handle: notify,
	}
	if err := c.Run(ctx); err != nil {
		log.Fatal(err)
	}
}

func notify(ctx context.Context, tx pgx.Tx, events []bus.Event) error {
	for _, e := range events {
		var order struct {
			OrderID int64 `json:"order_id"`
			UserID  int64 `json:"user_id"`
		}
		if err := json.Unmarshal(e.Payload, &order); err != nil {
			return fmt.Errorf("event %d: %w", e.ID, err)
		}
		err := queue.Enqueue(ctx, tx, "send_push", map[string]any{
			"event_id": e.ID,
			"user_id":  order.UserID,
			"text":     "Your food is here.",
		})
		if err != nil {
			return err
		}
		slog.Info("queued", "event", e.ID, "order", order.OrderID)
	}
	return nil
}
