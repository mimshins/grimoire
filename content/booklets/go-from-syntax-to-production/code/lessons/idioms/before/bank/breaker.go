package bank

import (
	"errors"
	"sync"
	"time"
)

// ErrOpen means that the call wasn't made, because too many before it failed.
var ErrOpen = errors.New("breaker is open")

// Breaker stops calling a service that keeps failing.
type Breaker struct {
	limit int           // failures in a row that open it
	rest  time.Duration // how long it stays open

	mu     sync.Mutex
	failed int
	until  time.Time
	asking bool // a trial call is under way
}

// NewBreaker returns a closed Breaker.
func NewBreaker(limit int, rest time.Duration) *Breaker {
	return &Breaker{limit: limit, rest: rest}
}

// Do calls f, or returns ErrOpen.
func (b *Breaker) Do(f func() error) error {
	if !b.admit() {
		return ErrOpen
	}
	err := f()
	b.record(err)
	return err
}

func (b *Breaker) admit() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.failed < b.limit {
		return true
	}
	if b.asking || time.Now().Before(b.until) {
		return false
	}
	b.asking = true
	return true
}

func (b *Breaker) record(err error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.asking = false
	if err == nil {
		b.failed = 0
		return
	}
	b.failed++
	if b.failed >= b.limit {
		b.until = time.Now().Add(b.rest)
	}
}
