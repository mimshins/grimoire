// Command payout works out what every courier earned on one day (chapter 10).
// Start as many copies as you like. One of them does the work.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"delivery/limit"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	day   = flag.String("day", "2026-11-26", "the day to pay for")
	ttl   = flag.Duration("lease", 5*time.Second, "length of the lease")
	check = flag.Duration("check", 20*time.Millisecond, "length of the call to the bank, which is only a pause here")
)

func main() {
	flag.Parse()
	log.SetFlags(log.Ltime)
	log.SetPrefix(fmt.Sprintf("[%d] ", os.Getpid()))
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	host, _ := os.Hostname()
	holder := fmt.Sprintf("%s/%d", host, os.Getpid())
	held, err := limit.Hold(ctx, pool, "payout", holder, *ttl,
		func(ctx context.Context, lease limit.Lease) error {
			return payAll(ctx, pool, lease)
		})
	if err != nil {
		log.Fatal(err)
	}
	if !held {
		log.Fatal("another copy has the lease")
	}
}

type payout struct {
	CourierID int64
	Amount    string
}

func payAll(ctx context.Context, pool *pgxpool.Pool, lease limit.Lease) error {
	rows, err := pool.Query(ctx, `
		SELECT courier_id, sum(delivery_fee)::text
		FROM orders
		WHERE delivered_at >= $1::date::timestamp AT TIME ZONE 'UTC'
		  AND delivered_at < ($1::date + 1)::timestamp AT TIME ZONE 'UTC'
		GROUP BY courier_id
		HAVING sum(delivery_fee) > 0
		ORDER BY courier_id`, *day)
	if err != nil {
		return fmt.Errorf("add up fees: %w", err)
	}
	payouts, err := pgx.CollectRows(rows, pgx.RowToStructByPos[payout])
	if err != nil {
		return fmt.Errorf("add up fees: %w", err)
	}
	log.Printf("token %d: %d couriers to pay", lease.Token, len(payouts))

	for _, p := range payouts {
		if err := askBank(ctx, p.CourierID); err != nil {
			return err
		}
		if err := save(ctx, pool, lease, p); err != nil {
			return fmt.Errorf("token %d: courier %d not saved: %w", lease.Token, p.CourierID, err)
		}
	}
	log.Printf("token %d: done", lease.Token)
	return nil
}

// askBank stands for a slow call to another company.
func askBank(ctx context.Context, _ int64) error {
	select {
	case <-ctx.Done():
		return context.Cause(ctx)
	case <-time.After(*check):
		return nil
	}
}

func save(ctx context.Context, pool *pgxpool.Pool, lease limit.Lease,
	p payout) error {
	return pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		if err := limit.Guard(ctx, tx, lease); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `
			INSERT INTO payouts (courier_id, day, amount)
			VALUES ($1, $2::text::date, $3::text::numeric)
			ON CONFLICT (courier_id, day) DO UPDATE
			SET amount = EXCLUDED.amount`, p.CourierID, *day, p.Amount)
		return err
	})
}
