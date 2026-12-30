//go:build broken

// Package mixed forgets, in one place, that a number is atomic.
package mixed

import "sync/atomic"

type hub struct {
	live int64 // atomic
}

func (h *hub) join()       { atomic.AddInt64(&h.live, 1) }
func (h *hub) empty() bool { return h.live == 0 } // data race
