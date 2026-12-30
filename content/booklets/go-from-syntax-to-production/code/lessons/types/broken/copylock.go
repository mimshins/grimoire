//go:build broken

package main

import (
	"fmt"
	"sync"
)

type board struct {
	mu     sync.Mutex
	onDuty map[int]string
}

func (b board) Count() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.onDuty)
}

func main() {
	b := board{onDuty: map[int]string{212: "Wim"}}

	b.mu.Lock()
	count := b.Count // copies b, and the lock is taken
	b.mu.Unlock()

	fmt.Println(count())
}
