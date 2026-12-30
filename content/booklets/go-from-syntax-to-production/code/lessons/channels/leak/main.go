// Command leak offers 34,000 orders to three couriers each, and counts what is
// left behind.
package main

import (
	"fmt"
	"runtime"
)

var couriers = []string{"Aya", "Joost", "Wim"}

func first(couriers []string, ask func(string) bool) string {
	accepted := make(chan string)
	for _, name := range couriers {
		go func() {
			if ask(name) {
				accepted <- name
			}
		}()
	}
	return <-accepted
}

func everybodyAccepts(string) bool { return true }

func main() {
	const orders = 17 * 2000 // 17 days
	for range orders {
		first(couriers, everybodyAccepts)
	}

	var m runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&m)
	fmt.Println("orders:    ", orders)
	fmt.Println("goroutines:", runtime.NumGoroutine())
	fmt.Println("stacks:    ", m.StackInuse>>20, "MB")
	fmt.Println("in total:  ", m.Sys>>20, "MB")
}
