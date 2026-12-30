//go:build broken

// Command late calls Add after Wait may already have looked.
package main

import (
	"fmt"
	"sync"
	"sync/atomic"
)

func main() {
	var wg sync.WaitGroup
	var paid atomic.Int64
	for range 100 {
		go func() {
			wg.Add(1)
			defer wg.Done()
			paid.Add(1)
		}()
	}
	wg.Wait()
	fmt.Println("couriers paid:", paid.Load())
}
