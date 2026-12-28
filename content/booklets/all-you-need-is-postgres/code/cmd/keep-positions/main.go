// Command keep-positions is the worker of chapter 16: it rolls up courier
// positions, makes the next weeks, and drops the old ones.
package main

import (
	"context"
	"log"
	"os/signal"
	"syscall"
	"time"

	"delivery/pg"
	"delivery/queue"
	"delivery/timeseries"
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
		Handlers:    timeseries.Handlers,
		Concurrency: 1,
		// The work happens in the commit, where no heartbeat runs. The lease has
		// to outlast the longest rollup.
		Lease: 10 * time.Minute,
		Poll:  time.Second,
		Grace: 10 * time.Second,
	}
	w.Run(ctx)
}
