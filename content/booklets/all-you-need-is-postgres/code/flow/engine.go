package flow

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"delivery/queue"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Handlers returns the queue handlers that move runs of these flows forward, one
// for each version up to the current one. Runs of a newer version stay in the
// queue for a newer worker.
func Handlers(pool *pgxpool.Pool, flows ...Flow) map[string]queue.Handler {
	handlers := make(map[string]queue.Handler)
	for _, f := range flows {
		for v := range f.Version {
			handlers[jobKind(f.Kind, v+1)] = func(ctx context.Context, job queue.Job) (queue.Commit, error) {
				var p payload
				if err := json.Unmarshal(job.Payload, &p); err != nil {
					return nil, err
				}
				return advance(ctx, pool, f, p.WorkflowID)
			}
		}
	}
	return handlers
}

// advance runs a workflow until it ends, falls asleep, or fails. What it returns
// commits together with the end of the job that woke the workflow.
func advance(ctx context.Context, pool *pgxpool.Pool, f Flow, id string) (queue.Commit, error) {
	r := &Run{ID: id, pool: pool}
	status, err := r.load(ctx)
	if err != nil {
		return nil, err
	}
	if status != "running" {
		return nil, nil
	}

	status, reason := "done", (*string)(nil)
	err = f.Run(ctx, r)
	var refused *Refusal
	if !r.noReturn && errors.As(err, &refused) {
		status, reason = "undone", &refused.Reason
		err = r.undo(ctx)
	}
	var nap *asleep
	if errors.As(err, &nap) {
		return func(ctx context.Context, tx pgx.Tx) error {
			return wake(ctx, tx, jobKind(f.Kind, r.Version), id, &nap.until)
		}, nil
	}
	if err == nil && r.next < len(r.log) {
		err = fmt.Errorf("%w: the log goes on with %q", ErrChanged, r.log[r.next].Name)
	}
	if err != nil {
		return nil, fmt.Errorf("run %s: %w", id, err)
	}
	return func(ctx context.Context, tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `
			UPDATE workflows SET status = $2, error = $3, finished_at = now()
			WHERE id = $1`, id, status, reason)
		return err
	}, nil
}

func (r *Run) load(ctx context.Context) (status string, err error) {
	err = r.pool.QueryRow(ctx, `
		SELECT version, input, status, now() FROM workflows WHERE id = $1`,
		r.ID).Scan(&r.Version, &r.input, &status, &r.loadedAt)
	if err != nil {
		return "", fmt.Errorf("load run %s: %w", r.ID, err)
	}
	rows, err := r.pool.Query(ctx, `
		SELECT name, output, refusal FROM workflow_steps
		WHERE workflow_id = $1 ORDER BY position`, r.ID)
	if err != nil {
		return "", fmt.Errorf("load the log of %s: %w", r.ID, err)
	}
	r.log, err = pgx.CollectRows(rows, pgx.RowToStructByPos[entry])
	if err != nil {
		return "", fmt.Errorf("load the log of %s: %w", r.ID, err)
	}
	return status, nil
}

// undo takes back what the run has done. There is no way back from here either, so
// a compensation that is refused runs again until somebody has fixed the cause.
func (r *Run) undo(ctx context.Context) error {
	r.noReturn = true
	for _, u := range slices.Backward(r.undos) {
		_, err := Step(ctx, r, u.name, func(ctx context.Context, key string) (bool, error) {
			return true, u.do(ctx, key)
		})
		if err != nil {
			return fmt.Errorf("take back: %w", err)
		}
	}
	return nil
}
