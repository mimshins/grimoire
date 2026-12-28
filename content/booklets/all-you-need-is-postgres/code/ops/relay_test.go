package ops

import (
	"context"
	"testing"

	"delivery/pg"
	"delivery/queue"

	"github.com/jackc/pgx/v5"
)

// A relay that dies between the send and the delete sends its batch again. Every
// job must arrive, and its result must be written once.
func TestCrashedRelayRepeatsAndLosesNothing(t *testing.T) {
	ctx := context.Background()
	main, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	defer main.Close()
	remote, err := OpenQueue(ctx)
	if err != nil {
		t.Skip(err)
	}
	defer remote.Close()

	err = pg.InTx(ctx, main, pgx.TxOptions{}, func(tx pgx.Tx) error {
		for i := range 30 {
			if err := queue.Enqueue(ctx, tx, "ops_test", map[string]int{"n": i}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Skip(err)
	}

	r := Relay{From: main, To: remote, Kinds: []string{"ops_test"}, Batch: 20}
	if _, err := r.send(ctx); err != nil { // dies before the delete
		t.Fatal(err)
	}
	for moved, want := range []int{20, 10, 0} {
		if n, err := r.move(ctx); err != nil || n != want {
			t.Fatalf("batch %d: moved %d, %v, want %d", moved, n, err, want)
		}
	}

	runs, results := 0, 0
	for {
		job, err := queue.Claim(ctx, remote, r.Kinds, 1e9)
		if err != nil {
			t.Fatal(err)
		}
		if job == nil {
			break
		}
		runs++
		err = Once(ctx, main, *job, func(pgx.Tx) error { results++; return nil })
		if err != nil {
			t.Fatal(err)
		}
		err = pg.InTx(ctx, remote, pgx.TxOptions{}, func(tx pgx.Tx) error {
			return queue.Complete(ctx, tx, *job)
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if runs != 50 || results != 30 {
		t.Fatalf("%d runs wrote %d results, want 50 and 30", runs, results)
	}
}
