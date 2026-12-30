//go:build broken

// Package copied copies a lock, twice.
package copied

import "sync"

type zone struct {
	mu   sync.Mutex
	free int
}

func (z zone) Take() {
	z.mu.Lock()
	defer z.mu.Unlock()
	z.free--
}

func total(zones []zone) int {
	n := 0
	for _, z := range zones {
		n += z.free
	}
	return n
}
