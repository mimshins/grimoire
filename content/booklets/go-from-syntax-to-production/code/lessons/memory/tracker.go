package memory

import (
	"maps"
	"sync"
)

// Position is a place on the map.
type Position struct{ Lat, Lng float64 }

// Tracker knows where every courier was last seen. It is safe for concurrent
// use, and its zero value is ready.
type Tracker struct {
	mu       sync.Mutex // guards the fields below
	received int
	last     map[int]Position
}

// Report stores the position of a courier.
func (t *Tracker) Report(courier int, p Position) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.last == nil {
		t.last = make(map[int]Position)
	}
	t.received++
	t.last[courier] = p
}

// Received returns how many positions have come in.
func (t *Tracker) Received() int {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.received
}

// Snapshot returns a copy of all positions, which the caller may keep.
func (t *Tracker) Snapshot() map[int]Position {
	t.mu.Lock()
	defer t.mu.Unlock()
	return maps.Clone(t.last)
}
