//go:build broken

// Package tagged has three mistakes that go vet reports.
package tagged

import (
	"fmt"
	"sync"
)

// Shift is one courier's evening.
type Shift struct {
	mu      sync.Mutex
	Courier string `json:courier`
	Orders  int    `json:"orders"`
}

// Describe returns one line for the dispatcher.
func (s Shift) Describe() string {
	return fmt.Sprintf("%s has %d orders", s.Orders)
}
