// Command daily-sales is the consumer of chapter 17: it keeps the table
// daily_sales current while orders are paid and refunded.
package main

import (
	"context"
	"log"
	"os/signal"
	"syscall"

	"delivery/analytics"
	"delivery/pg"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	if err := analytics.DailySales(pool).Run(ctx); err != nil {
		log.Fatal(err)
	}
}
