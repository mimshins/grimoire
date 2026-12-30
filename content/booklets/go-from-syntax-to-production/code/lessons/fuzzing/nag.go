package fuzzing

import (
	"context"
	"time"
)

// Nag calls page at once and then every pause, until ctx ends or answered is
// closed.
func Nag(ctx context.Context, pause time.Duration, answered <-chan struct{}, page func()) {
	ticker := time.NewTicker(pause)
	defer ticker.Stop()
	for {
		page()
		select {
		case <-ctx.Done():
			return
		case <-answered:
			return
		case <-ticker.C:
		}
	}
}
