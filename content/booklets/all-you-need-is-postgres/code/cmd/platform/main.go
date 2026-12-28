// Command platform runs the whole delivery platform in one process: the API, the
// queue's worker, the readers of the event log, and the scheduler (chapter 22).
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"log/slog"
	"net/http"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"delivery/analytics"
	"delivery/bus"
	"delivery/capstone"
	"delivery/flow/refund"
	"delivery/pg"
	"delivery/queue"
	"delivery/scheduler"

	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8022", "where to listen")
	url := flag.String("provider", "http://127.0.0.1:8412", "the companies around us")
	settle := flag.Duration("settle", 20*time.Second, "from a refund to its receipt")
	lease := flag.Duration("lease", 30*time.Second, "lease of a job")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	outside := refund.Outside{URL: *url, Client: &http.Client{Timeout: 10 * time.Second}, Settle: *settle}
	api := capstone.Server{
		Pool:    pool,
		Reader:  as(ctx, pool, "api_server", "api_server"),
		Staff:   as(ctx, pool, "app", "app"),
		Limits:  as(ctx, pool, "delivery", "delivery"),
		Outside: outside,
	}
	server := &http.Server{Addr: *addr, Handler: api.Handler(), ReadTimeout: 5 * time.Second}
	worker := queue.Worker{
		Pool:        pool,
		Handlers:    capstone.Handlers(pool, outside),
		Concurrency: 4,
		Lease:       *lease,
		Poll:        200 * time.Millisecond,
		Grace:       10 * time.Second,
	}
	clock := scheduler.Scheduler{Pool: pool, Poll: time.Second}

	var wg sync.WaitGroup
	wg.Go(func() { worker.Run(ctx) })
	wg.Go(func() { clock.Run(ctx) })
	wg.Go(func() { capstone.Phones(ctx, pool) })
	for _, c := range []*bus.Consumer{capstone.Notifications(pool), analytics.DailySales(pool)} {
		wg.Go(func() {
			if err := c.Run(ctx); err != nil {
				log.Fatal(err)
			}
		})
	}
	wg.Go(func() {
		<-ctx.Done()
		last, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		server.Shutdown(last)
	})
	slog.Info("open", "address", *addr)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	wg.Wait()
}

// as opens a small pool to the same server for another role. The passwords are
// the ones that the chapters set for your laptop.
func as(ctx context.Context, pool *pgxpool.Pool, user, password string) *pgxpool.Pool {
	config := pool.Config()
	config.ConnConfig.User, config.ConnConfig.Password = user, password
	config.MaxConns = 4
	other, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		log.Fatal(err)
	}
	return other
}
