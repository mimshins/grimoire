//go:build broken

package main

import "testing"

func TestReport(t *testing.T) {
	var tr tracker
	for range 1000 {
		tr.report()
	}
	if tr.received != 1000 {
		t.Errorf("received %d, want 1000", tr.received)
	}
}
