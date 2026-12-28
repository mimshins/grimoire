package cache_test

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"delivery/cache"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func setup(t *testing.T) (context.Context, *pgxpool.Pool) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, "TRUNCATE cache_entries"); err != nil {
		t.Skip(err)
	}
	return ctx, pool
}

func constant(value string) cache.Load {
	return func(context.Context, pgx.Tx) (json.RawMessage, error) {
		return json.RawMessage(value), nil
	}
}

func get(t *testing.T, ctx context.Context, c cache.Cache, load cache.Load) string {
	value, err := c.Get(ctx, "test", load)
	if err != nil {
		t.Fatal(err)
	}
	return string(value)
}

func TestOneCallerBuildsAndTheRestWait(t *testing.T) {
	ctx, pool := setup(t)
	c := cache.Cache{Pool: pool, TTL: time.Minute}

	var built atomic.Int32
	var wg sync.WaitGroup
	for range 50 {
		wg.Go(func() {
			value, err := c.Get(ctx, "test", func(context.Context, pgx.Tx) (json.RawMessage, error) {
				built.Add(1)
				time.Sleep(100 * time.Millisecond)
				return json.RawMessage(`"page"`), nil
			})
			if err != nil || string(value) != `"page"` {
				t.Errorf("%s, %v", value, err)
			}
		})
	}
	wg.Wait()
	if built.Load() != 1 {
		t.Fatalf("built %d times", built.Load())
	}
}

func TestFailedEarlyRefreshKeepsTheOldValue(t *testing.T) {
	ctx, pool := setup(t)
	c := cache.Cache{Pool: pool, TTL: time.Minute, Beta: 1e9}
	get(t, ctx, c, constant(`"old"`))

	broken := func(context.Context, pgx.Tx) (json.RawMessage, error) {
		return nil, errors.New("boom")
	}
	if got := get(t, ctx, c, broken); got != `"old"` {
		t.Fatal(got)
	}
	if got := get(t, ctx, c, constant(`"new"`)); got != `"new"` {
		t.Fatal(got)
	}
}

func TestInvalidateBeatsABuildInProgress(t *testing.T) {
	ctx, pool := setup(t)
	c := cache.Cache{Pool: pool, TTL: time.Minute}

	reading := make(chan struct{})
	done := make(chan error)
	go func() {
		_, err := c.Get(ctx, "test", func(context.Context, pgx.Tx) (json.RawMessage, error) {
			close(reading)
			time.Sleep(100 * time.Millisecond)
			return json.RawMessage(`"old price"`), nil
		})
		done <- err
	}()
	<-reading
	err := pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		return cache.Invalidate(ctx, tx, "test")
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if got := get(t, ctx, c, constant(`"new price"`)); got != `"new price"` {
		t.Fatal(got)
	}
}

func TestAVisitorWhoLeavesDoesNotStopTheBuild(t *testing.T) {
	ctx, pool := setup(t)
	c := cache.Cache{Pool: pool, TTL: time.Minute}

	hurried, cancel := context.WithTimeout(ctx, 50*time.Millisecond)
	defer cancel()
	c.Get(hurried, "test", func(ctx context.Context, tx pgx.Tx) (json.RawMessage, error) {
		_, err := tx.Exec(ctx, "SELECT pg_sleep(0.2)")
		return json.RawMessage(`"first"`), err
	})
	if got := get(t, ctx, c, constant(`"second"`)); got != `"first"` {
		t.Fatal(got)
	}
}

func TestInvalidateRefusesRepeatableRead(t *testing.T) {
	ctx, pool := setup(t)
	err := pg.InTx(ctx, pool, pgx.TxOptions{IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		return cache.Invalidate(ctx, tx, "test")
	})
	if err == nil {
		t.Fatal("no error")
	}
}

func TestNothingFoundIsAValue(t *testing.T) {
	ctx, pool := setup(t)
	c := cache.Cache{Pool: pool, TTL: time.Minute}
	missing := func(ctx context.Context, tx pgx.Tx) (page json.RawMessage, err error) {
		err = tx.QueryRow(ctx, `SELECT coalesce(NULL::json, 'null')`).Scan(&page)
		return page, err
	}
	get(t, ctx, c, missing)
	if got := get(t, ctx, c, constant(`"built again"`)); got != "null" {
		t.Fatal(got)
	}
}
