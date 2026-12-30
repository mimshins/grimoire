package memory

import (
	"slices"
	"sync"
)

// Bag holds the orders that a courier is carrying.
type Bag struct {
	courier int // never changes, so it needs no lock

	mu     sync.Mutex // guards orders
	orders []int
}

// Move takes an order out of one bag and puts it into another.
func Move(order int, from, to *Bag) bool {
	if from == to {
		return false
	}
	first, second := from, to
	if to.courier < from.courier {
		first, second = to, from
	}
	first.mu.Lock()
	defer first.mu.Unlock()
	second.mu.Lock()
	defer second.mu.Unlock()

	i := slices.Index(from.orders, order)
	if i < 0 {
		return false
	}
	from.orders = slices.Delete(from.orders, i, i+1)
	to.orders = append(to.orders, order)
	return true
}
