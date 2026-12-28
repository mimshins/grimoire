package limit_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"delivery/limit"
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
	if _, err := pool.Exec(ctx, `
		DELETE FROM leases WHERE name = 'test';
		DELETE FROM rate_buckets WHERE key = 'test';
		DELETE FROM rate_windows WHERE key = 'test'`); err != nil {
		t.Skip(err)
	}
	return ctx, pool
}

func acquire(t *testing.T, ctx context.Context, db limit.DB, holder string, ttl time.Duration) (int64, bool) {
	t.Helper()
	token, ok, err := limit.Acquire(ctx, db, "test", holder, ttl)
	if err != nil {
		t.Fatal(err)
	}
	return token, ok
}

func claim(holder string, token int64) limit.Lease {
	return limit.Lease{Name: "test", Holder: holder, Token: token}
}

func guard(ctx context.Context, pool *pgxpool.Pool, lease limit.Lease) error {
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error { return limit.Guard(ctx, tx, lease) })
}

func TestLateHolderIsRefused(t *testing.T) {
	ctx, pool := setup(t)
	first, _ := acquire(t, ctx, pool, "a", 50*time.Millisecond)
	if _, ok := acquire(t, ctx, pool, "b", time.Minute); ok {
		t.Fatal("two holders at once")
	}
	time.Sleep(60 * time.Millisecond)
	if err := guard(ctx, pool, claim("a", first)); err != nil {
		t.Fatalf("expired but not taken: %v", err)
	}
	if err := limit.Renew(ctx, pool, claim("a", first), time.Minute); !errors.Is(err, limit.ErrLeaseLost) {
		t.Fatalf("renewal of an expired lease: %v", err)
	}
	second, ok := acquire(t, ctx, pool, "b", time.Minute)
	if !ok || second <= first {
		t.Fatalf("token %d after %d, ok = %v", second, first, ok)
	}
	if err := guard(ctx, pool, claim("a", first)); !errors.Is(err, limit.ErrLeaseLost) {
		t.Fatalf("late holder: %v", err)
	}
	if err := limit.Release(ctx, pool, claim("b", second)); err != nil {
		t.Fatal(err)
	}
	if err := limit.Renew(ctx, pool, claim("b", second), time.Minute); !errors.Is(err, limit.ErrLeaseLost) {
		t.Fatalf("renewal of a released lease: %v", err)
	}
	if third, ok := acquire(t, ctx, pool, "a", time.Minute); !ok || third <= second {
		t.Fatalf("token %d after a release at %d, ok = %v", third, second, ok)
	}
}

func TestSameTokenAfterFailoverIsRefused(t *testing.T) {
	ctx, pool := setup(t)
	lost, _ := acquire(t, ctx, pool, "a", time.Minute)
	if _, err := pool.Exec(ctx, "DELETE FROM leases WHERE name = 'test'"); err != nil {
		t.Fatal(err)
	}
	if again, _ := acquire(t, ctx, pool, "b", time.Minute); again != lost {
		t.Fatalf("token %d, want %d again", again, lost)
	}
	if err := guard(ctx, pool, claim("a", lost)); !errors.Is(err, limit.ErrLeaseLost) {
		t.Fatalf("holder from before the failover: %v", err)
	}
}

func TestGuardBlocksATakeoverButNotForLong(t *testing.T) {
	ctx, pool := setup(t)
	token, _ := acquire(t, ctx, pool, "a", time.Millisecond)
	time.Sleep(5 * time.Millisecond)

	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if err := limit.Guard(ctx, tx, claim("a", token)); err != nil {
		t.Fatal(err)
	}
	impatient, cancel := context.WithTimeout(ctx, 100*time.Millisecond)
	defer cancel()
	if _, ok, err := limit.Acquire(impatient, pool, "test", "b", time.Minute); err == nil {
		t.Fatalf("taken during a guarded transaction, ok = %v", ok)
	}
	patient, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if _, ok := acquire(t, patient, pool, "b", time.Minute); !ok {
		t.Fatal("a frozen transaction kept the lease")
	}
	if err := tx.Commit(ctx); err == nil {
		t.Fatal("the frozen transaction committed")
	}
}

func TestHoldRenewsAndStopsWhenLost(t *testing.T) {
	ctx, pool := setup(t)
	held, err := limit.Hold(ctx, pool, "test", "a", 900*time.Millisecond, func(ctx context.Context, _ limit.Lease) error {
		time.Sleep(1500 * time.Millisecond)
		if _, ok := acquire(t, ctx, pool, "b", time.Minute); ok {
			t.Error("lease was not renewed")
		}
		if _, err := pool.Exec(ctx, "UPDATE leases SET token = token + 1 WHERE name = 'test'"); err != nil {
			t.Error(err)
		}
		<-ctx.Done()
		return ctx.Err()
	})
	if !held || !errors.Is(err, limit.ErrLeaseLost) {
		t.Fatalf("held = %v, err = %v", held, err)
	}
}

