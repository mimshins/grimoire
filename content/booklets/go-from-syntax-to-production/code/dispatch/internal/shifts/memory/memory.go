// Package memory keeps shifts in memory, for tests.
package memory

import (
	"cmp"
	"context"
	"slices"
	"sync"
	"time"

	"example.com/dispatch/internal/shifts"
)

// Repository implements [shifts.Repository]. It is safe for concurrent use.
type Repository struct {
	mu       sync.Mutex
	couriers map[int64]shifts.Courier
	shifts   []shifts.Shift // the shift with ID n is at n-1
}

// New returns a repository that knows the given couriers.
func New(couriers ...shifts.Courier) *Repository {
	r := &Repository{couriers: map[int64]shifts.Courier{}}
	for _, c := range couriers {
		r.couriers[c.ID] = c
	}
	return r
}

// Start implements [shifts.Repository].
func (r *Repository) Start(_ context.Context, courierID int64, at time.Time) (shifts.Shift, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	courier, ok := r.couriers[courierID]
	if !ok {
		return shifts.Shift{}, shifts.ErrUnknownCourier
	}
	if r.open(courierID) {
		return shifts.Shift{}, shifts.ErrOnDuty
	}
	shift := shifts.Shift{ID: int64(len(r.shifts) + 1), Courier: courier, StartedAt: at}
	r.shifts = append(r.shifts, shift)
	return shift, nil
}

// End implements [shifts.Repository].
func (r *Repository) End(
	_ context.Context, shiftID, courierID int64, at time.Time,
) (shifts.Shift, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if shiftID < 1 || shiftID > int64(len(r.shifts)) || !r.shifts[shiftID-1].EndedAt.IsZero() {
		return shifts.Shift{}, shifts.ErrNotFound
	}
	if courierID != 0 && r.shifts[shiftID-1].Courier.ID != courierID {
		return shifts.Shift{}, shifts.ErrNotFound
	}
	r.shifts[shiftID-1].EndedAt = at
	return r.shifts[shiftID-1], nil
}

// OnDuty implements [shifts.Repository].
func (r *Repository) OnDuty(context.Context) ([]shifts.Shift, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var open []shifts.Shift
	for _, s := range r.shifts {
		if s.EndedAt.IsZero() {
			open = append(open, s)
		}
	}
	slices.SortFunc(open, func(a, b shifts.Shift) int { return cmp.Compare(a.Courier.ID, b.Courier.ID) })
	return open, nil
}

// IsOnDuty implements [shifts.Repository].
func (r *Repository) IsOnDuty(_ context.Context, courierID int64) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.open(courierID), nil
}

func (r *Repository) open(courierID int64) bool {
	return slices.ContainsFunc(r.shifts, func(s shifts.Shift) bool {
		return s.Courier.ID == courierID && s.EndedAt.IsZero()
	})
}
