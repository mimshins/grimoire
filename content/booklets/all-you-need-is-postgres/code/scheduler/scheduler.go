// Package scheduler starts work at set times (chapter 11). The schedules and
// the record of every run are tables, and the work goes to package queue.
package scheduler

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"time"

	"delivery/queue"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Run is one tick of a schedule. JobID is nil when the tick was missed.
type Run struct {
	Schedule string    `json:"schedule"`
	DueAt    time.Time `json:"due_at"`
	JobID    *int64    `json:"-"`
}

// Tick starts every run that is due at the given time, and returns what it
// started and what it recorded as missed. The zero time means now, on the
// database's clock.
func Tick(ctx context.Context, db queue.DB, at time.Time) ([]Run, error) {
	when := &at
	if at.IsZero() {
		when = nil
	}
	rows, err := db.Query(ctx, `
		SELECT schedule, due_at, job_id
		FROM start_due_runs(coalesce($1, now()))`, when)
	if err != nil {
		return nil, fmt.Errorf("start due runs: %w", err)
	}
	runs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Run])
	if err != nil {
		return nil, fmt.Errorf("start due runs: %w", err)
	}
	return runs, nil
}

// Scheduler calls Tick again and again. Run one in every copy of your service.
type Scheduler struct {
	Pool *pgxpool.Pool
	Poll time.Duration
	At   time.Time // for trying things out: the time to pass to Tick
}

// Run works until ctx ends.
func (s *Scheduler) Run(ctx context.Context) {
	tick := time.NewTicker(s.Poll)
	defer tick.Stop()
	for {
		runs, err := Tick(ctx, s.Pool, s.At)
		if err != nil && ctx.Err() == nil {
			slog.Error("tick failed", "error", err)
		}
		for _, run := range runs {
			log := slog.With("schedule", run.Schedule, "due", run.DueAt.UTC().Format(time.DateTime))
			if run.JobID == nil {
				log.Warn("missed")
			} else {
				log.Info("started", "job", *run.JobID)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// Work does one run. It works like a queue.Handler. Take the date from
// run.DueAt and never from the clock, because the run may be days late.
type Work func(ctx context.Context, run Run) (queue.Commit, error)

// Handler turns Work into a handler for the queue. The run is marked as
// finished in the transaction of its result.
func Handler(work Work) queue.Handler {
	return func(ctx context.Context, job queue.Job) (queue.Commit, error) {
		var run Run
		if err := json.Unmarshal(job.Payload, &run); err != nil {
			return nil, fmt.Errorf("read run: %w", err)
		}
		run.JobID = &job.ID
		commit, err := work(ctx, run)
		if err != nil {
			return nil, err
		}
		return func(ctx context.Context, tx pgx.Tx) error {
			if commit != nil {
				if err := commit(ctx, tx); err != nil {
					return err
				}
			}
			_, err := tx.Exec(ctx, `
				UPDATE schedule_runs SET finished_at = now()
				WHERE schedule = $1 AND due_at = $2`, run.Schedule, run.DueAt)
			return err
		}, nil
	}
}
