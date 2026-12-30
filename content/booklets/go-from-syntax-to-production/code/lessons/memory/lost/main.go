//go:build broken

// Command lost counts position reports from four couriers and loses some.
package main

import (
	"fmt"
	"sync"
)

type tracker struct{ received int }

func (t *tracker) report() { t.received++ }

func main() {
	var t tracker
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			for range 100_000 {
				t.report()
			}
		})
	}
	wg.Wait()
	fmt.Println("sent 400000, received", t.received)
}
