package flow

import (
	"context"
	"errors"
	"maps"
	"os"
	"slices"
	"testing"

	"delivery/pg"
	"delivery/queue"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func setup(t *testing.T) (context.Context, *pgxpool.Pool) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		if os.Getenv("DATABASE_URL") != "" {
			t.Fatal(err)
		}
		t.Skip(err)
	}
	t.Cleanup(pool.Close)
	clean := func() error {
		_, err := pool.Exec(ctx, `
			DELETE FROM workflows WHERE kind = 'test';
			DELETE FROM jobs WHERE payload ->> 'workflow_id' = 'test';
			DELETE FROM idempotency_keys WHERE key = 'test'`)
		return err
	}
	if err := clean(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { clean() })
	return ctx, pool
}

func start(t *testing.T, ctx context.Context, pool *pgxpool.Pool, f Flow) {
	err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error { return f.Start(ctx, tx, "test", 1) })
	if err != nil {
		t.Fatal(err)
	}
}

// pass moves the run forward once, as one job would.
func pass(ctx context.Context, pool *pgxpool.Pool, f Flow) error {
	commit, err := advance(ctx, pool, f, "test")
	if err != nil || commit == nil {
		return err
	}
	return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error { return commit(ctx, tx) })
}

func status(t *testing.T, ctx context.Context, pool *pgxpool.Pool) (s string) {
	if err := pool.QueryRow(ctx, "SELECT status FROM workflows WHERE id = 'test'").Scan(&s); err != nil {
		t.Fatal(err)
	}
	return s
}

func step(done *[]string, name string, err error) func(context.Context, *Run) error {
	return func(ctx context.Context, r *Run) error {
		_, err := Step(ctx, r, name, func(context.Context, string) (string, error) {
			*done = append(*done, name)
			return name, err
		})
		return err
	}
}

func TestFinishedStepsDoNotRunAgain(t *testing.T) {
	ctx, pool := setup(t)
	var done []string
	timeout := errors.New("timeout")
	f := Flow{Kind: "test", Version: 1}
	f.Run = func(ctx context.Context, r *Run) error {
		if err := step(&done, "a", nil)(ctx, r); err != nil {
			return err
		}
		return step(&done, "b", timeout)(ctx, r)
	}
	start(t, ctx, pool, f)
	if err := pass(ctx, pool, f); !errors.Is(err, timeout) {
		t.Fatal(err)
	}
	timeout = nil
	if err := pass(ctx, pool, f); err != nil {
		t.Fatal(err)
	}
	if want := []string{"a", "b", "b"}; !slices.Equal(done, want) || status(t, ctx, pool) != "done" {
		t.Fatalf("ran %v, want %v", done, want)
	}
}

func TestRefusalUndoesNewestFirst(t *testing.T) {
	ctx, pool := setup(t)
	var done []string
	plated := Refuse("already plated")
	f := Flow{Kind: "test", Version: 1}
	f.Run = func(ctx context.Context, r *Run) error {
		for _, name := range []string{"a", "b"} {
			if err := step(&done, name, nil)(ctx, r); err != nil {
				return err
			}
			r.Undo("undo "+name, func(context.Context, string) error {
				done = append(done, "undo "+name)
				if name == "a" {
					return plated
				}
				return nil
			})
		}
		return step(&done, "c", Refuse("no \xc3"))(ctx, r)
	}
	start(t, ctx, pool, f)
	if err := pass(ctx, pool, f); !errors.Is(err, plated) {
		t.Fatal(err)
	}
	plated = nil
	if err := pass(ctx, pool, f); err != nil {
		t.Fatal(err)
	}
	want := []string{"a", "b", "c", "undo b", "undo a", "undo a"}
	if !slices.Equal(done, want) || status(t, ctx, pool) != "undone" {
		t.Fatalf("ran %v, want %v", done, want)
	}
}

