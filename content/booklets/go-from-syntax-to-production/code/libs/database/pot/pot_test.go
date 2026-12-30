//go:build integration

package pot

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"

	"example.com/libs/database/testdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func newPot(t *testing.T) *pgxpool.Pool {
	t.Helper()
	db, err := pgxpool.New(t.Context(), testdb.New(t)+"&pool_max_conns=8")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	_, err = db.Exec(t.Context(),
		"CREATE TABLE bonuses (courier_id bigint NOT NULL, minor bigint NOT NULL)")
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func paidOut(t *testing.T, db *pgxpool.Pool) int64 {
	t.Helper()
	var sum int64
	err := db.QueryRow(t.Context(),
		"SELECT coalesce(sum(minor), 0)::bigint FROM bonuses").Scan(&sum)
	if err != nil {
		t.Fatal(err)
	}
	return sum
}

// Two grants that both look before either pays.
func TestReadCommittedOverdraws(t *testing.T) {
	db := newPot(t)
	ctx := t.Context()
	if err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		return grant(ctx, tx, 211, 150_00)
	}); err != nil {
		t.Fatal(err)
	}
	first, err := db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		t.Fatal(err)
	}
	defer first.Rollback(ctx)
	second, err := db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		t.Fatal(err)
	}
	defer second.Rollback(ctx)
	for _, tx := range []pgx.Tx{first, second} {
		if err := grant(ctx, tx, 212, 50_00); err != nil {
			t.Fatal(err)
		}
	}
	for _, tx := range []pgx.Tx{first, second} {
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if got := paidOut(t, db); got != 250_00 {
		t.Errorf("paid %d", got)
	}
}

// One door around the helper is enough. The 150 euros are gone, and a grant of
// 50 fits in once. The second one commits without asking for Serializable.
func TestPlainTransactionGoesAroundInTx(t *testing.T) {
	db := newPot(t)
	ctx := t.Context()
	if err := InTx(ctx, db, func(tx pgx.Tx) error {
		return grant(ctx, tx, 211, 150_00)
	}); err != nil {
		t.Fatal(err)
	}
	runs := 0
	err := InTx(ctx, db, func(tx pgx.Tx) error {
		runs++
		if err := grant(ctx, tx, 212, 50_00); err != nil {
			return err
		}
		return pgx.BeginFunc(ctx, db, func(plain pgx.Tx) error {
			return grant(ctx, plain, 213, 50_00)
		})
	})
	t.Logf("error: %v, runs: %d, paid: %d cents", err, runs, paidOut(t, db))
	if err != nil || runs != 1 || paidOut(t, db) != 250_00 {
		t.Error("expected both grants to go out")
	}
}

func TestInTxKeepsThePot(t *testing.T) {
	db := newPot(t)
	var runs, granted, refused atomic.Int64
	var wg sync.WaitGroup
	for courier := range int64(8) {
		wg.Go(func() {
			err := InTx(t.Context(), db, func(tx pgx.Tx) error {
				runs.Add(1)
				return grant(t.Context(), tx, courier, 50_00)
			})
			switch {
			case err == nil:
				granted.Add(1)
			case errors.Is(err, ErrEmpty):
				refused.Add(1)
			default:
				t.Error(err)
			}
		})
	}
	wg.Wait()
	t.Logf("%d granted, %d refused, in %d runs, %d cents paid",
		granted.Load(), refused.Load(), runs.Load(), paidOut(t, db))
	if granted.Load() != 4 || paidOut(t, db) != potMinor {
		t.Error("the pot does not add up")
	}
}

func TestInTxStopsWithTheContext(t *testing.T) {
	db := newPot(t)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	err := InTx(ctx, db, func(pgx.Tx) error { return nil })
	if !errors.Is(err, context.Canceled) {
		t.Errorf("InTx = %v", err)
	}
}
