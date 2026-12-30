// Package pot pays bonuses out of a fixed amount per evening, and shows a
// transaction that Postgres may ask us to repeat.
package pot

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrEmpty says that the pot can't pay this bonus.
var ErrEmpty = errors.New("the pot is empty")

const potMinor = 200_00

// InTx runs fn in a serializable transaction. It runs fn again when Postgres
// could not fit the transaction in between the others, so fn must not do
// anything that a rollback can't undo.
func InTx(ctx context.Context, db *pgxpool.Pool, fn func(pgx.Tx) error) error {
	const attempts = 10
	options := pgx.TxOptions{IsoLevel: pgx.Serializable}
	for attempt := 1; ; attempt++ {
		err := pgx.BeginTxFunc(ctx, db, options, fn)
		if !retryable(err) {
			return err
		}
		if attempt == attempts {
			return fmt.Errorf("gave up after %d attempts: %w", attempts, err)
		}
		// A random pause, so that the losers don't collide again.
		select {
		case <-ctx.Done():
			return errors.Join(ctx.Err(), err)
		case <-time.After(rand.N(time.Duration(attempt) * 10 * time.Millisecond)):
		}
	}
}

func retryable(err error) bool {
	pgErr, ok := errors.AsType[*pgconn.PgError](err)
	return ok && (pgErr.Code == serializationFailure || pgErr.Code == deadlock)
}

const (
	serializationFailure = "40001"
	deadlock             = "40P01"
)

// grant pays a bonus if the pot still has enough in it.
func grant(ctx context.Context, tx pgx.Tx, courier, minor int64) error {
	var paid int64
	err := tx.QueryRow(ctx,
		"SELECT coalesce(sum(minor), 0)::bigint FROM bonuses").Scan(&paid)
	if err != nil {
		return err
	}
	if minor > potMinor-paid {
		return ErrEmpty
	}
	_, err = tx.Exec(ctx,
		"INSERT INTO bonuses (courier_id, minor) VALUES ($1, $2)", courier, minor)
	return err
}
