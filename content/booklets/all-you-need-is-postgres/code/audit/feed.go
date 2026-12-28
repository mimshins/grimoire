package audit

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrSlotLost means that the slot is gone or was invalidated. The reader needs a
// new slot and a new copy of the tables.
var ErrSlotLost = errors.New("audit: slot can't be read anymore")

// Change is one line of wal2json, with the position it was read from.
type Change struct {
	LSN  string          `json:"lsn"`
	Data json.RawMessage `json:"data"`
}

// Feed reads the changes of some tables from a logical slot. The slot must
// exist: creating one is a promise to read it, so a person should do that.
//
// Handle sees whole transactions, and may see them again after a crash. Run one
// Feed per slot.
type Feed struct {
	Pool   *pgxpool.Pool
	Slot   string
	Tables string // "delivery.menu_items,delivery.audit_log"
	Hide   string // prefixes of messages to leave out: "actor"
	Batch  int
	Poll   time.Duration
	Handle func(ctx context.Context, changes []Change) error
}

// Run reads until ctx ends, and then returns nil. The slot stays where it is
// until a batch has succeeded. The only error it returns is ErrSlotLost.
func (f *Feed) Run(ctx context.Context) error {
	for ctx.Err() == nil {
		n, err := f.next(ctx)
		if errors.Is(err, ErrSlotLost) {
			return err
		}
		if err != nil && ctx.Err() == nil {
			slog.Error("feed stopped at a batch", "slot", f.Slot, "error", err)
		}
		if err == nil && n > 0 {
			continue
		}
		select {
		case <-ctx.Done():
		case <-time.After(f.Poll):
		}
	}
	return nil
}

func (f *Feed) next(ctx context.Context) (int, error) {
	// Read the end of the log first. If nothing before it is ours, the slot can
	// move there, and Postgres can recycle what other tables wrote.
	var upto string
	err := f.Pool.QueryRow(ctx, "SELECT pg_current_wal_flush_lsn()::text").Scan(&upto)
	if err != nil {
		return 0, fmt.Errorf("find end of log: %w", err)
	}

	rows, err := f.Pool.Query(ctx, `
		SELECT lsn::text, data::json
		FROM pg_logical_slot_peek_changes($1, $2::text::pg_lsn, $3,
			'format-version', '2', 'include-types', 'false',
			'include-empty-transaction', 'false',
			'partition-root', 'true', 'add-tables', $4,
			'filter-msg-prefixes', $5)`,
		f.Slot, upto, f.Batch, f.Tables, f.Hide)
	if err != nil {
		return 0, fmt.Errorf("read slot %s: %w", f.Slot, err)
	}
	changes, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Change])
	if isSlotLost(err) {
		return 0, fmt.Errorf("%w: %s: %w", ErrSlotLost, f.Slot, err)
	}
	if err != nil {
		return 0, fmt.Errorf("read slot %s: %w", f.Slot, err)
	}

	if len(changes) > 0 {
		if err := f.Handle(ctx, changes); err != nil {
			return 0, err
		}
		upto = changes[len(changes)-1].LSN // the end of the last transaction
	}
	_, err = f.Pool.Exec(ctx,
		"SELECT pg_replication_slot_advance($1, $2::text::pg_lsn)", f.Slot, upto)
	if err != nil {
		return 0, fmt.Errorf("advance slot %s: %w", f.Slot, err)
	}
	return len(changes), nil
}

func isSlotLost(err error) bool {
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) {
		return false
	}
	// undefined_object: dropped. object_not_in_prerequisite_state: invalidated.
	return pgErr.Code == "42704" || pgErr.Code == "55000"
}
