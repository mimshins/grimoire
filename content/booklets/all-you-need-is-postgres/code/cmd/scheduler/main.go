// Command scheduler starts scheduled runs, and does the nightly invoices
// (chapter 11). Start as many copies as you like.
package main

import (
	"context"
	"flag"
	"log"
	"os/signal"
	"syscall"
	"time"

	"delivery/pg"
	"delivery/queue"
	"delivery/scheduler"

	"github.com/jackc/pgx/v5"
)

func main() {
	var at time.Time
	flag.TextVar(&at, "at", at, "pretend that it is this time, such as 2026-11-27T19:00:00Z")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	s := scheduler.Scheduler{Pool: pool, Poll: time.Second, At: at}
	go s.Run(ctx)

	w := queue.Worker{
		Pool:        pool,
		Handlers:    map[string]queue.Handler{"write_invoices": scheduler.Handler(writeInvoices)},
		Concurrency: 2,
		Lease:       30 * time.Second,
		Poll:        time.Second,
		Grace:       10 * time.Second,
	}
	w.Run(ctx)
}

func writeInvoices(_ context.Context, run scheduler.Run) (queue.Commit, error) {
	return func(ctx context.Context, tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `
			INSERT INTO invoices (restaurant_id, day, orders, commission)
			SELECT o.restaurant_id, d.day::date, count(*),
			       round(0.12 * sum(o.total - o.delivery_fee), 2)
			FROM (
				SELECT date_trunc('day', $1 AT TIME ZONE 'Europe/Berlin') - interval '1 day' AS day
			) AS d
			JOIN orders AS o
			  ON o.delivered_at >= d.day AT TIME ZONE 'Europe/Berlin'
			 AND o.delivered_at < (d.day + interval '1 day') AT TIME ZONE 'Europe/Berlin'
			GROUP BY o.restaurant_id, d.day
			ON CONFLICT DO NOTHING`, run.DueAt)
		return err
	}, nil
}
