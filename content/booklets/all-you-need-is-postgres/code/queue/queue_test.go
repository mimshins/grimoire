package queue_test

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"delivery/pg"
	"delivery/queue"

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
	if _, err := pool.Exec(ctx, "TRUNCATE jobs, jobs_dead"); err != nil {
		t.Skip(err)
	}
	return ctx, pool
}

func enqueue(t *testing.T, ctx context.Context, pool *pgxpool.Pool, n int) {
	err := pg.InTx(ctx, pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		for i := range n {
			if err := queue.Enqueue(ctx, tx, "test", map[string]int{"n": i}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func count(t *testing.T, ctx context.Context, pool *pgxpool.Pool, table string) (n int) {
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM "+table).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestWorkersShareJobsWithoutOverlap(t *testing.T) {
	ctx, pool := setup(t)
	enqueue(t, ctx, pool, 200)

	var ran atomic.Int32
	running, stop := context.WithCancel(ctx)
	w := queue.Worker{
		Pool: pool, Concurrency: 8, Lease: time.Minute, Poll: 10 * time.Millisecond, Grace: time.Second,
		Handlers: map[string]queue.Handler{"test": func(context.Context, queue.Job) (queue.Commit, error) {
			if ran.Add(1) == 200 {
				stop()
			}
			return nil, nil
		}},
	}
	w.Run(running)
	if n := count(t, ctx, pool, "jobs"); ran.Load() != 200 || n != 0 {
		t.Fatalf("%d runs, %d jobs left", ran.Load(), n)
	}
}

func TestLostLeaseCannotFinishTheJob(t *testing.T) {
	ctx, pool := setup(t)
	enqueue(t, ctx, pool, 1)
	kinds := []string{"test"}

	first, err := queue.Claim(ctx, pool, kinds, time.Millisecond)
	if err != nil || first == nil {
		t.Fatal(first, err)
	}
	time.Sleep(20 * time.Millisecond)
	second, err := queue.Claim(ctx, pool, kinds, time.Minute)
	if err != nil || second == nil || second.Attempt != 2 {
		t.Fatal(second, err)
	}
	finish := func(job queue.Job) error {
		return pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error { return queue.Complete(ctx, tx, job) })
	}
	if err := finish(*first); !errors.Is(err, queue.ErrLeaseLost) {
		t.Fatalf("first worker: %v", err)
	}
	if err := finish(*second); err != nil {
		t.Fatalf("second worker: %v", err)
	}
}

func TestLastFailureBuriesTheJob(t *testing.T) {
	ctx, pool := setup(t)
	enqueue(t, ctx, pool, 1)
	if _, err := pool.Exec(ctx, "UPDATE jobs SET max_attempts = 2"); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := pool.Exec(ctx, "UPDATE jobs SET run_at = now()"); err != nil {
			t.Fatal(err)
		}
		job, err := queue.Claim(ctx, pool, []string{"test"}, time.Minute)
		if err != nil || job == nil {
			t.Fatal(job, err)
		}
		if err := queue.Fail(ctx, pool, *job, errors.New("boom")); err != nil {
			t.Fatal(err)
		}
	}
	if live, dead := count(t, ctx, pool, "jobs"), count(t, ctx, pool, "jobs_dead"); live != 0 || dead != 1 {
		t.Fatalf("%d live, %d dead", live, dead)
	}
}

func worker(pool *pgxpool.Pool, handler queue.Handler) *queue.Worker {
	return &queue.Worker{
		Pool: pool, Concurrency: 1, Lease: 900 * time.Millisecond, Poll: 10 * time.Millisecond,
		Grace: 100 * time.Millisecond, Handlers: map[string]queue.Handler{"test": handler},
	}
}

func TestJobThatKillsItsWorkerIsBuriedWithoutAnotherRun(t *testing.T) {
	ctx, pool := setup(t)
	enqueue(t, ctx, pool, 1)
	if _, err := pool.Exec(ctx, "UPDATE jobs SET max_attempts = 1, attempts = 1"); err != nil {
		t.Fatal(err)
	}
	running, stop := context.WithTimeout(ctx, 500*time.Millisecond)
	defer stop()
	worker(pool, func(context.Context, queue.Job) (queue.Commit, error) {
		t.Error("the job ran again")
		return nil, nil
	}).Run(running)
	if live, dead := count(t, ctx, pool, "jobs"), count(t, ctx, pool, "jobs_dead"); live != 0 || dead != 1 {
		t.Fatalf("%d live, %d dead", live, dead)
	}
}

func TestPanicInCommitIsAFailedAttempt(t *testing.T) {
	ctx, pool := setup(t)
	enqueue(t, ctx, pool, 1)
	running, stop := context.WithTimeout(ctx, 500*time.Millisecond)
	defer stop()
	worker(pool, func(context.Context, queue.Job) (queue.Commit, error) {
		return func(context.Context, pgx.Tx) error { panic("commit") }, nil
	}).Run(running)
	var cause string
	if err := pool.QueryRow(ctx, "SELECT last_error FROM jobs").Scan(&cause); err != nil || cause != "panic: commit" {
		t.Fatal(cause, err)
	}
}

func TestShutdownDoesNotCostAnAttempt(t *testing.T) {
	ctx, pool := setup(t)
	enqueue(t, ctx, pool, 1)
	if _, err := pool.Exec(ctx, "UPDATE jobs SET max_attempts = 1"); err != nil {
		t.Fatal(err)
	}
	running, stop := context.WithCancel(ctx)
	worker(pool, func(ctx context.Context, _ queue.Job) (queue.Commit, error) {
		stop()
		<-ctx.Done()
		return nil, ctx.Err()
	}).Run(running)
	job, err := queue.Claim(ctx, pool, []string{"test"}, time.Minute)
	if err != nil || job == nil || job.Attempt != 2 || job.Spent {
		t.Fatal(job, err)
	}
}

func TestHeartbeatKeepsTheLease(t *testing.T) {
	ctx, pool := setup(t)
	enqueue(t, ctx, pool, 1)
	running, stop := context.WithCancel(ctx)
	worker(pool, func(ctx context.Context, _ queue.Job) (queue.Commit, error) {
		defer stop()
		time.Sleep(1500 * time.Millisecond)
		if job, err := queue.Claim(ctx, pool, []string{"test"}, time.Minute); err != nil || job != nil {
			t.Errorf("somebody else got the job: %v %v", job, err)
		}
		return nil, ctx.Err()
	}).Run(running)
	if n := count(t, ctx, pool, "jobs"); n != 0 {
		t.Fatalf("%d jobs left", n)
	}
}
