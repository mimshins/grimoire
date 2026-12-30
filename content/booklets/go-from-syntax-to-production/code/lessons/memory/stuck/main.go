//go:build broken

// Command stuck moves two orders in opposite directions and never finishes.
package main

import (
	"fmt"
	"sync"
	"time"
)

type bag struct {
	mu     sync.Mutex
	orders []int
}

func move(order int, from, to *bag) {
	from.mu.Lock()
	defer from.mu.Unlock()
	time.Sleep(10 * time.Millisecond) // the other goroutine gets its first lock
	to.mu.Lock()
	defer to.mu.Unlock()
	to.orders = append(to.orders, order)
}

func main() {
	var wim, aya bag
	var wg sync.WaitGroup
	wg.Go(func() { move(1047659, &wim, &aya) })
	wg.Go(func() { move(1047662, &aya, &wim) })
	wg.Wait()
	fmt.Println(wim.orders, aya.orders)
}
