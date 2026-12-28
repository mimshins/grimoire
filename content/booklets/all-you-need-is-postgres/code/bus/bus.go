// Package bus is an event log in the table events (chapter 8).
package bus

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"delivery/pg"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Publish appends an event. Pass the transaction that makes the event true.
func Publish(ctx context.Context, tx pgx.Tx, topic, key string, payload any) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO events (topic, key, payload)
		VALUES ($1, $2, $3)`, topic, key, payload)
	if err != nil {
		return fmt.Errorf("publish %s: %w", topic, err)
	}
	return nil
}

// Event is one row of the log.
type Event struct {
	ID        int64
	Topic     string
	Key       string
	Payload   json.RawMessage
	CreatedAt time.Time
}

// Consumer reads the log from its own offset, which it keeps under Name. Several
// copies with one Name take turns. No Topics means every topic.
//
// Handle writes its result through tx, which also saves the offset. It can run
// again for the same events, so it must do nothing that a rollback cannot undo.
type Consumer struct {
	Pool   *pgxpool.Pool
	Name   string
	Topics []string
	Batch  int           // 100 when zero
	Poll   time.Duration // a second when zero
	Handle func(ctx context.Context, tx pgx.Tx, events []Event) error
}

// Run reads until ctx ends, and then returns nil. A batch that fails is logged
// and tried again after Poll, and nothing behind it is read before it succeeds.
func (c *Consumer) Run(ctx context.Context) error {
	batch, poll := c.Batch, c.Poll
	if batch <= 0 {
		batch = 100
	}
	if poll <= 0 {
		poll = time.Second
	}
	_, err := c.Pool.Exec(ctx, `
		INSERT INTO consumer_offsets (consumer) VALUES ($1)
		ON CONFLICT DO NOTHING`, c.Name)
	if err != nil {
		return fmt.Errorf("register consumer %s: %w", c.Name, err)
	}
	for ctx.Err() == nil {
		read, err := c.next(ctx, batch)
		if err != nil && ctx.Err() == nil {
			slog.Error("batch failed", "consumer", c.Name, "error", err)
		}
		if err == nil && read == batch {
			continue
		}
		select {
		case <-ctx.Done():
		case <-time.After(poll):
		}
	}
	return nil
}

// next handles one batch and returns how many events it read, of any topic.
func (c *Consumer) next(ctx context.Context, batch int) (read int, err error) {
	// Look before locking: a lock takes a transaction number and a WAL flush,
	// and an idle consumer should cost neither.
	var waiting bool
	err = c.Pool.QueryRow(ctx, `
		SELECT next.id IS NOT NULL
		FROM consumer_offsets AS c
		LEFT JOIN LATERAL (
			SELECT id FROM events
			WHERE (xid, id) > (c.xid, c.id)
			  AND xid < pg_snapshot_xmin(pg_current_snapshot())
			ORDER BY xid, id
			LIMIT 1
		) AS next ON true
		WHERE c.consumer = $1`, c.Name).Scan(&waiting)
	if err != nil {
		return 0, fmt.Errorf("look for events: %w", err)
	}
	if !waiting {
		return 0, nil
	}

	// A stricter level would keep the snapshot from before the wait for the lock.
	opts := pgx.TxOptions{IsoLevel: pgx.ReadCommitted}
	err = pg.InTx(ctx, c.Pool, opts, func(tx pgx.Tx) error {
		var xid uint64
		var id int64
		err := tx.QueryRow(ctx, `
			SELECT xid, id FROM consumer_offsets
			WHERE consumer = $1 FOR UPDATE`, c.Name).Scan(&xid, &id)
		if err != nil {
			return fmt.Errorf("lock offset: %w", err)
		}

		rows, err := tx.Query(ctx, `
			SELECT xid, id, topic, key, payload, created_at
			FROM events
			WHERE (xid, id) > ($1, $2)
			  AND xid < pg_snapshot_xmin(pg_current_snapshot())
			ORDER BY xid, id
			LIMIT $3`, xid, id, batch)
		if err != nil {
			return fmt.Errorf("read events: %w", err)
		}
		read = 0
		var events []Event
		var e Event
		_, err = pgx.ForEachRow(rows, []any{&xid, &e.ID, &e.Topic, &e.Key, &e.Payload, &e.CreatedAt}, func() error {
			read++
			id = e.ID
			if len(c.Topics) == 0 || slices.Contains(c.Topics, e.Topic) {
				events = append(events, e)
			}
			return nil
		})
		if err != nil {
			return fmt.Errorf("read events: %w", err)
		}
		if read == 0 {
			return nil
		}
		if len(events) > 0 {
			if err := c.Handle(ctx, tx, events); err != nil {
				return fmt.Errorf("handle %d events up to %d: %w", len(events), id, err)
			}
		}

		// The offset moves past other topics too, or a quiet topic would make
		// every poll read them again.
		_, err = tx.Exec(ctx, `
			UPDATE consumer_offsets SET xid = $2, id = $3
			WHERE consumer = $1`, c.Name, xid, id)
		return err
	})
	return read, err
}
