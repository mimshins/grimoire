//go:build integration

package shifts

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"example.com/libs/database/testdb"
	_ "github.com/jackc/pgx/v5/stdlib"
)

var start = time.Date(2026, 11, 12, 17, 0, 0, 0, time.UTC)

// newStore allows a single connection, so that a store which forgets to give
// one back hangs on its next call.
func newStore(t *testing.T) (*Store, context.Context) {
	t.Helper()
	db, err := sql.Open("pgx", testdb.New(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	db.SetMaxOpenConns(1)
	_, err = db.ExecContext(t.Context(),
		"INSERT INTO shifts (courier_id, started_at) VALUES (211, $1), (212, $1)", start)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	t.Cleanup(cancel)
	return NewStore(db), ctx
}

func names(t *testing.T, s *Store, ctx context.Context) []string {
	t.Helper()
	open, err := s.OnDuty(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, shift := range open {
		names = append(names, shift.Courier)
	}
	return names
}

func TestEndAndFind(t *testing.T) {
	s, ctx := newStore(t)
	end := start.Add(4 * time.Hour)
	if shift, err := s.Find(ctx, 1); err != nil || !shift.EndedAt.IsZero() {
		t.Errorf("before: %+v, %v", shift, err)
	}
	if err := s.End(ctx, 1, end); err != nil {
		t.Fatal(err)
	}
	if shift, err := s.Find(ctx, 1); err != nil || !shift.EndedAt.Equal(end) {
		t.Errorf("after: %+v, %v", shift, err)
	}
	if err := s.End(ctx, 1, end); !errors.Is(err, ErrNotFound) {
		t.Errorf("second End = %v, want ErrNotFound", err)
	}
	if _, err := s.Find(ctx, 99); !errors.Is(err, ErrNotFound) {
		t.Errorf("Find(99) = %v, want ErrNotFound", err)
	}
}

func TestTakeOver(t *testing.T) {
	s, ctx := newStore(t)
	// Wim (212) is on duty already, so he can't take Daan's shift as well.
	if err := s.TakeOver(ctx, 1, 212, start); err == nil {
		t.Error("Wim is on duty twice")
	}
	if got := names(t, s, ctx); len(got) != 2 || got[0] != "Daan" {
		t.Errorf("after a failed take-over: %v", got)
	}
	if err := s.TakeOver(ctx, 1, 213, start.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if got := names(t, s, ctx); len(got) != 2 || got[1] != "Femi" {
		t.Errorf("after the take-over: %v", got)
	}
	if err := s.End(ctx, 2, start.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := s.TakeOver(ctx, 1, 212, start.Add(2*time.Hour)); !errors.Is(err, ErrNotFound) {
		t.Errorf("take over an ended shift: %v, want ErrNotFound", err)
	}
	if got := names(t, s, ctx); len(got) != 1 || got[0] != "Femi" {
		t.Errorf("after trying an ended shift: %v", got)
	}
}
