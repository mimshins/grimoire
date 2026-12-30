package memory

import "sync/atomic"

// Slots limits how many customers can follow a courier at the same time.
type Slots struct {
	limit int64
	used  atomic.Int64
}

// NewSlots returns limit free slots.
func NewSlots(limit int64) *Slots { return &Slots{limit: limit} }

// Reserve takes a slot, and reports false when there is none.
func (s *Slots) Reserve() bool {
	for {
		n := s.used.Load()
		if n >= s.limit {
			return false
		}
		if s.used.CompareAndSwap(n, n+1) {
			return true
		}
	}
}

// Release gives a slot back.
func (s *Slots) Release() { s.used.Add(-1) }
