//go:build broken

package memory

import "context"

// SaveSlowly keeps every courier waiting for the database.
func (t *Tracker) SaveSlowly(ctx context.Context, s Store) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	return s.Write(ctx, t.last)
}
