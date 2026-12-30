// Package shifts keeps courier shifts with database/sql, the way Dispatch did
// in its first weeks.
package shifts

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// ErrNotFound says that there is no such open shift.
var ErrNotFound = errors.New("shift not found")

// Shift is a stretch of time a courier is on duty. EndedAt is zero while it
// lasts.
type Shift struct {
	ID        int64
	Courier   string
	StartedAt time.Time
	EndedAt   time.Time
}

// Store keeps shifts in Postgres.
type Store struct{ db *sql.DB }

// NewStore returns a store that uses db.
func NewStore(db *sql.DB) *Store { return &Store{db: db} }

// OnDuty lists the open shifts, oldest first.
func (s *Store) OnDuty(ctx context.Context) ([]Shift, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT s.id, c.name, s.started_at
		FROM shifts s JOIN couriers c ON c.id = s.courier_id
		WHERE s.ended_at IS NULL
		ORDER BY s.started_at, s.id`)
	if err != nil {
		return nil, fmt.Errorf("list shifts: %w", err)
	}
	defer rows.Close()

	var open []Shift
	for rows.Next() {
		var shift Shift
		err := rows.Scan(&shift.ID, &shift.Courier, &shift.StartedAt)
		if err != nil {
			return nil, fmt.Errorf("list shifts: %w", err)
		}
		open = append(open, shift)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list shifts: %w", err)
	}
	return open, nil
}

// Find returns one shift.
func (s *Store) Find(ctx context.Context, id int64) (Shift, error) {
	shift := Shift{ID: id}
	var ended sql.Null[time.Time]
	err := s.db.QueryRowContext(ctx, `
		SELECT c.name, s.started_at, s.ended_at
		FROM shifts s JOIN couriers c ON c.id = s.courier_id
		WHERE s.id = $1`, id).Scan(&shift.Courier, &shift.StartedAt, &ended)
	if errors.Is(err, sql.ErrNoRows) {
		return Shift{}, fmt.Errorf("shift %d: %w", id, ErrNotFound)
	}
	if err != nil {
		return Shift{}, fmt.Errorf("find shift %d: %w", id, err)
	}
	shift.EndedAt = ended.V // the zero time if there is none
	return shift, nil
}

// End takes a courier off duty.
func (s *Store) End(ctx context.Context, id int64, at time.Time) error {
	result, err := s.db.ExecContext(ctx,
		"UPDATE shifts SET ended_at = $2 WHERE id = $1 AND ended_at IS NULL", id, at)
	if err != nil {
		return fmt.Errorf("end shift %d: %w", id, err)
	}
	n, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("end shift %d: %w", id, err)
	}
	if n == 0 {
		return fmt.Errorf("open shift %d: %w", id, ErrNotFound)
	}
	return nil
}

// TakeOver ends a shift and starts one for the courier who takes its place.
func (s *Store) TakeOver(
	ctx context.Context, id, courier int64, at time.Time,
) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("take over shift %d: %w", id, err)
	}
	defer func() { _ = tx.Rollback() }() // does nothing after Commit

	result, err := tx.ExecContext(ctx,
		"UPDATE shifts SET ended_at = $2 WHERE id = $1 AND ended_at IS NULL", id, at)
	if err != nil {
		return fmt.Errorf("take over shift %d: end: %w", id, err)
	}
	n, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("take over shift %d: count ended shifts: %w", id, err)
	}
	if n == 0 {
		return fmt.Errorf("open shift %d: %w", id, ErrNotFound)
	}
	_, err = tx.ExecContext(ctx,
		"INSERT INTO shifts (courier_id, started_at) VALUES ($1, $2)", courier, at)
	if err != nil {
		return fmt.Errorf("take over shift %d: start: %w", id, err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("take over shift %d: %w", id, err)
	}
	return nil
}
