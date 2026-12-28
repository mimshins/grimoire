// Command stampede opens the page of one restaurant again and again while its
// cache entry keeps expiring, and counts how often the page had to be built
// (chapter 9).
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"delivery/cache"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	restaurant = flag.Int64("restaurant", 1, "whose page to open")
	rate       = flag.Int("rate", 10, "requests per second")
	length     = flag.Duration("for", 10*time.Second, "how long each round lasts")
	ttl        = flag.Duration("ttl", 3*time.Second, "how long an entry lives")
	slower     = flag.Duration("slower", 500*time.Millisecond, "sleep added to every build")
)

func main() {
	flag.Parse()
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

	key := fmt.Sprintf("restaurant:%d", *restaurant)
	locked := cache.Cache{Pool: pool, TTL: *ttl}
	early := cache.Cache{Pool: pool, TTL: *ttl, Beta: 1}

	fmt.Printf("%-22s %9s %6s %7s %8s\n", "", "requests", "built", "waited", "slowest")
	for _, round := range []struct {
		name string
		get  func(context.Context, cache.Load) error
	}{
		{"no protection", func(ctx context.Context, load cache.Load) error {
			return unprotected(ctx, pool, key, load)
		}},
		{"lock", func(ctx context.Context, load cache.Load) error {
			_, err := locked.Get(ctx, key, load)
			return err
		}},
		{"lock + early refresh", func(ctx context.Context, load cache.Load) error {
			_, err := early.Get(ctx, key, load)
			return err
		}},
	} {
		if _, err := pool.Exec(ctx, `DELETE FROM cache_entries WHERE key = $1`, key); err != nil {
			return fmt.Errorf("forget the page: %w", err)
		}
		if first := open(ctx, round.get); first.err != nil {
			return first.err
		}
		visits, err := visitAll(ctx, round.get)
		if err != nil {
			return err
		}
		var built, waited int
		var slowest time.Duration
		for _, v := range visits {
			slowest = max(slowest, v.took)
			switch {
			case v.built:
				built++
			case v.took > 50*time.Millisecond:
				waited++
			}
		}
		fmt.Printf("%-22s %9d %6d %7d %8s\n", round.name, len(visits), built, waited,
			slowest.Round(10*time.Millisecond))
	}
	return nil
}

type visit struct {
	took  time.Duration
	built bool
	err   error
}

// open is one visitor, who either finds the page, waits for it, or builds it.
func open(ctx context.Context, get func(context.Context, cache.Load) error) (v visit) {
	start := time.Now()
	v.err = get(ctx, func(ctx context.Context, tx pgx.Tx) (page json.RawMessage, err error) {
		v.built = true
		if _, err = tx.Exec(ctx, `SELECT pg_sleep($1)`, slower.Seconds()); err != nil {
			return nil, err
		}
		err = tx.QueryRow(ctx, `SELECT restaurant_page($1)`, *restaurant).Scan(&page)
		return page, err
	})
	v.took = time.Since(start)
	return v
}

// visitAll sends visitors at a steady rate, whether or not earlier ones are done.
func visitAll(ctx context.Context, get func(context.Context, cache.Load) error) ([]visit, error) {
	tick := time.NewTicker(time.Second / time.Duration(*rate))
	defer tick.Stop()
	visits := make([]visit, int(length.Seconds()*float64(*rate)))
	var wg sync.WaitGroup
	for i := range visits {
		<-tick.C
		wg.Go(func() { visits[i] = open(ctx, get) })
	}
	wg.Wait()
	for _, v := range visits {
		if v.err != nil {
			return nil, v.err
		}
	}
	return visits, nil
}

// unprotected is the cache that everybody writes first.
func unprotected(ctx context.Context, pool *pgxpool.Pool, key string, load cache.Load) error {
	var page json.RawMessage
	err := pool.QueryRow(ctx, `
		SELECT value FROM cache_entries
		WHERE key = $1 AND expires_at > now()`, key).Scan(&page)
	if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if page, err = load(ctx, tx); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `
			INSERT INTO cache_entries (key, value, took, expires_at)
			VALUES ($1, $2, clock_timestamp() - now(), now() + $3)
			ON CONFLICT (key) DO UPDATE
			SET value = EXCLUDED.value, took = EXCLUDED.took, expires_at = EXCLUDED.expires_at`,
			key, page, *ttl)
		return err
	})
}