func TestHoldSurvivesASlowRenewal(t *testing.T) {
	ctx, pool := setup(t)
	held, err := limit.Hold(ctx, pool, "test", "a", 1500*time.Millisecond, func(ctx context.Context, lease limit.Lease) error {
		tx, err := pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer tx.Rollback(ctx)
		if err := limit.Guard(ctx, tx, lease); err != nil {
			return err
		}
		time.Sleep(1200 * time.Millisecond)
		if err := tx.Commit(ctx); err != nil {
			return err
		}
		time.Sleep(600 * time.Millisecond)
		return ctx.Err()
	})
	if !held || err != nil {
		t.Fatalf("held = %v, err = %v", held, err)
	}
}

func TestHoldLeavesNoLeaseBehind(t *testing.T) {
	ctx, pool := setup(t)
	for i := range 50 {
		held, err := limit.Hold(ctx, pool, "test", "a", 60*time.Millisecond, func(context.Context, limit.Lease) error {
			time.Sleep(20 * time.Millisecond)
			return nil
		})
		if !held || err != nil {
			t.Fatalf("run %d: held = %v, err = %v", i, held, err)
		}
	}
}

func passes(t *testing.T, calls int, allow func() (bool, error)) int64 {
	var n atomic.Int64
	var wg sync.WaitGroup
	for range calls {
		wg.Go(func() {
			ok, err := allow()
			if err != nil {
				t.Error(err)
			}
			if ok {
				n.Add(1)
			}
		})
	}
	wg.Wait()
	return n.Load()
}

func TestLimitsHoldUnderConcurrency(t *testing.T) {
	ctx, pool := setup(t)
	if n := passes(t, 300, func() (bool, error) { return limit.Allow(ctx, pool, "test", 0.001, 20) }); n != 20 {
		t.Errorf("bucket let %d through, want 20", n)
	}
	if n := passes(t, 300, func() (bool, error) { return limit.AllowInWindow(ctx, pool, "test", 20, 24*time.Hour) }); n != 20 {
		t.Errorf("window let %d through, want 20", n)
	}
}

func TestBurstKeepsItsFraction(t *testing.T) {
	ctx, pool := setup(t)
	if _, err := limit.Allow(ctx, pool, "test", 0.001, 1.5); err != nil {
		t.Fatal(err)
	}
	var tokens float64
	if err := pool.QueryRow(ctx, "SELECT tokens FROM rate_buckets WHERE key = 'test'").Scan(&tokens); err != nil {
		t.Fatal(err)
	}
	if tokens != 0.5 {
		t.Fatalf("%v tokens left of 1.5", tokens)
	}
}

func TestWindowRemembersThePreviousOne(t *testing.T) {
	ctx, pool := setup(t)
	const window = 24 * time.Hour
	if _, err := pool.Exec(ctx, `
		INSERT INTO rate_windows (key, starts_at, hits)
		VALUES ('test', date_bin($1, now(), 'epoch') - $1::interval, 1000000000)`, window); err != nil {
		t.Fatal(err)
	}
	if ok, err := limit.AllowInWindow(ctx, pool, "test", 20, window); ok || err != nil {
		t.Fatalf("ok = %v, err = %v", ok, err)
	}
}

func TestMiddleware(t *testing.T) {
	ctx, pool := setup(t)
	served := 0
	call := func(ctx context.Context, db limit.DB) *httptest.ResponseRecorder {
		h := limit.Middleware(db, 0.1, 1, func(*http.Request) string { return "test" })(
			http.HandlerFunc(func(http.ResponseWriter, *http.Request) { served++ }))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequestWithContext(ctx, "GET", "/", nil))
		return w
	}
	if w := call(ctx, pool); w.Code != http.StatusOK {
		t.Fatalf("first call: %d", w.Code)
	}
	if w := call(ctx, pool); w.Code != http.StatusTooManyRequests || w.Header().Get("Retry-After") != "10" {
		t.Fatalf("second call: %d, %v", w.Code, w.Header())
	}
	broken, err := pg.Open(ctx)
	if err != nil {
		t.Fatal(err)
	}
	broken.Close()
	if w := call(ctx, broken); w.Code != http.StatusOK {
		t.Fatalf("limiter down: %d", w.Code)
	}

	gone, hangUp := context.WithCancel(ctx)
	hangUp()
	before := served
	if call(gone, pool); served != before {
		t.Fatal("served a client that had hung up")
	}
}
