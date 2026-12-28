// Command embed-menus queues the menu items whose embedding is out of date, and
// makes the embeddings until it is stopped (chapter 14).
package main

import (
	"context"
	"log"
	"os/signal"
	"syscall"
	"time"

	"delivery/pg"
	"delivery/queue"
	"delivery/vectors"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	model := vectors.Recorded(pool, "all-MiniLM-L6-v2")
	queued, err := vectors.QueueStale(ctx, pool, model.Name)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("queued %d", queued)

	w := queue.Worker{
		Pool:        pool,
		Handlers:    map[string]queue.Handler{vectors.JobKind: vectors.Handler(pool, model)},
		Concurrency: 4,
		Lease:       30 * time.Second,
		Poll:        time.Second,
		Grace:       10 * time.Second,
	}
	w.Run(ctx)
}
