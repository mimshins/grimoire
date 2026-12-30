// Command race lets twenty guests ask for a table at the same moment, once for
// each way of reserving in chapter 3, and counts what they were told. It empties
// the table reservations, takes its constraint off for the ways that do without
// it, and puts it back at the end, also after an error or Ctrl-C.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"delivery/pg"
	"delivery/writing"

	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	guests     = 20
	restaurant = 1644
)

var from = time.Date(2026, 12, 31, 20, 0, 0, 0, time.UTC)

type reserve func(context.Context, *pgxpool.Pool, writing.Booking) error

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context) (err error) {
	pool, err := pg.Open(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()
	defer func() {
		// ctx may be cancelled by now, and the constraint has to come back.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		err = errors.Join(err, prepare(ctx, pool, true))
	}()
	if err := warmUp(ctx, pool); err != nil {
		return err
	}

	ways := []struct {
		name       string
		constraint bool
		do         reserve
	}{
		{"look, then write", false, writing.ReserveUnsafe},
		{"lock the restaurant", false, writing.ReserveLocked},
		{"serializable", false, writing.ReserveSerializable},
		{"constraint", true, writing.Reserve},
	}
	for _, tables := range []int{1, guests} {
		fmt.Printf("%d guests, %d table(s)\n", guests, tables)
		fmt.Printf("%-20s %9s %6s %6s %6s\n", "", "confirmed", "taken", "failed", "tries")
		for _, way := range ways {
			if err := prepare(ctx, pool, way.constraint); err != nil {
				return err
			}
			before := pool.Stat().AcquireCount()
			confirmed, taken, failed := race(ctx, pool, way.do, tables)
			tries := pool.Stat().AcquireCount() - before
			fmt.Printf("%-20s %9d %6d %6d %6d\n", way.name, confirmed, taken, failed, tries)
		}
		fmt.Println()
	}
	return nil
}

// warmUp opens every connection of the pool. Without it the first guest is done
// before the second has connected, and most runs show no race.
func warmUp(ctx context.Context, pool *pgxpool.Pool) error {
	var conns []*pgxpool.Conn
	defer func() {
		for _, c := range conns {
			c.Release()
		}
	}()
	for range pool.Config().MaxConns {
		c, err := pool.Acquire(ctx)
		if err != nil {
			return fmt.Errorf("warm up: %w", err)
		}
		conns = append(conns, c)
	}
	return nil
}

func race(ctx context.Context, pool *pgxpool.Pool, do reserve, tables int) (confirmed, taken, failed int) {
	var wg sync.WaitGroup
	results := make([]error, guests)
	start := make(chan struct{})
	for i := range guests {
		b := writing.Booking{
			RestaurantID: restaurant,
			TableNo:      1 + i%tables,
			UserID:       int64(1 + i),
			PartySize:    2,
			From:         from,
			To:           from.Add(2 * time.Hour),
		}
		wg.Go(func() {
			<-start
			results[i] = do(ctx, pool, b)
		})
	}
	close(start)
	wg.Wait()
	for _, err := range results {
		switch {
		case err == nil:
			confirmed++
		case errors.Is(err, writing.ErrTaken):
			taken++
		default:
			failed++
			log.Print(err)
		}
	}
	return confirmed, taken, failed
}

func prepare(ctx context.Context, pool *pgxpool.Pool, constraint bool) error {
	statements := []string{
		`TRUNCATE reservations`,
		`ALTER TABLE reservations DROP CONSTRAINT IF EXISTS reservations_no_overlap`,
	}
	if constraint {
		statements = append(statements, `
			ALTER TABLE reservations ADD CONSTRAINT reservations_no_overlap
			EXCLUDE USING gist (
				restaurant_id WITH =, table_no WITH =, during WITH &&
			) WHERE (status = 'confirmed')`)
	}
	for _, sql := range statements {
		if _, err := pool.Exec(ctx, sql); err != nil {
			return fmt.Errorf("prepare: %w", err)
		}
	}
	return nil
}
