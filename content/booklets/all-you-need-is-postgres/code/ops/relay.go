// Package ops bridges two instances of the platform (chapter 21).
package ops

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"time"

	"delivery/flow"
	"delivery/pg"
	"delivery/queue"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// OpenQueue returns a pool for QUEUE_DATABASE_URL.
func OpenQueue(ctx context.Context) (*pgxpool.Pool, error) {
	url := os.Getenv("QUEUE_DATABASE_URL")
	if url == "" {
		return nil, errors.New("set QUEUE_DATABASE_URL to the queue instance")
	}
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, fmt.Errorf("configure queue pool: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("reach queue: %w", err)
	}
	return pool, nil
}

// Relay moves jobs of some kinds from the table jobs of one instance to the
// table jobs of another. After a crash it can send a job twice, but it never
// loses one. The job's key goes into the payload, so that Once knows a repeat.
type Relay struct {
	From, To *pgxpool.Pool
	Kinds    []string
	Batch    int
	Poll     time.Duration
}

// Run moves jobs until ctx ends. Run one relay for each kind, not several.
func (r *Relay) Run(ctx context.Context) {
	for ctx.Err() == nil {
		n, err := r.move(ctx)
		if err != nil && ctx.Err() == nil {
			slog.Error("relay failed", "error", err)
		}
		if n > 0 {
			slog.Info("moved", "jobs", n)
		}
		if err == nil && n == r.Batch {
			continue
		}
		select {
		case <-ctx.Done():
		case <-time.After(r.Poll):
		}
	}
}

// move sends first and deletes second. No transaction is open in between, so a
// queue instance that hangs holds nothing up on the main one. A batch that has
// begun is finished even if ctx ends, or a polite stop would leave it on both.
func (r *Relay) move(ctx context.Context) (int, error) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	ids, err := r.send(ctx)
	if err != nil || len(ids) == 0 {
		return 0, err
	}
	_, err = r.From.Exec(ctx, `DELETE FROM jobs WHERE id = ANY ($1)`, ids)
	if err != nil {
		return 0, fmt.Errorf("delete %d sent jobs: %w", len(ids), err)
	}
	return len(ids), nil
}

func (r *Relay) send(ctx context.Context) ([]int64, error) {
	rows, err := r.From.Query(ctx, `
		SELECT id, kind, (payload || jsonb_build_object('key', key))::text,
		       priority, run_at, max_attempts, created_at
		FROM jobs
		WHERE kind = ANY ($1)
		ORDER BY priority DESC, run_at
		LIMIT $2`, r.Kinds, r.Batch)
	if err != nil {
		return nil, fmt.Errorf("read jobs: %w", err)
	}
	var ids []int64
	jobs, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) ([]any, error) {
		var id int64
		var kind, payload string
		var priority, maxAttempts int16
		var runAt, createdAt time.Time
		err := row.Scan(&id, &kind, &payload, &priority, &runAt, &maxAttempts, &createdAt)
		ids = append(ids, id)
		return []any{kind, payload, priority, runAt, maxAttempts, createdAt}, err
	})
	if err != nil {
		return nil, fmt.Errorf("read jobs: %w", err)
	}
	if len(jobs) == 0 {
		return nil, nil
	}
	_, err = r.To.CopyFrom(ctx, pgx.Identifier{"jobs"},
		[]string{"kind", "payload", "priority", "run_at", "max_attempts", "created_at"},
		pgx.CopyFromRows(jobs))
	if err != nil {
		return nil, fmt.Errorf("send %d jobs: %w", len(jobs), err)
	}
	return ids, nil
}

// Once writes the result of a relayed job on the main instance. If an earlier
// run of the same job has done so already, it changes nothing.
func Once(ctx context.Context, main *pgxpool.Pool, job queue.Job, write func(pgx.Tx) error) error {
	var p struct {
		Key string `json:"key"`
	}
	if err := json.Unmarshal(job.Payload, &p); err != nil {
		return fmt.Errorf("read the key: %w", err)
	}
	if p.Key == "" {
		return errors.New("ops: job without a key")
	}
	return pg.InTx(ctx, main, pgx.TxOptions{}, func(tx pgx.Tx) error {
		ran := false
		_, err := flow.Once(ctx, tx, "job "+p.Key, job.Payload, func() (bool, error) {
			ran = true
			return true, write(tx)
		})
		if err == nil && !ran {
			slog.Info("already done", "job", job.ID)
		}
		return err
	})
}
