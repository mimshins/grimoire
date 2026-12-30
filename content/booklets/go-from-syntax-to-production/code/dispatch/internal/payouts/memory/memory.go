// Package memory keeps payouts in memory, for tests.
package memory

import (
	"cmp"
	"context"
	"slices"
	"sync"
	"time"

	"example.com/dispatch/internal/payouts"
)

// Repository implements [payouts.Repository]. It is safe for concurrent use.
type Repository struct {
	mu    sync.Mutex
	weeks map[payouts.Week][]payouts.Payout
}

// New returns an empty repository.
func New() *Repository { return &Repository{weeks: map[payouts.Week][]payouts.Payout{}} }

// Save implements [payouts.Repository].
func (r *Repository) Save(
	_ context.Context, week payouts.Week, batch []payouts.Payout, _ time.Time,
) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var created int
	for _, p := range batch {
		paid := r.weeks[week]
		i, found := slices.BinarySearchFunc(paid, p.CourierID,
			func(p payouts.Payout, id int64) int { return cmp.Compare(p.CourierID, id) })
		if found {
			continue
		}
		p.Lines = nil
		r.weeks[week] = slices.Insert(paid, i, p)
		created++
	}
	return created, nil
}

// List implements [payouts.Repository].
func (r *Repository) List(_ context.Context, week payouts.Week) ([]payouts.Payout, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.weeks[week]), nil
}
