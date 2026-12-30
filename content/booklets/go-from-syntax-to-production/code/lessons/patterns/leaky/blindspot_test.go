//go:build !race

package main

import "testing"

type job struct {
	result int
	out    chan int
}

// Some goroutines that are stuck in a send are missed by the profile. With the
// race detector it finds them all, so this test runs only without.
func TestBlindSpot(t *testing.T) {
	const n = 100
	for _, tt := range []struct {
		name string
		leak func(v int)
		want int // for n calls of leak
	}{
		{"captured", func(v int) {
			out := make(chan int)
			go func() { out <- v }()
		}, 0},
		{"two fields of a struct", func(v int) {
			j := &job{result: v, out: make(chan int)}
			go func() { j.out <- j.result }()
		}, 0},
		{"captured, and a harmless one on the same channel", func(v int) {
			out := make(chan int)
			go func() { out <- v }()
			go func() { out <- v + 1 }()
		}, 0},
		{"made inside", func(v int) {
			out := make(chan int)
			go func() { w := v; out <- w }()
		}, n},
		{"captured, and assigned again after that", func(v int) {
			out := make(chan int)
			go func() { out <- v }()
			v++
		}, n},
		{"select", func(v int) {
			out, stop := make(chan int), make(chan int)
			go func() {
				select {
				case out <- v:
				case <-stop:
				}
			}()
		}, n},
	} {
		before := total(t)
		for i := range n {
			tt.leak(i)
		}
		if got := total(t) - before; got != tt.want {
			t.Errorf("%s: found %d of the leaks, want %d", tt.name, got, tt.want)
		}
	}
}

// The server of the chapter: version 1 hides its leak, version 2 doesn't.
func TestFirstHidesItsLeak(t *testing.T) {
	yes := func(name string) answer { return answer{name, true} }
	before := total(t)
	for range 50 {
		first(couriers, yes)
	}
	if got := total(t) - before; got != 0 {
		t.Errorf("found %d, update the chapter", got)
	}
	for range 50 {
		firstAnswer(couriers, yes)
	}
	if got := total(t) - before; got != 100 {
		t.Errorf("found %d, want 100", got)
	}
}
