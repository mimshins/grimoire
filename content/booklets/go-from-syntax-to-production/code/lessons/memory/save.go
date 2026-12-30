package memory

import (
	"context"
	"fmt"
)

// Store keeps positions somewhere slower than memory.
type Store interface {
	Write(ctx context.Context, last map[int]Position) error
}

// Save writes the last positions to s.
func (t *Tracker) Save(ctx context.Context, s Store) error {
	if err := s.Write(ctx, t.Snapshot()); err != nil {
		return fmt.Errorf("saving positions: %w", err)
	}
	return nil
}
