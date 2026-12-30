package sequences

import (
	"iter"
	"maps"
	"sync"
	"time"
)

// Board says who is on duty, and since when.
type Board struct {
	mu    sync.Mutex
	since map[string]time.Time
}

// SignOn puts a courier on the board.
func (b *Board) SignOn(name string, at time.Time) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.since == nil {
		b.since = map[string]time.Time{}
	}
	b.since[name] = at
}

// SignOff removes a courier from the board.
func (b *Board) SignOff(name string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	delete(b.since, name)
}

// LockedAll holds the lock for as long as the caller's loop runs.
func (b *Board) LockedAll() iter.Seq2[string, time.Time] {
	return func(yield func(string, time.Time) bool) {
		b.mu.Lock()
		defer b.mu.Unlock()
		for name, since := range b.since {
			if !yield(name, since) {
				return
			}
		}
	}
}

// OnDuty returns a copy of the board that belongs to the caller.
func (b *Board) OnDuty() map[string]time.Time {
	b.mu.Lock()
	defer b.mu.Unlock()
	return maps.Clone(b.since)
}
