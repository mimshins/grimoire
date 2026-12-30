package profiling

import (
	"encoding/json/v2"
	"maps"
	"sync"
)

// Board knows the last place of every courier. It is safe for concurrent use.
type Board struct {
	mu   sync.Mutex // guards last
	last map[int]Point
}

// NewBoard returns an empty board.
func NewBoard() *Board { return &Board{last: map[int]Point{}} }

// Report stores the place of a courier.
func (b *Board) Report(courier int, p Point) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.last[courier] = p
}

// ScreenV1 returns the board as JSON, for the screen of the dispatchers.
func (b *Board) ScreenV1() ([]byte, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return json.Marshal(b.last, json.Deterministic(true))
}

// ScreenV2 returns the board as JSON, and holds the lock only for a copy.
func (b *Board) ScreenV2() ([]byte, error) {
	return json.Marshal(b.snapshot(), json.Deterministic(true))
}

func (b *Board) snapshot() map[int]Point {
	b.mu.Lock()
	defer b.mu.Unlock()
	return maps.Clone(b.last)
}
