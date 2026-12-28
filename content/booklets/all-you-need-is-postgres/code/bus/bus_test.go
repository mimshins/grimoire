package bus

import (
	"context"
	"encoding/json"
	"errors"
	"math/rand/v2"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// setup empties the log in the database that DATABASE_URL names.
func setup(t *testing.T) (context.Context, *pgxpool.Pool) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, "TRUNCATE events, consumer_offsets"); err != nil {
		t.Skip(err)
	}
	return ctx, pool
}

func publish(t *testing.T, ctx context.Context, tx pgx.Tx, key string) {
	t.Helper()
	if err := Publish(ctx, tx, "test", key, map[string]string{"order_id": key}); err != nil {
		t.Fatal(err)
	}
}

func TestLateCommitIsReadInOrder(t *testing.T) {
	ctx, pool := setup(t)
	if _, err := pool.Exec(ctx, "INSERT INTO consumer_offsets VALUES ('test')"); err != nil {
		t.Fatal(err)
	}
	var got []string
	c := Consumer{Pool: pool, Name: "test", Handle: func(_ context.Context, _ pgx.Tx, events []Event) error {
		for _, e := range events {
			got = append(got, e.Key)
			var p struct {
				OrderID string `json:"order_id"`
			}
			if err := json.Unmarshal(e.Payload, &p); err != nil || p.OrderID != e.Key {
				t.Errorf("payload %s of event %s: %v", e.Payload, e.Key, err)
			}
		}
		return nil
	}}

	slow, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer slow.Rollback(ctx)
	publish(t, ctx, slow, "slow 1")
	if err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		publish(t, ctx, tx, "fast")
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	publish(t, ctx, slow, "slow 2")

	if n, err := c.next(ctx, 2); n != 0 || err != nil {
		t.Fatalf("read %d events past an open transaction, error %v", n, err)
	}
	if err := slow.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := c.next(ctx, 2); err != nil {
			t.Fatal(err)
		}
	}
	if want := []string{"slow 1", "slow 2", "fast"}; !slices.Equal(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestFailedBatchLeavesNothingBehind(t *testing.T) {
	ctx, pool := setup(t)
	if err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		publish(t, ctx, tx, "one")
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	running, stop := context.WithTimeout(ctx, 10*time.Second)
	defer stop()
	calls := 0
	c := Consumer{Pool: pool, Name: "test", Topics: []string{"test"}, Poll: 10 * time.Millisecond}
	c.Handle = func(ctx context.Context, tx pgx.Tx, events []Event) error {
		calls++
		if err := Publish(ctx, tx, "effect", events[0].Key, events[0].Payload); err != nil {
			return err
		}
		if calls < 3 {
			return errors.New("boom")
		}
		time.AfterFunc(50*time.Millisecond, stop)
		return nil
	}
	if err := c.Run(running); err != nil {
		t.Fatal(err)
	}
	var effects int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM events WHERE topic = 'effect'").Scan(&effects); err != nil {
		t.Fatal(err)
	}
	if calls != 3 || effects != 1 {
		t.Fatalf("%d calls, %d effects", calls, effects)
	}
}

func TestBusyLogIsReadCompletelyAndOnce(t *testing.T) {
	ctx, pool := setup(t)
	const publishers, each = 8, 100

	running, stop := context.WithCancel(ctx)
	defer stop()
	var mu sync.Mutex
	seen := map[string]int{}
	var copies sync.WaitGroup
	for range 2 {
		copies.Go(func() {
			c := Consumer{Pool: pool, Name: "test", Topics: []string{"test"}, Batch: 7, Poll: time.Millisecond}
			c.Handle = func(_ context.Context, _ pgx.Tx, events []Event) error {
				mu.Lock()
				defer mu.Unlock()
				for _, e := range events {
					seen[e.Key]++
				}
				return nil
			}
			if err := c.Run(running); err != nil {
				t.Error(err)
			}
		})
	}

	var writers sync.WaitGroup
	for p := range publishers {
		writers.Go(func() {
			for n := range each {
				err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
					key := strconv.Itoa(p*each + n)
					if err := Publish(ctx, tx, "test", key, map[string]string{"order_id": key}); err != nil {
						return err
					}
					time.Sleep(rand.N(3 * time.Millisecond))
					return nil
				})
				if err != nil {
					t.Error(err)
				}
			}
		})
	}
	writers.Wait()

	total := func() int {
		mu.Lock()
		defer mu.Unlock()
		return len(seen)
	}
	for deadline := time.Now().Add(10 * time.Second); total() < publishers*each && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
	}
	stop()
	copies.Wait()
	if len(seen) != publishers*each {
		t.Fatalf("saw %d of %d events", len(seen), publishers*each)
	}
	for key, n := range seen {
		if n != 1 {
			t.Errorf("event %s handled %d times", key, n)
		}
	}
}
