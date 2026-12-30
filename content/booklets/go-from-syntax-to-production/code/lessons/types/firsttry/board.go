package firsttry

import "sync"

// Board knows who is on duty.
type Board struct {
	sync.Mutex
	names map[int]string
}

// Count returns how many couriers are on duty.
func (b *Board) Count() int {
	b.Lock()
	defer b.Unlock()
	return len(b.names)
}
