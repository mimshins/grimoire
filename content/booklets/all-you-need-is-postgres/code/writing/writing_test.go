package writing_test

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"delivery/pg"
	"delivery/writing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func open(t *testing.T) *pgxpool.Pool {
	t.Helper()
	pool, err := pg.Open(t.Context())
	if err != nil {
		t.Skip(err)
	}
	t.Cleanup(pool.Close)
	return pool
}

func TestReserveKeepsOverlapsApart(t *testing.T) {
	pool := open(t)
	from := time.Date(2031, 1, 1, 20, 0, 0, 0, time.UTC)
	clean := func() {
		_, err := pool.Exec(context.Background(), `
			DELETE FROM reservations WHERE during && tstzrange($1, $2)`,
			from, from.Add(24*time.Hour))
		if err != nil {
			t.Fatal(err)
		}
	}
	clean()
	defer clean()
	book := func(start time.Time) error {
		return writing.Reserve(t.Context(), pool, writing.Booking{
			RestaurantID: 1644, TableNo: 4, UserID: 44, PartySize: 2,
			From: start, To: start.Add(2 * time.Hour),
		})
	}

	// Each guest comes ten minutes after the one before, so the evenings
	// overlap without being equal.
	var wg sync.WaitGroup
	errs := make([]error, 6)
	for i := range errs {
		wg.Go(func() {
			errs[i] = book(from.Add(time.Duration(i) * 10 * time.Minute))
		})
	}
	wg.Wait()

	confirmed := 0
	for _, err := range errs {
		if err == nil {
			confirmed++
		} else if !errors.Is(err, writing.ErrTaken) {
			t.Error(err)
		}
	}
	if confirmed != 1 {
		t.Errorf("%d guests have the table", confirmed)
	}
	if err := book(from.Add(4 * time.Hour)); err != nil {
		t.Errorf("a free evening: %v", err)
	}
}

func TestStorePositionsTwice(t *testing.T) {
	pool := open(t)
	undo := errors.New("undo")
	ps := []writing.Position{
		{CourierID: 1, RecordedAt: time.Date(2031, 1, 1, 0, 0, 0, 0, time.UTC)},
		{CourierID: 1, RecordedAt: time.Date(2031, 1, 1, 0, 1, 0, 0, time.UTC)},
	}
	err := pg.InTx(t.Context(), pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		for _, want := range []int64{2, 0} {
			got, err := writing.StorePositions(t.Context(), tx, ps)
			if err != nil {
				return err
			}
			if got != want {
				t.Errorf("stored %d, want %d", got, want)
			}
			if _, err := tx.Exec(t.Context(), `DROP TABLE incoming`); err != nil {
				return err
			}
		}
		return undo
	})
	if !errors.Is(err, undo) {
		t.Fatal(err)
	}
}
