package main

import "testing"

func TestMinutes(t *testing.T) {
	for meters, want := range map[int]int{0: 0, 1: 1, 250: 1, 251: 2, 1900: 8} {
		if got := minutes(meters); got != want {
			t.Errorf("minutes(%d) = %d, want %d", meters, got, want)
		}
	}
}
