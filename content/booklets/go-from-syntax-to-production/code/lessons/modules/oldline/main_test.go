package main

import "testing"

func TestCourier(t *testing.T) {
	if got := courier("north:Wim:212"); got != "212" {
		t.Errorf("courier = %q, want 212", got)
	}
}
