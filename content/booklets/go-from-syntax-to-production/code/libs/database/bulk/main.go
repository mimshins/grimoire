// Command bulk writes the 3,000 lines of a payout week in four ways, five
// times each, and prints the median.
package main

import (
	"context"
	"fmt"
	"log"
	"slices"
	"time"

	"example.com/libs/database/dburl"
	"github.com/jackc/pgx/v5"
)

type line struct{ courier, order, tip int64 }

const insert = "INSERT INTO lines (courier_id, order_id, tip_minor) VALUES ($1, $2, $3)"

func oneByOne(ctx context.Context, tx pgx.Tx, lines []line) error {
	for _, l := range lines {
		if _, err := tx.Exec(ctx, insert, l.courier, l.order, l.tip); err != nil {
			return err
		}
	}
	return nil
}

func batch(ctx context.Context, tx pgx.Tx, lines []line) error {
	var b pgx.Batch
	for _, l := range lines {
		b.Queue(insert, l.courier, l.order, l.tip)
	}
	return tx.SendBatch(ctx, &b).Close()
}

func arrays(ctx context.Context, tx pgx.Tx, lines []line) error {
	couriers := make([]int64, len(lines))
	orders := make([]int64, len(lines))
	tips := make([]int64, len(lines))
	for i, l := range lines {
		couriers[i], orders[i], tips[i] = l.courier, l.order, l.tip
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO lines (courier_id, order_id, tip_minor)
		SELECT * FROM unnest($1::bigint[], $2::bigint[], $3::bigint[])`,
		couriers, orders, tips)
	return err
}

func copyIn(ctx context.Context, tx pgx.Tx, lines []line) error {
	_, err := tx.CopyFrom(ctx, pgx.Identifier{"lines"},
		[]string{"courier_id", "order_id", "tip_minor"},
		pgx.CopyFromSlice(len(lines), func(i int) ([]any, error) {
			return []any{lines[i].courier, lines[i].order, lines[i].tip}, nil
		}))
	return err
}

func main() {
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, dburl.Get())
	if err != nil {
		log.Fatal(err)
	}
	defer func() { _ = conn.Close(ctx) }()
	if _, err := conn.Exec(ctx, `CREATE TEMP TABLE lines (
		courier_id bigint NOT NULL, order_id bigint PRIMARY KEY, tip_minor bigint NOT NULL
	)`); err != nil {
		log.Fatal(err)
	}

	lines := make([]line, 3000)
	for i := range lines {
		lines[i] = line{courier: int64(200 + i%320), order: int64(1045211 + i), tip: int64(i % 7 * 50)}
	}
	for _, way := range []struct {
		name  string
		write func(context.Context, pgx.Tx, []line) error
	}{
		{"one by one", oneByOne},
		{"batch", batch},
		{"arrays", arrays},
		{"copy", copyIn},
	} {
		took, err := median(ctx, conn, func(tx pgx.Tx) error { return way.write(ctx, tx, lines) })
		if err != nil {
			log.Fatalf("%s: %v", way.name, err)
		}
		fmt.Printf("%-10s %7.1f ms\n", way.name, float64(took.Microseconds())/1000)
	}
}

func median(ctx context.Context, conn *pgx.Conn, write func(pgx.Tx) error) (time.Duration, error) {
	const rounds = 5
	var times []time.Duration
	for range rounds {
		if _, err := conn.Exec(ctx, "TRUNCATE lines"); err != nil {
			return 0, err
		}
		start := time.Now()
		if err := pgx.BeginFunc(ctx, conn, write); err != nil {
			return 0, err
		}
		times = append(times, time.Since(start))
	}
	slices.Sort(times)
	return times[rounds/2], nil
}
