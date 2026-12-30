//go:build broken

// Package oldatomic counts live connections the way it was done before Go 1.19.
package oldatomic

import "sync/atomic"

type hub struct {
	live int64 // atomic
}

func (h *hub) join()        { atomic.AddInt64(&h.live, 1) }
func (h *hub) leave()       { atomic.AddInt64(&h.live, -1) }
func (h *hub) count() int64 { return atomic.LoadInt64(&h.live) }
