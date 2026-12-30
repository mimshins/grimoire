package patterns

import (
	"context"
	"time"
)

// Every calls f now and then every d, until ctx is done. It never runs f twice
// at once, and it returns after the last call of f has.
func Every(ctx context.Context, d time.Duration, f func(context.Context)) {
	tick := time.Tick(d)
	for {
		f(ctx)
		select {
		case <-tick:
		case <-ctx.Done():
			return
		}
	}
}
