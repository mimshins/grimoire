// Package flow runs workflows that survive a crash. It writes the result of every
// step to the table workflow_steps, and it starts a stopped run from the top with
// those results in hand (chapter 12).
package flow

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrChanged means that the code no longer matches the steps that a run has
// already taken.
var ErrChanged = errors.New("flow: the code has changed under an open run")

// Flow is one kind of workflow. Raise Version with every change to the names or
// the order of the steps, and keep the old order for runs with a lower Version.
type Flow struct {
	Kind    string
	Version int
	Run     func(ctx context.Context, r *Run) error
}

// Start creates a run and its first wake-up. It does nothing when the id exists.
func (f Flow) Start(ctx context.Context, tx pgx.Tx, id string, input any) error {
	raw, err := json.Marshal(input)
	if err != nil {
		return fmt.Errorf("start %s: %w", id, err)
	}
	tag, err := tx.Exec(ctx, `
		INSERT INTO workflows (id, kind, version, input) VALUES ($1, $2, $3, $4)
		ON CONFLICT (id) DO NOTHING`, id, f.Kind, f.Version, json.RawMessage(raw))
	if err != nil {
		return fmt.Errorf("start %s: %w", id, err)
	}
	if tag.RowsAffected() == 0 {
		return nil
	}
	return wake(ctx, tx, jobKind(f.Kind, f.Version), id, nil)
}

type payload struct {
	WorkflowID string `json:"workflow_id"`
}

// jobKind names the version, so that a worker claims only runs that it knows.
func jobKind(kind string, version int) string {
	return fmt.Sprintf("%s:%d", kind, version)
}

