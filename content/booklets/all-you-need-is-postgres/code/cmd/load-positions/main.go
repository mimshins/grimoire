// Command load-positions writes 10,000 courier positions in four ways, five
// times each, prints the median time, and rolls everything back.
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os/signal"
	"slices"
	"syscall"
	"time"

	"delivery/pg"
	"delivery/writing"

	"github.com/jackc/pgx/v5"
)

const (
	rows = 10_000
	runs = 5
)

var errUndo = errors.New("undo")

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context) error {
	pool, err := pg.Open(ctx)
	if err != nil {
		return err
	}
	defer pool.Close()

	positions := make([]writing.Position, rows)
	start := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	for i := range positions {
		positions[i] = writing.Position{
			CourierID:  int64(i%600 + 1),
			RecordedAt: start.Add(time.Duration(i/600) * time.Minute),
			Latitude:   52.5,
			Longitude:  13.4,
		}
	}

	ways := []struct {
		name string
		do   func(context.Context, pgx.Tx, []writing.Position) error
	}{
		{"one by one", writing.InsertOneByOne},
		{"SendBatch", writing.InsertBatch},
		{"CopyFrom", writing.Copy},
		{"StorePositions", func(ctx context.Context, tx pgx.Tx, ps []writing.Position) error {
			_, err := writing.StorePositions(ctx, tx, ps)
			return err
		}},
	}
	for _, way := range ways {
		times := make([]time.Duration, runs)
		for i := range times {
			err := pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
				began := time.Now()
				if err := way.do(ctx, tx, positions); err != nil {
					return err
				}
				times[i] = time.Since(began)
				return errUndo
			})
			if !errors.Is(err, errUndo) {
				return fmt.Errorf("%s: %w", way.name, err)
			}
		}
		slices.Sort(times)
		fmt.Printf("%-15s %5d ms\n", way.name, times[runs/2].Milliseconds())
	}
	return nil
}
