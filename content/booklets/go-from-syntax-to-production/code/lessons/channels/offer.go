package channels

import (
	"sync"
	"time"
)

// Ask shows the order to one courier and reports whether they accept.
// It must return soon after done is closed.
type Ask func(courier string, done <-chan struct{}) bool

// FromReplies returns an Ask that waits for an answer from the courier's app.
// Each channel needs size one, so that the app never waits for us.
func FromReplies(replies map[string]chan bool) Ask {
	return func(courier string, done <-chan struct{}) bool {
		select {
		case yes := <-replies[courier]:
			return yes
		case <-done:
			return false
		}
	}
}

// Offer asks all couriers at once and returns the first who accepts.
// It returns false if nobody does within wait. When it returns, every
// goroutine it started has finished with ask.
func Offer(couriers []string, wait time.Duration, ask Ask) (string, bool) {
	done := make(chan struct{})
	accepted := make(chan string)

	var asking sync.WaitGroup
	for _, name := range couriers {
		asking.Go(func() {
			if ask(name, done) {
				accepted <- name
			}
		})
	}
	go func() {
		asking.Wait()
		close(accepted)
	}()
	defer func() {
		close(done)
		for range accepted { // too late
		}
	}()

	select {
	case name, ok := <-accepted:
		return name, ok
	case <-time.After(wait):
		return "", false
	}
}
