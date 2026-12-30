package memory

import "sync"

// Board remembers which courier has which order.
type Board struct {
	mu      sync.Mutex // guards courier
	courier map[int]string
}

// NewBoard returns a board without orders.
func NewBoard() *Board { return &Board{courier: map[int]string{}} }

// Taken reports whether somebody has the order.
func (b *Board) Taken(order int) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.courier[order] != ""
}

// Assign gives the order to a courier, whoever had it before.
func (b *Board) Assign(order int, name string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.courier[order] = name
}

// Accept gives the order to name if nobody has it, and reports whether it did.
func (b *Board) Accept(order int, name string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.courier[order] != "" {
		return false
	}
	b.courier[order] = name
	return true
}

// Holder returns the courier who has the order, or "".
func (b *Board) Holder(order int) string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.courier[order]
}
