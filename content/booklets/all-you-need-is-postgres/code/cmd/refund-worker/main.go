// Command refund-worker moves refunds forward (chapter 12). With -kill it stops
// itself with SIGKILL at a chosen moment, once.
package main

import (
	"context"
	"flag"
	"log"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"delivery/flow"
	"delivery/flow/refund"
	"delivery/pg"
	"delivery/queue"

	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	url := flag.String("url", "http://127.0.0.1:8412", "the companies around us")
	settle := flag.Duration("settle", 72*time.Hour, "wait before the receipt")
	lease := flag.Duration("lease", 30*time.Second, "lease of a job")
	kill := flag.String("kill", "", `such as "before /refunds" or "after INSERT INTO payments"`)
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	config := pool.Config()
	config.ConnConfig.Tracer = killer(*kill)
	deadly, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		log.Fatal(err)
	}
	defer deadly.Close()

	o := refund.Outside{
		URL:    *url,
		Client: &http.Client{Timeout: 10 * time.Second, Transport: killer(*kill)},
		Settle: *settle,
	}
	w := queue.Worker{
		Pool:        deadly,
		Handlers:    flow.Handlers(deadly, o.Flow()),
		Concurrency: 4,
		Lease:       *lease,
		Poll:        200 * time.Millisecond,
		Grace:       10 * time.Second,
	}
	w.Run(ctx)
}
