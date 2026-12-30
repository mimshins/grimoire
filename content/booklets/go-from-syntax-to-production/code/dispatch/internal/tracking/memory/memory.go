// Package memory keeps positions in memory, for tests.
package memory

import (
	"context"
	"slices"
	"sync"
	"time"

	"example.com/dispatch/internal/geo"
	"example.com/dispatch/internal/tracking"
)

type record struct {
	courierID int64
	tracking.Position
}

// Repository implements [tracking.Repository]. It is safe for concurrent use.
type Repository struct {
	mu        sync.Mutex
	positions []record
}

// New returns an empty repository.
func New() *Repository { return &Repository{} }

// Add implements [tracking.Repository].
func (r *Repository) Add(_ context.Context, courierID int64, at geo.Point, now time.Time) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	id := int64(len(r.positions) + 1)
	r.positions = append(r.positions, record{courierID, tracking.Position{ID: id, At: now, Point: at}})
	return nil
}

// Latest implements [tracking.Repository].
func (r *Repository) Latest(
	_ context.Context, couriers []int64, since time.Time,
) (map[int64]geo.Point, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	latest := map[int64]geo.Point{}
	for _, p := range r.positions {
		if !p.At.Before(since) && slices.Contains(couriers, p.courierID) {
			latest[p.courierID] = p.Point
		}
	}
	return latest, nil
}

// Between implements [tracking.Repository].
func (r *Repository) Between(
	_ context.Context, courierID, afterID int64, from, to time.Time,
) ([]tracking.Position, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var found []tracking.Position
	for _, p := range r.positions[min(max(afterID, 0), int64(len(r.positions))):] {
		if p.courierID == courierID && !p.At.Before(from) && (to.IsZero() || !p.At.After(to)) {
			found = append(found, p.Position)
		}
	}
	return found, nil
}
