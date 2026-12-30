package patterns

import (
	"context"
	"sync"
	"time"
)

// Ask shows the order to one courier and reports whether they accept.
// It must return soon after ctx is done.
type Ask func(ctx context.Context, courier string) bool

// Offer asks all couriers at once and returns the first who accepts.
// It returns false if nobody does within 30 seconds. When it returns, every
// goroutine it started has ended.
func Offer(ctx context.Context, couriers []string, ask Ask) (string, bool) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	accepted := make(chan string, len(couriers))
	var asking sync.WaitGroup
	for _, name := range couriers {
		asking.Go(func() {
			if ask(ctx, name) {
				accepted <- name
				cancel() // the others can stop
			}
		})
	}
	asking.Wait()
	close(accepted)
	name, ok := <-accepted
	return name, ok
}
