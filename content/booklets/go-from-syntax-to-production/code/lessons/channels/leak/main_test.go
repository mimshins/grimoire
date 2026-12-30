package main

import (
	"runtime"
	"testing"
	"time"
)

func TestFirstLeaksTwoPerOrder(t *testing.T) {
	before := runtime.NumGoroutine()
	for range 100 {
		first(couriers, everybodyAccepts)
	}
	// The losers never end, and a winner may need a moment to.
	for range 100 {
		if runtime.NumGoroutine()-before == 200 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Errorf("%d goroutines left, want 200", runtime.NumGoroutine()-before)
}
