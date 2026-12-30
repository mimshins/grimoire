// Package shiftstest is the contract every shifts.Repository keeps.
package shiftstest

import (
	"errors"
	"testing"
	"time"

	"example.com/dispatch/internal/shifts"
	"github.com/google/go-cmp/cmp"
)

// Run tests the repositories that newRepository makes. Each call must return
// an empty repository that knows exactly the given couriers.
func Run(t *testing.T, newRepository func(*testing.T, ...shifts.Courier) shifts.Repository) {
	wim := shifts.Courier{ID: 212, Name: "Wim Dekker", Zone: "centre"}
	other := shifts.Courier{ID: 213, Name: "Noor Tan", Zone: "east"}
	at := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)

	t.Run("a courier is on duty from start to end", func(t *testing.T) {
		repo, ctx := newRepository(t, wim, other), t.Context()
		second, err := repo.Start(ctx, other.ID, at)
		if err != nil {
			t.Fatal(err)
		}
		first, err := repo.Start(ctx, wim.ID, at)
		if err != nil {
			t.Fatal(err)
		}
		want := []shifts.Shift{
			{ID: first.ID, Courier: wim, StartedAt: at},
			{ID: second.ID, Courier: other, StartedAt: at},
		}
		open, err := repo.OnDuty(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if diff := cmp.Diff(want, open); diff != "" {
			t.Errorf("OnDuty (-want +got):\n%s", diff)
		}

		ended, err := repo.End(ctx, first.ID, wim.ID, at.Add(time.Hour))
		if err != nil || !ended.EndedAt.Equal(at.Add(time.Hour)) || ended.Courier != wim {
			t.Fatalf("End = %+v, %v", ended, err)
		}
		if on, err := repo.IsOnDuty(ctx, wim.ID); err != nil || on {
			t.Errorf("IsOnDuty after End = %v, %v", on, err)
		}
		if on, err := repo.IsOnDuty(ctx, other.ID); err != nil || !on {
			t.Errorf("IsOnDuty of the other = %v, %v", on, err)
		}
		if _, err := repo.Start(ctx, wim.ID, at.Add(2*time.Hour)); err != nil {
			t.Errorf("Start after End = %v", err)
		}
	})

	t.Run("errors", func(t *testing.T) {
		repo, ctx := newRepository(t, wim), t.Context()
		shift, err := repo.Start(ctx, wim.ID, at)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := repo.Start(ctx, wim.ID, at); !errors.Is(err, shifts.ErrOnDuty) {
			t.Errorf("second Start = %v", err)
		}
		if _, err := repo.Start(ctx, 999, at); !errors.Is(err, shifts.ErrUnknownCourier) {
			t.Errorf("Start of a stranger = %v", err)
		}
		if _, err := repo.End(ctx, shift.ID, other.ID, at); !errors.Is(err, shifts.ErrNotFound) {
			t.Errorf("End of another's shift = %v", err)
		}
		if on, err := repo.IsOnDuty(ctx, wim.ID); err != nil || !on {
			t.Errorf("another's End took Wim off duty: %v, %v", on, err)
		}
		// Zero means any courier's shift.
		if _, err := repo.End(ctx, shift.ID, 0, at); err != nil {
			t.Fatal(err)
		}
		if _, err := repo.End(ctx, shift.ID, 0, at); !errors.Is(err, shifts.ErrNotFound) {
			t.Errorf("second End = %v", err)
		}
	})
}
