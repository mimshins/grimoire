package main

import (
	"math"
	"runtime"
	"testing"
)

func TestTwoAnswers(t *testing.T) {
	want, ok := map[string]struct {
		bonus int
		left  float64
	}{
		"arm64": {0, 5.551115123125783e-17},
		"amd64": {math.MinInt64, 0},
	}[runtime.GOARCH]
	if !ok {
		t.Skip("the chapter shows arm64 and amd64 only")
	}
	if got := bonus(0, 0); got != want.bonus {
		t.Errorf("bonus(0, 0) = %d, want %d", got, want.bonus)
	}
	if got := left(0.1, 10, 1); got != want.left {
		t.Errorf("left(0.1, 10, 1) = %g, want %g", got, want.left)
	}
}

func TestFloatBonusLosesACent(t *testing.T) {
	if got := bonus(201, 400); got != 1004 {
		t.Errorf("bonus(201, 400) = %d, want 1004", got)
	}
	if got := 201 * 2000 / 400; got != 1005 {
		t.Errorf("in integers: %d, want 1005", got)
	}
}

func TestFloatBonusAgreesUpTo60Offers(t *testing.T) {
	for offered := 1; offered <= 60; offered++ {
		for accepted := range offered + 1 {
			if got, want := bonus(accepted, offered), accepted*2000/offered; got != want {
				t.Errorf("bonus(%d, %d) = %d, want %d", accepted, offered, got, want)
			}
		}
	}
}
