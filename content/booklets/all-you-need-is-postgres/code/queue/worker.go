package queue

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"math/rand/v2"
	"slices"
	"sync"
	"time"

	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Handler does the work of a job. Slow work goes in the body, where no
// transaction is open. What it writes to the database goes in the function it
// returns, which commits together with the end of the job.
type Handler func(ctx context.Context, job Job) (Commit, error)

// Commit writes the result of a job.
type Commit func(ctx context.Context, tx pgx.Tx) error

// Worker claims jobs and runs their handlers.
type Worker struct {
	Pool        *pgxpool.Pool
	Handlers    map[string]Handler
	Concurrency int
	Lease       time.Duration
	Poll        time.Duration
	Grace       time.Duration
}

// Run works until ctx ends. Then it claims nothing more, gives the jobs in hand
// Grace to finish, and returns.
func (w *Worker) Run(ctx context.Context) {
	inHand, abandon := context.WithCancel(context.WithoutCancel(ctx))
	defer abandon()
	stop := context.AfterFunc(ctx, func() { time.AfterFunc(w.Grace, abandon) })
	defer stop()

	var wg sync.WaitGroup
	for range w.Concurrency {
		wg.Go(func() { w.loop(ctx, inHand) })
	}
	wg.Wait()
}

func (w *Worker) loop(ctx, inHand context.Context) {
	kinds := slices.Collect(maps.Keys(w.Handlers))
	for ctx.Err() == nil {
		job, err := Claim(ctx, w.Pool, kinds, w.Lease)
		if err != nil && ctx.Err() == nil {
			slog.Error("claim failed", "error", err)
		}
		if job != nil {
			w.do(inHand, *job)
			continue
		}
		select {
		case <-ctx.Done():
		case <-time.After(w.Poll/2 + rand.N(w.Poll)):
		}
	}
}

func (w *Worker) do(ctx context.Context, job Job) {
	log := slog.With("job", job.ID, "kind", job.Kind, "attempt", job.Attempt)
	err := errDied
	if !job.Spent {
		err = w.handle(ctx, job)
	}
	if err == nil {
		log.Info("done")
		return
	}
	log.Warn("failed", "error", err)
	last, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if ctx.Err() != nil {
		err = Release(last, w.Pool, job)
	} else {
		err = Fail(last, w.Pool, job, err)
	}
	if err != nil {
		log.Warn("not rescheduled", "error", err)
	}
}

var errDied = errors.New("the worker died on the last attempt")

func (w *Worker) handle(ctx context.Context, job Job) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("panic: %v", r)
		}
	}()
	commit, err := w.work(ctx, job)
	if err != nil {
		return err
	}
	return pg.InTx(ctx, w.Pool, pgx.TxOptions{}, func(tx pgx.Tx) error {
		if commit != nil {
			if err := commit(ctx, tx); err != nil {
				return err
			}
		}
		return Complete(ctx, tx, job)
	})
}

func (w *Worker) work(ctx context.Context, job Job) (Commit, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go w.heartbeat(ctx, cancel, job)
	return w.Handlers[job.Kind](ctx, job)
}

// heartbeat renews the lease while the handler runs, and stops the handler when
// the lease is gone.
func (w *Worker) heartbeat(ctx context.Context, cancel context.CancelFunc, job Job) {
	ends := time.Now().Add(w.Lease)
	tick := time.NewTicker(w.Lease / 3)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			start := time.Now()
			try, done := context.WithDeadline(ctx, ends)
			err := Extend(try, w.Pool, job, w.Lease)
			done()
			if err == nil {
				ends = start.Add(w.Lease)
			} else if errors.Is(err, ErrLeaseLost) || !time.Now().Before(ends) {
				cancel()
				return
			}
		}
	}
}
