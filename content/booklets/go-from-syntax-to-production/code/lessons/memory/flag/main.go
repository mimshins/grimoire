//go:build broken

// Command flag waits for a variable that another goroutine sets.
package main

import (
	"fmt"
	"time"
)

var (
	zones []string
	ready bool
)

func load() {
	time.Sleep(10 * time.Millisecond)
	zones = []string{"north", "harbor"}
	ready = true
}

func main() {
	go load()
	for !ready {
	}
	fmt.Println(zones)
}