// wake queues the next pass of a run, now or at the given time. The queue waits
// an hour at most between attempts, so a thousand of them last about a month.
func wake(ctx context.Context, tx pgx.Tx, job, id string, at *time.Time) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO jobs (kind, payload, run_at, max_attempts)
		VALUES ($1, $2, coalesce($3, now()), 1000)`, job, payload{id}, at)
	if err != nil {
		return fmt.Errorf("wake %s: %w", id, err)
	}
	return nil
}

// Run is one pass through a workflow, from its first line.
type Run struct {
	ID      string
	Version int

	pool     *pgxpool.Pool
	input    json.RawMessage
	loadedAt time.Time // by the database's clock, like every wake-up
	log      []entry
	next     int
	undos    []undo
	noReturn bool // a refusal is an error like any other
}

type entry struct {
	Name    string
	Output  json.RawMessage
	Refusal *string
}

type undo struct {
	name string
	do   func(ctx context.Context, key string) error
}

// Input decodes what the run was started with.
func (r *Run) Input(into any) error {
	return json.Unmarshal(r.input, into)
}

// Refusal is an answer of no: trying again will not help. Any other error of a
// step means that we do not know, and the step runs again.
type Refusal struct{ Reason string }

func (e *Refusal) Error() string { return e.Reason }

// Refuse makes a step end with a Refusal, which goes into the log like a result.
func Refuse(reason string) error {
	clean := strings.ReplaceAll(strings.ToValidUTF8(reason, "?"), "\x00", "")
	return &Refusal{clean}
}

// Step runs do and writes its result to the log, or returns the result that is
// already there. do can run more than once, so pass its key to the other side.
func Step[T any](ctx context.Context, r *Run, name string,
	do func(ctx context.Context, key string) (T, error)) (T, error) {
	var out T
	if found, err := r.replay(name, &out); found || err != nil {
		return out, err
	}
	out, err := do(ctx, r.ID+"/"+name)
	return out, r.record(ctx, name, out, err)
}

// StepTx is a Step that writes to this database. Its writes and its result commit
// together, so they count once.
func StepTx[T any](ctx context.Context, r *Run, name string,
	do func(ctx context.Context, tx pgx.Tx) (T, error)) (T, error) {
	var out T
	if found, err := r.replay(name, &out); found || err != nil {
		return out, err
	}
	err := pg.InTx(ctx, r.pool, pgx.TxOptions{}, func(tx pgx.Tx) (err error) {
		if out, err = do(ctx, tx); err != nil {
			return err
		}
		return r.write(ctx, tx, name, out, nil)
	})
	if err != nil {
		return out, r.record(ctx, name, out, err)
	}
	r.advance(name)
	return out, nil
}

// Sleep stops the run for d, counted from the first time it gets here. The run
// holds no worker while it sleeps.
func Sleep(ctx context.Context, r *Run, name string, d time.Duration) error {
	var until time.Time
	found, err := r.replay(name, &until)
	if err != nil {
		return err
	}
	if !found {
		err := r.pool.QueryRow(ctx, `
			INSERT INTO workflow_steps (workflow_id, position, name, output)
			VALUES ($1, $2, $3, to_jsonb(now() + $4::interval))
			RETURNING now() + $4::interval`, r.ID, r.next, name, d).Scan(&until)
		if err != nil {
			return fmt.Errorf("sleep %s: %w", name, err)
		}
	}
	if until.After(r.loadedAt) {
		return &asleep{until}
	}
	return nil
}

type asleep struct{ until time.Time }

func (a *asleep) Error() string { return "asleep until " + a.until.Format(time.RFC3339) }

// Undo registers how to take back the step before it. If the flow returns a
// Refusal, the engine runs what was registered, newest first, as steps.
func (r *Run) Undo(name string, do func(ctx context.Context, key string) error) {
	r.undos = append(r.undos, undo{name, do})
}

// NoWayBack marks the point after which nothing is undone. A Refusal from a later
// step is not logged, and the step runs again.
func (r *Run) NoWayBack() { r.noReturn = true }

func (r *Run) replay(name string, into any) (found bool, err error) {
	if r.next == len(r.log) {
		if slices.ContainsFunc(r.log, func(e entry) bool { return e.Name == name }) {
			return false, fmt.Errorf("%w: %q comes twice", ErrChanged, name)
		}
		return false, nil
	}
	e := r.log[r.next]
	if e.Name != name {
		return false, fmt.Errorf("%w: step %d is %q in the log and %q in the code",
			ErrChanged, r.next, e.Name, name)
	}
	r.next++
	if e.Refusal != nil {
		return true, Refuse(*e.Refusal)
	}
	if err := json.Unmarshal(e.Output, into); err != nil {
		return true, fmt.Errorf("read the result of %s: %w", name, err)
	}
	return true, nil
}

// record logs a result or a refusal. Any other error leaves no trace, because the
// step has to run again.
func (r *Run) record(ctx context.Context, name string, out any, err error) error {
	var refused *Refusal
	if err != nil && (r.noReturn || !errors.As(err, &refused)) {
		return fmt.Errorf("%s: %w", name, err)
	}
	if err := r.write(ctx, r.pool, name, out, refused); err != nil {
		return err
	}
	r.advance(name)
	return err
}

func (r *Run) advance(name string) {
	r.log = append(r.log, entry{Name: name})
	r.next++
}

type execer interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}

// write fails when another worker has logged this position first. That worker's
// result stands, and this pass is over.
func (r *Run) write(ctx context.Context, db execer, name string, out any, refused *Refusal) error {
	var output json.RawMessage
	var reason *string
	if refused != nil {
		reason = &refused.Reason
	} else {
		var err error
		if output, err = json.Marshal(out); err != nil {
			return fmt.Errorf("log %s: %w", name, err)
		}
	}
	_, err := db.Exec(ctx, `
		INSERT INTO workflow_steps (workflow_id, position, name, output, refusal)
		VALUES ($1, $2, $3, $4, $5)`, r.ID, r.next, name, output, reason)
	if err != nil {
		return fmt.Errorf("log %s: %w", name, err)
	}
	return nil
}
