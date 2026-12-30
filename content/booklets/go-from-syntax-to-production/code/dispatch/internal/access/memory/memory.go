// Package memory keeps PINs and sessions in memory, for tests.
package memory

import (
	"context"
	"maps"
	"sync"
	"time"

	"example.com/dispatch/internal/access"
)

type attempts struct {
	n     int
	since time.Time
}

type session struct {
	courierID int64
	expires   time.Time
}

// Repository implements [access.Repository]. It is safe for concurrent use.
type Repository struct {
	mu       sync.Mutex
	pins     map[int64]string
	attempts map[int64]attempts
	sessions map[access.TokenHash]session
}

// New returns a repository with the PIN hashes of some couriers.
func New(pinHashes map[int64]string) *Repository {
	return &Repository{
		pins:     maps.Clone(pinHashes),
		attempts: map[int64]attempts{},
		sessions: map[access.TokenHash]session{},
	}
}

// PINHash implements [access.Repository].
func (r *Repository) PINHash(_ context.Context, courierID int64) (string, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	hash, ok := r.pins[courierID]
	if !ok {
		return "", access.ErrNotFound
	}
	return hash, nil
}

// Attempt implements [access.Repository].
func (r *Repository) Attempt(
	_ context.Context, courierID int64, now time.Time, window time.Duration,
) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	a := r.attempts[courierID]
	if a.n == 0 || !now.Before(a.since.Add(window)) {
		a = attempts{since: now}
	}
	a.n++
	r.attempts[courierID] = a
	return a.n, nil
}

// ResetAttempts implements [access.Repository].
func (r *Repository) ResetAttempts(_ context.Context, courierID int64) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.attempts, courierID)
	return nil
}

// SaveSession implements [access.Repository].
func (r *Repository) SaveSession(
	_ context.Context, token access.TokenHash, courierID int64, now, expires time.Time,
) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	maps.DeleteFunc(r.sessions, func(_ access.TokenHash, s session) bool {
		return s.courierID == courierID && !s.expires.After(now)
	})
	r.sessions[token] = session{courierID, expires}
	return nil
}

// Session implements [access.Repository].
func (r *Repository) Session(
	_ context.Context, token access.TokenHash, now time.Time,
) (int64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	s, ok := r.sessions[token]
	if !ok || !s.expires.After(now) {
		return 0, access.ErrNotFound
	}
	return s.courierID, nil
}

// DeleteSession implements [access.Repository].
func (r *Repository) DeleteSession(_ context.Context, token access.TokenHash) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.sessions, token)
	return nil
}
