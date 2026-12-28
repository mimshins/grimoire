package geo_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"delivery/geo"
	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const waiting = "status IN ('placed', 'preparing')"

func setup(t *testing.T) (context.Context, *pgxpool.Pool) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, "SELECT FROM courier_locations"); err != nil {
		t.Skip(err)
	}
	reset := func() {
		if _, err := pool.Exec(ctx, "UPDATE orders SET courier_id = NULL WHERE "+waiting); err != nil {
			t.Fatal(err)
		}
	}
	reset()
	t.Cleanup(reset)
	_, err = pool.Exec(ctx, `
		UPDATE courier_locations SET recorded_at = recorded_at + (
			SELECT now() - max(recorded_at) FROM courier_locations)`)
	if err != nil {
		t.Fatal(err)
	}
	return ctx, pool
}

func assign(ctx context.Context, pool *pgxpool.Pool, id int64) error {
	return pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		return geo.AssignNearest(ctx, tx, id)
	})
}

func TestNearestCourierAcrossTheRiverIsNotChosen(t *testing.T) {
	ctx, pool := setup(t)
	if err := assign(ctx, pool, 999963); err != nil {
		t.Fatal(err)
	}
	var courier int64
	if err := pool.QueryRow(ctx, "SELECT courier_id FROM orders WHERE id = 999963").Scan(&courier); err != nil {
		t.Fatal(err)
	}
	if courier != 540 {
		t.Fatalf("courier %d, want 540", courier)
	}
}

func TestDispatchersNeverShareACourier(t *testing.T) {
	ctx, pool := setup(t)
	rows, err := pool.Query(ctx, "SELECT id FROM orders WHERE "+waiting)
	if err != nil {
		t.Fatal(err)
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for _, id := range ids {
		wg.Go(func() {
			if err := assign(ctx, pool, id); err != nil && !errors.Is(err, geo.ErrNoCourier) {
				t.Error(err)
			}
		})
	}
	wg.Wait()

	var assigned, couriers int
	err = pool.QueryRow(ctx, "SELECT count(courier_id), count(DISTINCT courier_id) FROM orders WHERE "+waiting).
		Scan(&assigned, &couriers)
	if err != nil {
		t.Fatal(err)
	}
	if assigned == 0 || assigned != couriers {
		t.Fatalf("%d orders share %d couriers", assigned, couriers)
	}
}

func TestLockedOrderDoesNotStopDispatch(t *testing.T) {
	ctx, pool := setup(t)
	editor, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer editor.Rollback(ctx)
	if _, err := editor.Exec(ctx, "UPDATE orders SET total = total WHERE id = 999963"); err != nil {
		t.Fatal(err)
	}

	blocked := make(chan error, 1)
	go func() { blocked <- assign(ctx, pool, 999963) }()
	for waiters := 0; waiters == 0; time.Sleep(10 * time.Millisecond) {
		err := pool.QueryRow(ctx, `
			SELECT count(*) FROM pg_stat_activity
			WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&waiters)
		if err != nil {
			t.Fatal(err)
		}
	}

	soon, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := assign(soon, pool, 999962); err != nil {
		t.Errorf("another order: %v", err)
	}
	if err := editor.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-blocked; err != nil {
		t.Errorf("the locked order: %v", err)
	}
}
