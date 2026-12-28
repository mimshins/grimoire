package pg_test

import (
	"context"
	"errors"
	"testing"

	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestInTxRetriesOnlyConflicts(t *testing.T) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	defer pool.Close()

	for code, want := range map[string]int{"40001": 3, "40P01": 3, "23505": 1} {
		calls := 0
		err := pg.InTx(ctx, pool, pgx.TxOptions{}, func(pgx.Tx) error {
			calls++
			if calls < 3 {
				return &pgconn.PgError{Code: code}
			}
			return nil
		})
		if calls != want {
			t.Errorf("%s: %d calls, want %d", code, calls, want)
		}
		if retried := want > 1; retried == errors.As(err, new(*pgconn.PgError)) {
			t.Errorf("%s: returned %v", code, err)
		}
	}
}