func TestNoWayBack(t *testing.T) {
	ctx, pool := setup(t)
	var done []string
	refusal := Refuse("no \xc3")
	f := Flow{Kind: "test", Version: 1}
	f.Run = func(ctx context.Context, r *Run) error {
		if err := step(&done, "a", nil)(ctx, r); err != nil {
			return err
		}
		r.Undo("undo a", func(context.Context, string) error {
			done = append(done, "undo a")
			return nil
		})
		r.NoWayBack()
		return step(&done, "b", refusal)(ctx, r)
	}
	start(t, ctx, pool, f)
	if err := pass(ctx, pool, f); !errors.Is(err, refusal) {
		t.Fatal(err)
	}
	refusal = nil
	if err := pass(ctx, pool, f); err != nil {
		t.Fatal(err)
	}
	if want := []string{"a", "b", "b"}; !slices.Equal(done, want) || status(t, ctx, pool) != "done" {
		t.Fatalf("ran %v, want %v", done, want)
	}
}

func TestOldWorkerLeavesNewRunsAlone(t *testing.T) {
	ctx, pool := setup(t)
	f := Flow{Kind: "test", Version: 2}
	start(t, ctx, pool, f)
	claim := func(version int) *queue.Job {
		f.Version = version
		kinds := slices.Collect(maps.Keys(Handlers(pool, f)))
		job, err := queue.Claim(ctx, pool, kinds, 0)
		if err != nil {
			t.Fatal(err)
		}
		return job
	}
	if job := claim(1); job != nil {
		t.Errorf("the old worker took %+v", job)
	}
	if job := claim(3); job == nil || job.Attempt != 1 {
		t.Errorf("the newer worker got %+v", job)
	}
}

func TestSecondWorkerCannotLogTheSameStep(t *testing.T) {
	ctx, pool := setup(t)
	f := Flow{Kind: "test", Version: 1}
	f.Run = func(ctx context.Context, r *Run) error {
		_, err := StepTx(ctx, r, "a", func(ctx context.Context, tx pgx.Tx) (int, error) { return 1, nil })
		return err
	}
	slow := f
	slow.Run = func(ctx context.Context, r *Run) error {
		_, err := StepTx(ctx, r, "a", func(ctx context.Context, tx pgx.Tx) (int, error) {
			if err := pass(ctx, pool, f); err != nil {
				t.Fatal(err)
			}
			_, err := tx.Exec(ctx, "INSERT INTO idempotency_keys (key, request) VALUES ('test', '2')")
			return 2, err
		})
		return err
	}
	start(t, ctx, pool, f)
	if err := pass(ctx, pool, slow); err == nil {
		t.Fatal("two workers logged one step")
	}
	var output, written int
	err := pool.QueryRow(ctx, `
		SELECT (SELECT output::int FROM workflow_steps WHERE workflow_id = 'test'),
		       (SELECT count(*) FROM idempotency_keys WHERE key = 'test')`).Scan(&output, &written)
	if err != nil || output != 1 || written != 0 {
		t.Fatalf("output %d, %d rows of the loser, %v", output, written, err)
	}
}

func TestChangedCodeStopsAnOpenRun(t *testing.T) {
	ctx, pool := setup(t)
	var done []string
	old := Flow{Kind: "test", Version: 1, Run: func(ctx context.Context, r *Run) error {
		if err := step(&done, "a", nil)(ctx, r); err != nil {
			return err
		}
		return step(&done, "b", errors.New("timeout"))(ctx, r)
	}}
	start(t, ctx, pool, old)
	if err := pass(ctx, pool, old); err == nil {
		t.Fatal("no timeout")
	}
	for name, run := range map[string]func(context.Context, *Run) error{
		"another first step": step(&done, "new", nil),
		"the step removed":   func(context.Context, *Run) error { return nil },
	} {
		if err := pass(ctx, pool, Flow{Kind: "test", Version: 1, Run: run}); !errors.Is(err, ErrChanged) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestOnce(t *testing.T) {
	ctx, pool := setup(t)
	calls := 0
	ask := func(request string) (answer int, err error) {
		err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) (err error) {
			answer, err = Once(ctx, tx, "test", request, func() (int, error) {
				calls++
				return 42, nil
			})
			return err
		})
		return answer, err
	}
	for range 2 {
		if answer, err := ask("a"); err != nil || answer != 42 {
			t.Fatal(answer, err)
		}
	}
	if _, err := ask("b"); !errors.Is(err, ErrKeyReused) || calls != 1 {
		t.Fatal(err, calls)
	}
}
